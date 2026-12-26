import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type HostLockMetadata = {
  pid: number
  startedAt: string
  port?: number
  instanceId: string
}

export class HostLockError extends Error {
  readonly code = 'EHOSTLOCK'
  readonly dataDir: string
  readonly lockPath: string
  readonly ownerPid?: number

  constructor(dataDir: string, lockPath: string, ownerPid?: number) {
    const message = ownerPid !== undefined
      ? `Another Omatelier Host (PID ${ownerPid}) is already using data directory ${dataDir}.`
      : `Another Omatelier Host is already using data directory ${dataDir}.`
    super(message)
    this.name = 'HostLockError'
    this.dataDir = dataDir
    this.lockPath = lockPath
    this.ownerPid = ownerPid
  }
}

export interface DataDirLock {
  readonly lockPath: string
  readonly instanceId: string
  updatePort(port: number): void
  release(): void
}

const activeLockReleases = new Set<() => void>()
let exitHookInstalled = false

function ensureExitHookInstalled(): void {
  if (exitHookInstalled) return
  exitHookInstalled = true
  process.on('exit', () => {
    for (const release of activeLockReleases) {
      try {
        release()
      } catch {
        // Best-effort cleanup on process exit.
      }
    }
  })
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function parseLockMetadata(raw: string): Partial<HostLockMetadata> | undefined {
  if (!raw.trim()) return undefined
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const record = parsed as Record<string, unknown>
    return {
      pid: typeof record.pid === 'number' ? record.pid : undefined,
      startedAt: typeof record.startedAt === 'string' ? record.startedAt : undefined,
      port: typeof record.port === 'number' ? record.port : undefined,
      instanceId: typeof record.instanceId === 'string' ? record.instanceId : undefined,
    }
  } catch {
    return undefined
  }
}

function sleepSync(ms: number): void {
  try {
    const view = new Int32Array(new SharedArrayBuffer(4))
    Atomics.wait(view, 0, 0, ms)
  } catch {
    const end = Date.now() + ms
    while (Date.now() < end) {
      // Fallback spin wait when SharedArrayBuffer is unavailable.
    }
  }
}

function writeMetadataToFd(fd: number, metadata: HostLockMetadata): void {
  writeFileSync(fd, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8')
}

export function acquireDataDirLock(
  dataDir: string,
  options?: { port?: number; maxRetries?: number },
): DataDirLock {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const lockPath = join(dataDir, '.host.lock')
  const maxRetries = Math.max(1, options?.maxRetries ?? 5)
  const instanceId = randomUUID()
  const startedAt = new Date().toISOString()
  let currentPort = options?.port

  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    try {
      const fd = openSync(lockPath, 'wx', 0o600)
      try {
        const metadata: HostLockMetadata = {
          pid: process.pid,
          startedAt,
          ...(currentPort !== undefined ? { port: currentPort } : {}),
          instanceId,
        }
        writeMetadataToFd(fd, metadata)
      } finally {
        closeSync(fd)
      }

      let released = false
      const ownsLock = (): boolean => {
        try {
          const parsed = parseLockMetadata(readFileSync(lockPath, 'utf8'))
          return parsed?.instanceId === instanceId && parsed?.pid === process.pid
        } catch {
          return false
        }
      }

      const release = (): void => {
        if (released) return
        released = true
        activeLockReleases.delete(release)
        if (!ownsLock()) return
        try {
          unlinkSync(lockPath)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            // Ignore unexpected cleanup errors on shutdown.
          }
        }
      }

      const updatePort = (port: number): void => {
        if (released) return
        currentPort = port
        if (!ownsLock()) return
        try {
          const metadata: HostLockMetadata = {
            pid: process.pid,
            startedAt,
            port,
            instanceId,
          }
          writeFileSync(lockPath, `${JSON.stringify(metadata, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
        } catch {
          // Best-effort metadata update.
        }
      }

      ensureExitHookInstalled()
      activeLockReleases.add(release)
      return { lockPath, instanceId, updatePort, release }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }

    let raw: string
    try {
      raw = readFileSync(lockPath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }

    // If another process just created the file and hasn't flushed its JSON yet, retry briefly.
    if (!raw.trim()) {
      try {
        const ageMs = Date.now() - statSync(lockPath).mtimeMs
        if (ageMs < 100 && attempt + 1 < maxRetries) {
          sleepSync(20)
          continue
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      }
    }

    const existing = parseLockMetadata(raw)
    if (existing?.pid !== undefined && isProcessAlive(existing.pid)) {
      throw new HostLockError(dataDir, lockPath, existing.pid)
    }

    // Stale lock from a dead process or corrupted lockfile: remove and retry atomic acquisition.
    try {
      unlinkSync(lockPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }

  throw new HostLockError(dataDir, lockPath)
}
