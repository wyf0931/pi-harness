import type { Dirent } from 'node:fs'
import { accessSync, constants, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

export type ExternalExecutableName = 'npm' | 'npx' | (string & {})

export type ResolveExternalExecutableOptions = {
  env?: NodeJS.ProcessEnv
  homeDir?: string
  extraPaths?: string[]
}

export type ResolvedExternalExecutable = {
  command: string
  env: NodeJS.ProcessEnv
  found?: boolean
  resolvedPath?: string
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

function commonPathEntries(homeDir: string, env: NodeJS.ProcessEnv): string[] {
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

function overrideExecutable(name: string, env: NodeJS.ProcessEnv): string | undefined {
  if (name === 'npm') {
    const direct = env.OMA_NPM_BIN?.trim()
    return direct || undefined
  }
  if (name === 'npx') {
    const direct = env.OMA_NPX_BIN?.trim()
    if (direct) return direct
    const npmBin = env.OMA_NPM_BIN?.trim()
    if (npmBin && (npmBin.includes('/') || npmBin.includes('\\'))) {
      const dir = dirname(npmBin)
      for (const candidateName of executableCandidates('npx')) {
        const candidate = join(dir, candidateName)
        if (isExecutableFile(candidate)) return candidate
      }
    }
  }
  return undefined
}

/**
 * Resolves an external Node tool (`npm` / `npx`) for GUI-launched Hosts whose
 * inherited PATH may only contain macOS system directories. Explicit
 * `OMA_<TOOL>_BIN` overrides win, including inferring `npx` beside
 * `OMA_NPM_BIN`.
 */
export function resolveExternalExecutable(
  name: ExternalExecutableName,
  options: ResolveExternalExecutableOptions = {},
): ResolvedExternalExecutable {
  const sourceEnv = options.env ?? process.env
  const env: NodeJS.ProcessEnv = { ...sourceEnv }
  const homeDir = options.homeDir ?? homedir()
  const extraPaths = options.extraPaths ?? commonPathEntries(homeDir, env)
  env.PATH = mergePathEntries(env.PATH, extraPaths)
  const override = overrideExecutable(name, env)
  if (override) {
    const found = override.includes('/') || override.includes('\\')
      ? isExecutableFile(override)
      : Boolean(findExecutableOnPath(override, env.PATH ?? ''))
    return { command: override, env, found, resolvedPath: found ? override : undefined }
  }
  if (name.includes('/') || name.includes('\\')) {
    const expanded = name.startsWith('~/') ? join(homeDir, name.slice(2)) : name
    const found = isExecutableFile(expanded)
    return { command: expanded, env, found, resolvedPath: found ? expanded : undefined }
  }
  const resolved = findExecutableOnPath(name, env.PATH ?? '')
  return { command: resolved ?? name, env, found: Boolean(resolved), resolvedPath: resolved }
}

export function isMissingExecutableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as NodeJS.ErrnoException
  if (candidate.code === 'ENOENT') return true
  const message = typeof candidate.message === 'string' ? candidate.message : ''
  return message.includes('Executable not found in $PATH') || /spawn .*\bENOENT\b/i.test(message)
}

export function missingExecutableMessage(name: string, purpose: string): string {
  let overrides = `OMA_${name.toUpperCase()}_BIN`
  if (name === 'npx') overrides = 'OMA_NPX_BIN or OMA_NPM_BIN'
  else if (name === 'npm') overrides = 'OMA_NPM_BIN'
  return `${name} is required to ${purpose} but was not found. Install Node.js (which provides ${name}) or set ${overrides} to the ${name} executable path, restart Omatelier, and try again.`
}
