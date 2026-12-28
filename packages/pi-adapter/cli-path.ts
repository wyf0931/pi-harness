import type { Dirent } from 'node:fs'
import { accessSync, constants, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

export type ResolvedCliExecutable = {
  command: string
  resolvedPath?: string
  found: boolean
  env: NodeJS.ProcessEnv
}

function normalizedPathEntry(entry: string): string {
  const trimmed = entry.trim()
  return trimmed.length > 1 && trimmed.endsWith(delimiter) ? trimmed.slice(0, -1) : trimmed
}

export function mergePathEntries(current: string | undefined, extra: readonly string[]): string {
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

function prependPathEntry(entry: string, current: string | undefined): string {
  return mergePathEntries(entry, (current ?? '').split(delimiter))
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
    if (found) {
      // Put the resolved binary's directory first so shebang scripts (#!/usr/bin/env node|python3)
      // run under their own toolchain's companion interpreter rather than an unrelated global runtime.
      env.PATH = prependPathEntry(dirname(expanded), env.PATH)
    }
    return {
      command: expanded,
      ...(found ? { resolvedPath: expanded } : {}),
      found,
      env,
    }
  }
  const resolved = findExecutableOnPath(trimmed, env.PATH ?? '')
  if (resolved) {
    env.PATH = prependPathEntry(dirname(resolved), env.PATH)
  }
  return {
    command: resolved ?? trimmed,
    ...(resolved ? { resolvedPath: resolved } : {}),
    found: Boolean(resolved),
    env,
  }
}
