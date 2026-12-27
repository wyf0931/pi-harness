import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { ExternalEngineId } from '../../protocol/index.ts'
import { redactTextFields } from '../redaction.ts'
import { resolveCliExecutable } from './probe.ts'
import type {
  ExternalAgentDriver,
  ExternalAgentEvent,
  ExternalAgentUsage,
  ExternalExecutionRequest,
  ExternalExecutionResult,
  ResolvedEngineConfig,
} from './types.ts'

export type ActiveExternalRunInfo = {
  runId: string
  engineId: ExternalEngineId
  engineName: string
  role?: string
  cwd: string
  startedAt: number
  pid?: number
}

const HOST_INTERNAL_ENV_PREFIXES = ['OMA_', 'PI_DATA_DIR', 'PI_HARNESS_', 'OTEL_EXPORTER_OTLP_HEADERS'] as const

export function buildCleanExternalEnv(
  baseEnv: NodeJS.ProcessEnv,
  resolvedPathEnv: NodeJS.ProcessEnv,
  engineOverrides: Record<string, string>,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue
    if (HOST_INTERNAL_ENV_PREFIXES.some(prefix => key === prefix || key.startsWith(prefix))) {
      continue
    }
    out[key] = value
  }
  if (resolvedPathEnv.PATH) {
    out.PATH = resolvedPathEnv.PATH
  }
  for (const [key, value] of Object.entries(engineOverrides)) {
    if (!key.trim()) continue
    out[key] = value
  }
  return out
}

function killProcessTree(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid || pid <= 0) return
  if (process.platform !== 'win32') {
    try {
      process.kill(-pid, signal)
      return
    } catch {
      // Fall through to direct child kill if process group no longer exists.
    }
  }
  try {
    process.kill(pid, signal)
  } catch {
    // Process already exited.
  }
}

export class ExternalAgentSupervisor {
  private readonly active = new Map<string, { info: ActiveExternalRunInfo; terminate: () => void }>()
  private readonly waiters: Array<() => void> = []
  private inFlight = 0
  private closed = false

  private getMaxConcurrent: () => number

  constructor(getMaxConcurrent: () => number = () => 3) {
    this.getMaxConcurrent = getMaxConcurrent
  }

  activeRuns(): ActiveExternalRunInfo[] {
    return [...this.active.values()].map(entry => ({ ...entry.info }))
  }

  async close(): Promise<void> {
    this.closed = true
    for (const entry of this.active.values()) {
      entry.terminate()
    }
    while (this.waiters.length) {
      this.waiters.shift()?.()
    }
    const deadline = Date.now() + 3_500
    while (this.active.size > 0 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }

  private async acquireSlot(signal?: AbortSignal): Promise<boolean> {
    const limit = Math.max(1, this.getMaxConcurrent())
    while (this.inFlight >= limit) {
      if (this.closed || signal?.aborted) return false
      await new Promise<void>(resolve => {
        const onAbort = () => {
          const idx = this.waiters.indexOf(wake)
          if (idx >= 0) this.waiters.splice(idx, 1)
          resolve()
        }
        const wake = () => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        this.waiters.push(wake)
      })
      if (this.closed || signal?.aborted) return false
    }
    this.inFlight += 1
    return true
  }

  private releaseSlot(): void {
    this.inFlight = Math.max(0, this.inFlight - 1)
    const next = this.waiters.shift()
    next?.()
  }

  async execute(
    driver: ExternalAgentDriver,
    cfg: ResolvedEngineConfig,
    req: ExternalExecutionRequest,
  ): Promise<ExternalExecutionResult> {
    const startedAt = Date.now()
    const commandPreview = driver.formatCommandPreview(cfg)

    if (this.closed || req.signal?.aborted) {
      return {
        ok: false,
        status: 'aborted',
        engineId: driver.id,
        engineName: driver.displayName,
        text: '',
        error: 'External agent execution was cancelled before starting.',
        exitCode: null,
        durationMs: 0,
        commandPreview,
      }
    }

    const acquired = await this.acquireSlot(req.signal)
    if (!acquired) {
      return {
        ok: false,
        status: 'aborted',
        engineId: driver.id,
        engineName: driver.displayName,
        text: '',
        error: 'External agent execution was cancelled while waiting for a concurrency slot.',
        exitCode: null,
        durationMs: Math.max(0, Date.now() - startedAt),
        commandPreview,
      }
    }

    try {
      const invocation = driver.buildInvocation(req, cfg)
      const resolved = resolveCliExecutable(invocation.command, { env: process.env })
      if (!resolved.found) {
        return {
          ok: false,
          status: 'failed',
          engineId: driver.id,
          engineName: driver.displayName,
          text: '',
          error: `Executable "${invocation.command}" was not found. ${driver.installHint}`,
          exitCode: null,
          durationMs: Math.max(0, Date.now() - startedAt),
          commandPreview,
        }
      }

      const env = buildCleanExternalEnv(process.env, resolved.env, {
        ...cfg.env,
        ...invocation.env,
      })

      return await new Promise<ExternalExecutionResult>(resolveResult => {
        let settled = false
        let timedOut = false
        let aborted = false
        let killEscalationTimer: ReturnType<typeof setTimeout> | undefined
        let externalSessionId: string | undefined = req.resumeSessionId
        let model: string | undefined = cfg.model
        let usage: ExternalAgentUsage | undefined
        let finalText = ''
        let lastErrorMessage: string | undefined
        let fallbackStdout = ''
        let stderr = ''
        const maxFallbackBytes = 64 * 1024
        const maxStderrBytes = 32 * 1024
        const parser = driver.createParser()

        const child = spawn(resolved.command, invocation.args, {
          cwd: req.cwd,
          env,
          shell: false,
          detached: process.platform !== 'win32',
          stdio: ['pipe', 'pipe', 'pipe'],
        })

        const terminate = () => {
          killProcessTree(child.pid, 'SIGTERM')
          if (!killEscalationTimer) {
            killEscalationTimer = setTimeout(() => {
              killProcessTree(child.pid, 'SIGKILL')
            }, 3_000)
            killEscalationTimer.unref()
          }
        }

        const info: ActiveExternalRunInfo = {
          runId: req.runId,
          engineId: driver.id,
          engineName: driver.displayName,
          role: req.role,
          cwd: req.cwd,
          startedAt,
          pid: child.pid,
        }
        this.active.set(req.runId, { info, terminate })

        const handleEvent = (event: ExternalAgentEvent) => {
          if (event.type === 'session_started') {
            if (event.externalSessionId) externalSessionId = event.externalSessionId
            if (event.model) model = event.model
          } else if (event.type === 'usage') {
            usage = event.usage
          } else if (event.type === 'text') {
            if (event.isFinal) finalText = event.text
            else if (!finalText) finalText = event.text
          } else if (event.type === 'finished') {
            if (event.finalText) finalText = event.finalText
            if (event.externalSessionId) externalSessionId = event.externalSessionId
            if (event.usage) usage = event.usage
          } else if (event.type === 'failed') {
            lastErrorMessage = event.message
          }
          try {
            req.onEvent?.(event)
          } catch {
            // Listener failures must never destabilize process cleanup.
          }
        }

        const onAbort = () => {
          aborted = true
          terminate()
        }
        req.signal?.addEventListener('abort', onAbort, { once: true })

        const timeoutMs = Math.max(1_000, req.timeoutMs ?? cfg.timeoutMs)
        const timeoutTimer = setTimeout(() => {
          timedOut = true
          terminate()
        }, timeoutMs)
        timeoutTimer.unref()

        const cleanup = () => {
          clearTimeout(timeoutTimer)
          if (killEscalationTimer) clearTimeout(killEscalationTimer)
          req.signal?.removeEventListener('abort', onAbort)
          this.active.delete(req.runId)
        }

        const finish = (exitCode: number | null, signal: NodeJS.Signals | null, spawnError?: string) => {
          if (settled) return
          settled = true
          cleanup()
          for (const event of parser.flush(Date.now())) {
            handleEvent(event)
          }
          const durationMs = Math.max(0, Date.now() - startedAt)
          if (aborted) {
            resolveResult({
              ok: false,
              status: 'aborted',
              engineId: driver.id,
              engineName: driver.displayName,
              text: redactTextFields(finalText).trim(),
              error: 'External agent execution was stopped.',
              exitCode,
              signal,
              externalSessionId,
              model,
              usage,
              durationMs,
              commandPreview,
            })
            return
          }
          if (timedOut) {
            resolveResult({
              ok: false,
              status: 'timeout',
              engineId: driver.id,
              engineName: driver.displayName,
              text: redactTextFields(finalText).trim(),
              error: `External agent "${driver.displayName}" timed out after ${Math.round(timeoutMs / 1000)}s.`,
              exitCode,
              signal,
              externalSessionId,
              model,
              usage,
              durationMs,
              commandPreview,
            })
            return
          }
          if (spawnError) {
            resolveResult({
              ok: false,
              status: 'failed',
              engineId: driver.id,
              engineName: driver.displayName,
              text: '',
              error: redactTextFields(spawnError),
              exitCode,
              signal,
              externalSessionId,
              model,
              usage,
              durationMs,
              commandPreview,
            })
            return
          }

          const resolvedText = redactTextFields((finalText || fallbackStdout).trim())
          const ok = exitCode === 0 && !lastErrorMessage && Boolean(resolvedText)
          const redactedStderr = redactTextFields(stderr.trim())
          const errorDetail = ok
            ? undefined
            : lastErrorMessage
              || (redactedStderr ? redactedStderr.slice(0, 1200) : undefined)
              || (exitCode !== 0 ? `${driver.displayName} exited with code ${exitCode}.` : `${driver.displayName} returned an empty response.`)

          resolveResult({
            ok,
            status: ok ? 'done' : 'failed',
            engineId: driver.id,
            engineName: driver.displayName,
            text: resolvedText,
            ...(errorDetail ? { error: errorDetail } : {}),
            exitCode,
            signal,
            externalSessionId,
            model,
            usage,
            durationMs,
            commandPreview,
          })
        }

        if (child.stdout) {
          const rl = createInterface({ input: child.stdout, crlfDelay: Infinity })
          rl.on('line', line => {
            const parsedEvents = parser.pushLine(line, Date.now())
            if (parsedEvents.length > 0) {
              for (const ev of parsedEvents) handleEvent(ev)
            } else if (line.trim() && !line.trim().startsWith('{')) {
              if (fallbackStdout.length < maxFallbackBytes) {
                fallbackStdout += (fallbackStdout ? '\n' : '') + line.slice(0, maxFallbackBytes - fallbackStdout.length)
              }
            }
          })
        }

        child.stderr?.on('data', (chunk: Buffer) => {
          if (stderr.length < maxStderrBytes) {
            stderr += chunk.toString('utf8').slice(0, maxStderrBytes - stderr.length)
          }
        })

        child.once('error', error => {
          finish(null, null, error.message)
        })

        child.once('close', (code, signal) => {
          finish(code, signal)
        })

        if (child.stdin) {
          child.stdin.on('error', () => {
            // Child may exit before reading stdin; ignore EPIPE.
          })
          if (invocation.stdin !== undefined) {
            child.stdin.end(invocation.stdin, 'utf8')
          } else {
            child.stdin.end()
          }
        }
      })
    } finally {
      this.releaseSlot()
    }
  }
}
