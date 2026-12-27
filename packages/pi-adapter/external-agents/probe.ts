import { spawn } from 'node:child_process'
import type { Dirent } from 'node:fs'
import { accessSync, constants, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export type ResolvedCliExecutable = {
  command: string
  resolvedPath?: string
  found: boolean
  env: NodeJS.ProcessEnv
}

export type ProbeCommandResult = {
  ok: boolean
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  error?: string
}

function normalizedPathEntry(entry: string): string {
  const trimmed = entry.trim()
  return trimmed.length > 1 && trimmed.endsWith(delimiter) ? trimmed.slice(0, -1) : trimmed
}

function mergePathEntries(current: string | undefined, extra: string[]): string {
  const entries: string[] = []
  const seen = new Set<string>()
  const add = (raw: string) => {
    const entry = normalizedPathEntry(raw)
    if (!entry || seen.has(entry)) return
    seen.add(entry)
    entries.push(entry)
  }
  for (const entry of (current ?? '').split(delimiter)) add(entry)
  for (const entry of extra) add(entry)
  return entries.join(delimiter)
}

function isExecutableFile(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false
    accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function executableCandidates(name: string): string[] {
  return process.platform === 'win32' ? [`${name}.cmd`, `${name}.exe`, name] : [name]
}

function nvmVersionBinDirs(homeDir: string): string[] {
  const versionsDir = join(homeDir, '.nvm', 'versions', 'node')
  let entries: Dirent[]
  try {
    entries = readdirSync(versionsDir, { withFileTypes: true }) as Dirent[]
  } catch {
    return []
  }
  return entries
    .filter((entry: Dirent) => entry.isDirectory())
    .map((entry: Dirent) => entry.name)
    .sort((a: string, b: string) => b.localeCompare(a, undefined, { numeric: true }))
    .map((version: string) => join(versionsDir, version, 'bin'))
}

export function cliSearchPathEntries(homeDir: string, env: NodeJS.ProcessEnv): string[] {
  const fnmDir = env.FNM_DIR?.trim()
  const asdfDataDir = env.ASDF_DATA_DIR?.trim()
  const entries = [
    join(homeDir, '.local', 'bin'),
    join(homeDir, '.local', 'share', 'pi-node', 'current', 'bin'),
    join(homeDir, '.bun', 'bin'),
    join(homeDir, '.cargo', 'bin'),
    join(homeDir, '.npm-global', 'bin'),
    join(homeDir, '.volta', 'bin'),
    join(homeDir, '.nvm', 'current', 'bin'),
    ...nvmVersionBinDirs(homeDir),
    join(homeDir, '.local', 'share', 'fnm', 'aliases', 'default', 'bin'),
    join(homeDir, '.fnm', 'aliases', 'default', 'bin'),
    join(homeDir, '.fnm', 'current', 'bin'),
    join(homeDir, 'Library', 'Application Support', 'fnm', 'aliases', 'default', 'bin'),
    join(homeDir, '.asdf', 'shims'),
    join(homeDir, '.local', 'share', 'asdf', 'shims'),
  ]
  if (fnmDir) {
    entries.push(join(fnmDir, 'aliases', 'default', 'bin'), join(fnmDir, 'current', 'bin'))
  }
  if (asdfDataDir) {
    entries.push(join(asdfDataDir, 'shims'))
  }
  entries.push('/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/usr/local/sbin')
  return entries
}

function findExecutableOnPath(name: string, pathValue: string): string | undefined {
  for (const dir of pathValue.split(delimiter)) {
    if (!dir) continue
    for (const candidateName of executableCandidates(name)) {
      const candidate = join(dir, candidateName)
      if (isExecutableFile(candidate)) return candidate
    }
  }
  return undefined
}

export function resolveCliExecutable(
  rawCommand: string,
  options: { env?: NodeJS.ProcessEnv; homeDir?: string } = {},
): ResolvedCliExecutable {
  const trimmed = rawCommand.trim()
  const sourceEnv = options.env ?? process.env
  const homeDir = options.homeDir ?? homedir()
  const env: NodeJS.ProcessEnv = { ...sourceEnv }
  env.PATH = mergePathEntries(env.PATH, cliSearchPathEntries(homeDir, env))
  if (!trimmed) {
    return { command: trimmed, found: false, env }
  }
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    const expanded = trimmed.startsWith('~/') ? join(homeDir, trimmed.slice(2)) : trimmed
    const found = isExecutableFile(expanded)
    return {
      command: expanded,
      ...(found ? { resolvedPath: expanded } : {}),
      found,
      env,
    }
  }
  const resolved = findExecutableOnPath(trimmed, env.PATH ?? '')
  return {
    command: resolved ?? trimmed,
    ...(resolved ? { resolvedPath: resolved } : {}),
    found: Boolean(resolved),
    env,
  }
}

export function runProbeCommand(
  command: string,
  args: readonly string[],
  options: { env?: NodeJS.ProcessEnv; timeoutMs?: number; maxBytes?: number; cwd?: string } = {},
): Promise<ProbeCommandResult> {
  const timeoutMs = options.timeoutMs ?? 6_000
  const maxBytes = options.maxBytes ?? 256 * 1024
  return new Promise(resolve => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false

    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const finish = (result: ProbeCommandResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    const timer = setTimeout(() => {
      timedOut = true
      try { child.kill('SIGTERM') } catch { /* ignore */ }
      setTimeout(() => {
        try { child.kill('SIGKILL') } catch { /* ignore */ }
      }, 1_000).unref()
    }, timeoutMs)
    timer.unref()

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < maxBytes) {
        stdout += chunk.toString('utf8').slice(0, maxBytes - stdout.length)
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < maxBytes) {
        stderr += chunk.toString('utf8').slice(0, maxBytes - stderr.length)
      }
    })
    child.once('error', error => {
      finish({ ok: false, exitCode: null, stdout, stderr, timedOut, error: error.message })
    })
    child.once('close', exitCode => {
      finish({
        ok: exitCode === 0 && !timedOut,
        exitCode,
        stdout,
        stderr,
        timedOut,
      })
    })
  })
}

export function parseVersionOutput(raw: string): string | undefined {
  const line = raw.split(/\r?\n/).map(item => item.trim()).find(Boolean)
  if (!line) return undefined
  const semver = line.match(/\b\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/)
  return semver ? semver[0] : line.slice(0, 64)
}

export function hasFlag(args: readonly string[], names: readonly string[]): boolean {
  for (const item of args) {
    for (const flag of names) {
      if (item === flag || item.startsWith(`${flag}=`)) return true
    }
  }
  return false
}

export function sanitizeUserExtraArgs(args: readonly string[], blockedFlags: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const token = args[i]?.trim()
    if (!token) continue
    const blocked = blockedFlags.some(flag => token === flag || token.startsWith(`${flag}=`))
    if (blocked) {
      // Skip value argument too if the flag was written as `--flag value`.
      if (!token.includes('=') && i + 1 < args.length && !args[i + 1].startsWith('-')) {
        i += 1
      }
      continue
    }
    out.push(token)
  }
  return out
}

export function quoteArgForPreview(arg: string): string {
  if (!arg) return '""'
  if (/^[a-zA-Z0-9_./:=,@+-]+$/.test(arg)) return arg
  return JSON.stringify(arg)
}

export function formatArgsPreview(command: string, args: readonly string[]): string {
  return [quoteArgForPreview(command), ...args.map(quoteArgForPreview)].join(' ')
}
