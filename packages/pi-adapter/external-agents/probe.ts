import { spawn } from 'node:child_process'
export { cliSearchPathEntries, resolveCliExecutable } from '../cli-path.ts'
export type { ResolvedCliExecutable } from '../cli-path.ts'

export type ProbeCommandResult = {
  ok: boolean
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  error?: string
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
