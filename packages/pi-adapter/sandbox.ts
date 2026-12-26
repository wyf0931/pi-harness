import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants, type Dir, type Stats } from 'node:fs'
import { access, lstat, mkdir, mkdtemp, opendir, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Context } from '@earendil-works/chord/context'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { ExecutionError, FileError, err, ok } from '@earendil-works/pi-durable/env'
import type {
  BinaryReader,
  DirReader,
  ExecutionEnv,
  FileChange,
  FileInfo,
  FileListing,
  FileWatcher,
  ListFilesOptions,
  Result,
  ShellExecOptions,
  ShellExecResult,
  TextLineReader,
  WatchTarget,
} from '@earendil-works/pi-durable/env'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import {
  DEFAULT_SANDBOX_POLICY,
  SANDBOX_BACKENDS,
  SANDBOX_FILESYSTEM_MODES,
  SANDBOX_GIT_CREDENTIALS_MODES,
  SANDBOX_NETWORK_MODES,
} from '../protocol/index.ts'
import type {
  ResolvedSandboxBackendId,
  SandboxBackendId,
  SandboxBackendStatus,
  SandboxFilesystemMode,
  SandboxGitCredentialsMode,
  SandboxNetworkMode,
  SandboxPolicy,
  SandboxScopeOverride,
  SandboxStatus,
  SandboxTestCheck,
  SandboxTestResult,
} from '../protocol/index.ts'
import { probeSshAgent, resolveGitCommonDir } from './git-worktree.ts'

const execFileAsync = promisify(execFile)

export class SandboxUnavailableError extends Error {
  readonly backend: SandboxBackendId
  constructor(backend: SandboxBackendId, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'SandboxUnavailableError'
    this.backend = backend
  }
}

export type EffectiveSandboxPolicy = {
  enabled: boolean
  backend: SandboxBackendId
  filesystemMode: SandboxFilesystemMode
  networkMode: SandboxNetworkMode
  gitCredentials: SandboxGitCredentialsMode
  extraReadPaths: string[]
  extraWritePaths: string[]
  sanitizeEnv: boolean
}

export type SandboxExecSpec = {
  workspaceRoot: string
  gitCommonDir?: string
  execTmpDir: string
  dataDir: string
  uploadDir?: string
  otherWorkspaces: string[]
  policy: EffectiveSandboxPolicy
}

export type SandboxCommandOptions = {
  cwd: string
  workspaceRoot?: string
  policy: SandboxPolicy
  workspaceId?: string
  profileId?: string
  otherWorkspaces?: string[]
  gitCommonDir?: string
  env?: Record<string, string>
  timeoutMs?: number
  maxBuffer?: number
  signal?: AbortSignal
}

export type SandboxCommandResult = {
  stdout: string
  stderr: string
  code: number
  killed: boolean
  aborted: boolean
  sandboxed: boolean
}

export interface SandboxBackend {
  readonly id: ResolvedSandboxBackendId
  readonly name: string
  readonly platform: string
  probe(): Promise<SandboxBackendStatus>
  assertAvailable(): Promise<void>
  wrapCommand(argv: readonly string[], spec: SandboxExecSpec): Promise<string[]>
}

function abortDirResult<T>(signal: AbortSignal | undefined, path: string): Result<T, FileError> | undefined {
  return signal?.aborted ? err(new FileError('aborted', 'aborted', path)) : undefined
}

function toDirFileError(error: unknown, fallbackPath: string): FileError {
  if (error instanceof FileError) return error
  const cause = error instanceof Error ? error : new Error(String(error))
  const nodeError = error instanceof Error && 'code' in error
    ? (error as NodeJS.ErrnoException)
    : undefined
  const path = typeof nodeError?.path === 'string' ? nodeError.path : fallbackPath
  if (nodeError) {
    switch (nodeError.code) {
      case 'ABORT_ERR': return new FileError('aborted', nodeError.message, path, cause)
      case 'ENOENT': return new FileError('not_found', nodeError.message, path, cause)
      case 'EACCES':
      case 'EPERM': return new FileError('permission_denied', nodeError.message, path, cause)
      case 'ENOTDIR': return new FileError('not_directory', nodeError.message, path, cause)
      case 'EISDIR': return new FileError('is_directory', nodeError.message, path, cause)
      case 'EINVAL': return new FileError('invalid', nodeError.message, path, cause)
    }
  }
  return new FileError('unknown', cause.message, path, cause)
}

function dirEntryInfo(path: string, stats: Stats): Result<FileInfo, FileError> {
  const kind = stats.isFile()
    ? 'file'
    : stats.isDirectory()
      ? 'directory'
      : stats.isSymbolicLink()
        ? 'symlink'
        : undefined
  if (!kind) return err(new FileError('invalid', 'Unsupported file type', path))
  return ok({
    name: basename(path),
    path,
    kind,
    size: stats.size,
    mtimeMs: stats.mtimeMs,
  })
}

async function closeDirSafely(dir: Dir): Promise<void> {
  try {
    // Bun's Dir.close() returns undefined instead of a Promise, so wrapping with Promise.resolve
    // keeps closing compatible with both Node (Promise) and Bun (sync void) without throwing.
    await Promise.resolve(dir.close())
  } catch {
    // Match NodeDirReader.close(): teardown failures must not mask primary errors.
  }
}

class SafeDirReader implements DirReader {
  private readonly dir: Dir
  private readonly path: string
  private done = false
  private closed = false

  constructor(dir: Dir, path: string) {
    this.dir = dir
    this.path = path
  }

  async next(maxEntries: number, context: Context): Promise<Result<{ entries: FileInfo[]; done: boolean }, FileError>> {
    const aborted = abortDirResult<{ entries: FileInfo[]; done: boolean }>(context.abortSignal, this.path)
    if (aborted) return aborted
    if (this.closed) return err(new FileError('invalid', 'Directory reader is closed', this.path))
    if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0) {
      return err(new FileError('invalid', 'maxEntries must be a positive safe integer', this.path))
    }
    const entries: FileInfo[] = []
    try {
      while (!this.done && entries.length < maxEntries) {
        const entry = await this.dir.read()
        if (entry === null) {
          this.done = true
          break
        }
        const loopAbort = abortDirResult<{ entries: FileInfo[]; done: boolean }>(context.abortSignal, this.path)
        if (loopAbort) return loopAbort
        const entryPath = resolve(this.path, entry.name)
        let stats: Stats
        try {
          stats = await lstat(entryPath)
        } catch (error) {
          if (error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
            continue
          }
          return err(toDirFileError(error, entryPath))
        }
        const info = dirEntryInfo(entryPath, stats)
        if (info.ok) entries.push(info.value)
      }
      return ok({ entries, done: this.done })
    } catch (error) {
      return err(toDirFileError(error, this.path))
    }
  }

  async close(_context: Context): Promise<void> {
    if (this.closed) return
    this.closed = true
    await closeDirSafely(this.dir)
  }
}

export async function openSafeDirReader(cwd: string, rawPath: string, context: Context): Promise<Result<DirReader, FileError>> {
  const resolved = resolveUserPath(cwd, rawPath)
  const aborted = abortDirResult<DirReader>(context.abortSignal, resolved)
  if (aborted) return aborted
  try {
    // Bun's opendir() opens lazily and only throws ENOENT/ENOTDIR on the first read();
    // stat() up front keeps openSafeDirReader consistent with Node and surfaces real errors immediately.
    const stats = await stat(resolved)
    if (!stats.isDirectory()) return err(new FileError('not_directory', 'Not a directory', resolved))
    const dir = await opendir(resolved)
    const afterOpenAbort = abortDirResult<DirReader>(context.abortSignal, resolved)
    if (afterOpenAbort) {
      await closeDirSafely(dir)
      return afterOpenAbort
    }
    return ok(new SafeDirReader(dir, resolved))
  } catch (error) {
    return err(toDirFileError(error, resolved))
  }
}

class CompatNodeExecutionEnv extends NodeExecutionEnv {
  override openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>> {
    return openSafeDirReader(this.cwd, path, context)
  }
}

export type SandboxRuntimeOptions = {
  sandboxExecPath?: string
  bwrapPath?: string
  platform?: NodeJS.Platform
}

export const LINUX_BWRAP_SYSTEM_RO_DIRS = [
  '/usr',
  '/lib',
  '/lib64',
  '/bin',
  '/sbin',
  '/etc',
] as const

export const LINUX_SENSITIVE_HOME_DIRS = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.docker',
  '.config/gh',
  '.config/gcloud',
  '.azure',
  '.pi',
  '.ohmyagent',
] as const

export const LINUX_SENSITIVE_HOME_FILES = [
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  '.env',
] as const

export type LinuxBwrapBuildOptions = {
  workspaceRoot: string
  cwd?: string
  homeDir?: string
  execTmpDir?: string
  dataDir?: string
  gitCommonDir?: string
  uploadDir?: string
  otherWorkspaces?: readonly string[]
  sshAuthSock?: string
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  systemReadOnlyPaths?: readonly string[]
  extraSystemReadOnlyPaths?: readonly string[]
  existingSensitiveDirs?: readonly string[]
  existingSensitiveFiles?: readonly string[]
  existingGitCredentialPaths?: readonly string[]
  existingSshPublicKeyPaths?: readonly string[]
}

const SENSITIVE_HOME_RELPATHS = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.docker',
  '.config/gh',
  '.config/gcloud',
  '.azure',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  '.pi',
  '.ohmyagent',
  '.env',
  'Library/Keychains',
] as const

const PERSONAL_HOME_RELPATHS = [
  'Desktop',
  'Documents',
  'Downloads',
  'Mail',
  'Messages',
  'Pictures',
  'Movies',
  'Music',
] as const

const SENSITIVE_ENV_PATTERNS: readonly RegExp[] = [
  /_API_KEY$/i,
  /_SECRET(?:_KEY)?$/i,
  /_ACCESS_KEY$/i,
  /_SESSION_TOKEN$/i,
  /_TOKEN$/i,
  /_PASSWORD$/i,
  /_PRIVATE_KEY$/i,
  /_CREDENTIAL/i,
  /^OPENAI_/i,
  /^ANTHROPIC_/i,
  /^OPENROUTER_/i,
  /^DEEPSEEK_/i,
  /^DASHSCOPE_/i,
  /^GEMINI_/i,
  /^GOOGLE_API_KEY$/i,
  /^QWEN_/i,
  /^HF_TOKEN$/i,
  /^GITHUB_TOKEN$/i,
  /^GH_TOKEN$/i,
  /^NPM_TOKEN$/i,
  /^OTEL_EXPORTER_OTLP_HEADERS$/i,
]

function uniqueStrings(values: readonly string[] | undefined): string[] {
  if (!values?.length) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of values) {
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function normalizeOverride(raw: SandboxScopeOverride | undefined): SandboxScopeOverride | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out: SandboxScopeOverride = {}
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
  if (raw.filesystemMode && (SANDBOX_FILESYSTEM_MODES as readonly string[]).includes(raw.filesystemMode)) {
    out.filesystemMode = raw.filesystemMode
  }
  if (raw.networkMode && (SANDBOX_NETWORK_MODES as readonly string[]).includes(raw.networkMode)) {
    out.networkMode = raw.networkMode
  }
  if (raw.gitCredentials && (SANDBOX_GIT_CREDENTIALS_MODES as readonly string[]).includes(raw.gitCredentials)) {
    out.gitCredentials = raw.gitCredentials
  }
  const extraReadPaths = uniqueStrings(raw.extraReadPaths)
  if (extraReadPaths.length) out.extraReadPaths = extraReadPaths
  const extraWritePaths = uniqueStrings(raw.extraWritePaths)
  if (extraWritePaths.length) out.extraWritePaths = extraWritePaths
  return Object.keys(out).length ? out : undefined
}

function normalizeOverrideMap(raw: Record<string, SandboxScopeOverride> | undefined): Record<string, SandboxScopeOverride> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, SandboxScopeOverride> = {}
  for (const [key, value] of Object.entries(raw)) {
    const id = key.trim()
    if (!id) continue
    const normalized = normalizeOverride(value)
    if (normalized) out[id] = normalized
  }
  return out
}

export function normalizeSandboxPolicy(raw?: Partial<SandboxPolicy>): SandboxPolicy {
  const backend = raw?.backend && (SANDBOX_BACKENDS as readonly string[]).includes(raw.backend)
    ? raw.backend
    : DEFAULT_SANDBOX_POLICY.backend
  const filesystemMode = raw?.filesystemMode && (SANDBOX_FILESYSTEM_MODES as readonly string[]).includes(raw.filesystemMode)
    ? raw.filesystemMode
    : DEFAULT_SANDBOX_POLICY.filesystemMode
  const networkMode = raw?.networkMode && (SANDBOX_NETWORK_MODES as readonly string[]).includes(raw.networkMode)
    ? raw.networkMode
    : DEFAULT_SANDBOX_POLICY.networkMode
  const gitCredentials = raw?.gitCredentials && (SANDBOX_GIT_CREDENTIALS_MODES as readonly string[]).includes(raw.gitCredentials)
    ? raw.gitCredentials
    : DEFAULT_SANDBOX_POLICY.gitCredentials
  return {
    enabled: Boolean(raw?.enabled ?? DEFAULT_SANDBOX_POLICY.enabled),
    backend,
    filesystemMode,
    networkMode,
    gitCredentials,
    extraReadPaths: uniqueStrings(raw?.extraReadPaths),
    extraWritePaths: uniqueStrings(raw?.extraWritePaths),
    sanitizeEnv: raw?.sanitizeEnv ?? DEFAULT_SANDBOX_POLICY.sanitizeEnv,
    workspaceOverrides: normalizeOverrideMap(raw?.workspaceOverrides),
    profileOverrides: normalizeOverrideMap(raw?.profileOverrides),
  }
}

function applyOverride(base: EffectiveSandboxPolicy, override: SandboxScopeOverride | undefined): EffectiveSandboxPolicy {
  if (!override) return base
  return {
    ...base,
    enabled: override.enabled ?? base.enabled,
    filesystemMode: override.filesystemMode ?? base.filesystemMode,
    networkMode: override.networkMode ?? base.networkMode,
    gitCredentials: override.gitCredentials ?? base.gitCredentials,
    extraReadPaths: uniqueStrings([...base.extraReadPaths, ...(override.extraReadPaths ?? [])]),
    extraWritePaths: uniqueStrings([...base.extraWritePaths, ...(override.extraWritePaths ?? [])]),
  }
}

export function resolveEffectiveSandboxPolicy(
  policy: SandboxPolicy,
  scope?: { workspaceId?: string; profileId?: string },
): EffectiveSandboxPolicy {
  const normalized = normalizeSandboxPolicy(policy)
  let effective: EffectiveSandboxPolicy = {
    enabled: normalized.enabled,
    backend: normalized.backend,
    filesystemMode: normalized.filesystemMode,
    networkMode: normalized.networkMode,
    gitCredentials: normalized.gitCredentials,
    extraReadPaths: [...normalized.extraReadPaths],
    extraWritePaths: [...normalized.extraWritePaths],
    sanitizeEnv: normalized.sanitizeEnv,
  }
  if (scope?.workspaceId) {
    effective = applyOverride(effective, normalized.workspaceOverrides[scope.workspaceId])
  }
  if (scope?.profileId) {
    effective = applyOverride(effective, normalized.profileOverrides[scope.profileId])
  }
  return effective
}

function expandHome(input: string): string {
  if (input === '~') return homedir()
  if (input.startsWith('~/')) return join(homedir(), input.slice(2))
  return input
}

function resolveUserPath(cwd: string, input: string): string {
  let normalized = expandHome(input)
  if (normalized.startsWith('file://')) {
    try {
      normalized = fileURLToPath(normalized)
    } catch {
      // Preserve malformed file URLs as literal paths.
    }
  }
  return isAbsolute(normalized) ? resolve(normalized) : resolve(cwd, normalized)
}

function normalizeDarwinSystemAlias(path: string, platform: NodeJS.Platform): string {
  if (platform !== 'darwin') return path
  if (path === '/var' || path.startsWith('/var/')) return '/private' + path
  if (path === '/tmp' || path.startsWith('/tmp/')) return '/private' + path
  if (path === '/etc' || path.startsWith('/etc/')) return '/private' + path
  return path
}

/**
 * Resolves the canonical filesystem path even when the target (or trailing segments)
 * does not exist yet, by resolving the deepest existing ancestor via `realpath`.
 */
export async function canonicalizePath(input: string, platform: NodeJS.Platform = process.platform): Promise<string> {
  const resolved = resolve(expandHome(input))
  const trailing: string[] = []
  let current = resolved
  for (;;) {
    try {
      const real = await realpath(current)
      const combined = trailing.length ? join(real, ...trailing.reverse()) : real
      return normalizeDarwinSystemAlias(combined, platform)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        return normalizeDarwinSystemAlias(resolved, platform)
      }
      const parent = dirname(current)
      if (parent === current) return normalizeDarwinSystemAlias(resolved, platform)
      trailing.push(basename(current))
      current = parent
    }
  }
}

export function isPathInside(root: string, candidate: string): boolean {
  const part = relative(root, candidate)
  return part === '' || (!isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep))
}

export function escapeSbplString(value: string): string {
  if (/[\0\r\n]/.test(value)) {
    throw new Error(`Invalid sandbox path containing control characters: ${JSON.stringify(value)}`)
  }
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
}

function assertValidSandboxPath(value: string): string {
  if (/[\0\r\n]/.test(value)) {
    throw new Error(`Invalid sandbox path containing control characters: ${JSON.stringify(value)}`)
  }
  return value
}

function sbplSubpaths(paths: readonly string[]): string {
  return paths.map(path => `  (subpath "${escapeSbplString(path)}")`).join('\n')
}

function escapeSbplRegex(value: string): string {
  return escapeSbplString(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isManagedWorkspaceInsideDataDir(dataDir: string, workspaceRoot: string): boolean {
  if (workspaceRoot === dataDir || !isPathInside(dataDir, workspaceRoot)) return false
  const rel = relative(dataDir, workspaceRoot)
  const firstSegment = rel.split(sep)[0]
  return firstSegment === 'worktrees' || firstSegment === 'workspaces'
}

function isConversationUploadDirInsideDataDir(dataDir: string, uploadDir: string): boolean {
  const uploadsRoot = join(dataDir, 'uploads')
  if (uploadDir === uploadsRoot || !isPathInside(uploadsRoot, uploadDir)) return false
  const rel = relative(uploadsRoot, uploadDir)
  return rel.length > 0 && !rel.includes(sep)
}

export async function buildMacOsSeatbeltProfile(
  spec: SandboxExecSpec,
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  const home = await canonicalizePath(homedir(), platform)
  const hostTmp = await canonicalizePath(tmpdir(), platform)
  const workspaceRoot = await canonicalizePath(spec.workspaceRoot, platform)
  const gitCommonDir = spec.gitCommonDir ? await canonicalizePath(spec.gitCommonDir, platform) : undefined
  const execTmpDir = await canonicalizePath(spec.execTmpDir, platform)
  const dataDir = await canonicalizePath(spec.dataDir, platform)
  const safeGitCommonDir = gitCommonDir && !isPathInside(dataDir, gitCommonDir) ? gitCommonDir : undefined
  const extraReadPaths = await Promise.all(spec.policy.extraReadPaths.map(p => canonicalizePath(p, platform)))
  const extraWritePaths = await Promise.all(spec.policy.extraWritePaths.map(p => canonicalizePath(p, platform)))
  const otherWorkspaces = (await Promise.all(spec.otherWorkspaces.map(p => canonicalizePath(p, platform))))
    .filter(p => p !== workspaceRoot && !isPathInside(p, workspaceRoot))

  const allowWritePaths = uniqueStrings([
    workspaceRoot,
    ...(safeGitCommonDir ? [safeGitCommonDir] : []),
    execTmpDir,
    ...extraWritePaths,
  ])
  const allowReadPaths = uniqueStrings([
    workspaceRoot,
    ...(safeGitCommonDir ? [safeGitCommonDir] : []),
    execTmpDir,
    ...extraReadPaths,
    ...extraWritePaths,
  ])

  const denyReadPaths: string[] = [
    dataDir,
    ...otherWorkspaces,
    ...await Promise.all(SENSITIVE_HOME_RELPATHS.map(rel => canonicalizePath(join(home, rel), platform))),
    ...await Promise.all(PERSONAL_HOME_RELPATHS.map(rel => canonicalizePath(join(home, rel), platform))),
  ]

  if (spec.policy.filesystemMode === 'workspace-strict') {
    denyReadPaths.push(home, '/private/tmp', hostTmp)
  }

  const uniqueDenyReadPaths = uniqueStrings(denyReadPaths)
  const managedInsideDataDir = isManagedWorkspaceInsideDataDir(dataDir, workspaceRoot)
  const canonicalUploadDir = spec.uploadDir ? await canonicalizePath(spec.uploadDir, platform) : undefined
  const safeUploadDir = canonicalUploadDir && isConversationUploadDirInsideDataDir(dataDir, canonicalUploadDir)
    ? canonicalUploadDir
    : undefined

  const lines: string[] = [
    '(version 1)',
    '(allow default)',
    '',
    '; Deny all file writes by default; allow only active workspace, linked git-common-dir, per-run temp dir, and standard devices.',
    '(deny file-write*)',
    '(allow file-write*',
    '  (literal "/dev/null")',
    '  (literal "/dev/zero")',
    '  (literal "/dev/tty")',
    '  (literal "/dev/dtracehelper")',
    '  (literal "/dev/random")',
    '  (literal "/dev/urandom")',
    '  (subpath "/dev/fd")',
    sbplSubpaths(allowWritePaths),
    ')',
    '',
    '; Deny reading host credential stores, personal directories, other workspaces, and Host data dir.',
    '(deny file-read-data',
    sbplSubpaths(uniqueDenyReadPaths),
    ')',
    '',
    '; Allow reading the active workspace, linked git-common-dir, per-run temp dir, and explicitly authorized paths.',
    '(allow file-read-data',
    sbplSubpaths(allowReadPaths),
    ')',
    '',
    '; Always protect Host dataDir (preferences.json credentials & sessions.sqlite), even if nested inside workspace.',
    `(deny file-read-data (subpath "${escapeSbplString(dataDir)}"))`,
    `(deny file-write* (subpath "${escapeSbplString(dataDir)}"))`,
  ]

  if (managedInsideDataDir) {
    lines.push(
      '',
      '; Re-allow managed worktree/default workspace subdir inside dataDir while keeping Host state files protected.',
      `(allow file-read-data (subpath "${escapeSbplString(workspaceRoot)}"))`,
      `(allow file-write* (subpath "${escapeSbplString(workspaceRoot)}"))`,
    )
  }

  if (safeUploadDir) {
    lines.push(
      '',
      '; Re-allow read-only access to this conversation\'s materialized chat uploads inside dataDir.',
      `(allow file-read-data (subpath "${escapeSbplString(safeUploadDir)}"))`,
    )
  }

  if (spec.policy.gitCredentials === 'ssh-agent') {
    const sshDir = await canonicalizePath(join(home, '.ssh'), platform)
    const gitConfig = await canonicalizePath(join(home, '.gitconfig'), platform)
    const gitConfigDir = await canonicalizePath(join(home, '.config/git'), platform)
    lines.push(
      '',
      '; Allow non-secret SSH metadata & Git config for ssh-agent delegated Git auth (private keys stay denied).',
      '(allow file-read-data',
      `  (literal "${escapeSbplString(join(sshDir, 'known_hosts'))}")`,
      `  (literal "${escapeSbplString(join(sshDir, 'known_hosts.old'))}")`,
      `  (literal "${escapeSbplString(join(sshDir, 'config'))}")`,
      `  (subpath "${escapeSbplString(join(sshDir, 'config.d'))}")`,
      `  (regex #"^${escapeSbplRegex(sshDir)}/[^/]+\\.pub$")`,
      `  (literal "${escapeSbplString(gitConfig)}")`,
      `  (subpath "${escapeSbplString(gitConfigDir)}")`,
      ')',
    )
  } else if (spec.policy.gitCredentials === 'host') {
    const hostGitPaths = await Promise.all([
      canonicalizePath(join(home, '.ssh'), platform),
      canonicalizePath(join(home, '.config/gh'), platform),
      canonicalizePath(join(home, '.git-credentials'), platform),
      canonicalizePath(join(home, '.gitconfig'), platform),
      canonicalizePath(join(home, '.config/git'), platform),
      canonicalizePath(join(home, 'Library/Keychains'), platform),
    ])
    lines.push(
      '',
      '; Allow read-only access to Host Git/SSH/GH CLI credentials while keeping writes confined to workspace.',
      '(allow file-read-data',
      sbplSubpaths(uniqueStrings(hostGitPaths)),
      ')',
    )
  }

  if (spec.policy.networkMode === 'off') {
    lines.push(
      '',
      '; Block outbound and inbound network access (including loopback Host API).',
      '(deny network-outbound)',
      '(deny network-inbound)',
    )
  }

  return lines.join('\n') + '\n'
}

export function buildSandboxedEnv(
  baseEnv: NodeJS.ProcessEnv,
  extraEnv: Record<string, string> | undefined,
  inheritEnv: boolean,
  execTmpDir: string,
  policy: EffectiveSandboxPolicy,
): Record<string, string> {
  const result: Record<string, string> = {}
  if (inheritEnv) {
    for (const [key, value] of Object.entries(baseEnv)) {
      if (value === undefined) continue
      if (policy.sanitizeEnv && SENSITIVE_ENV_PATTERNS.some(pattern => pattern.test(key))) continue
      result[key] = value
    }
  }
  if (extraEnv) {
    for (const [key, value] of Object.entries(extraEnv)) {
      result[key] = value
    }
  }
  result.TMPDIR = execTmpDir
  result.TEMP = execTmpDir
  result.TMP = execTmpDir
  if (policy.filesystemMode === 'workspace-strict' && policy.gitCredentials === 'off' && !result.GIT_CONFIG_GLOBAL) {
    result.GIT_CONFIG_GLOBAL = '/dev/null'
  }
  return result
}

async function resolveDefaultShell(): Promise<string> {
  try {
    await access('/bin/bash', constants.X_OK)
    return '/bin/bash'
  } catch {
    return '/bin/sh'
  }
}

export function createMacOsSeatbeltBackend(options?: SandboxRuntimeOptions): SandboxBackend {
  const platform = options?.platform ?? process.platform
  const resolveBinary = () => options?.sandboxExecPath ?? process.env.PI_SANDBOX_EXEC_PATH ?? '/usr/bin/sandbox-exec'
  let verifiedBinary: string | undefined

  async function runProbe(binary: string): Promise<SandboxBackendStatus> {
    if (platform !== 'darwin') {
      return {
        id: 'macos-seatbelt',
        name: 'macOS Seatbelt (sandbox-exec)',
        platform: 'darwin',
        available: false,
        detail: `Unavailable on ${platform}. macOS Seatbelt requires macOS (darwin).`,
      }
    }
    try {
      await access(binary, constants.X_OK)
    } catch {
      return {
        id: 'macos-seatbelt',
        name: 'macOS Seatbelt (sandbox-exec)',
        platform: 'darwin',
        available: false,
        detail: `Sandbox binary not found or not executable: ${binary}`,
      }
    }
    try {
      await execFileAsync(binary, ['-p', '(version 1)(allow default)', '/usr/bin/true'], { timeout: 3_000 })
      return {
        id: 'macos-seatbelt',
        name: 'macOS Seatbelt (sandbox-exec)',
        platform: 'darwin',
        available: true,
        detail: `Ready (${binary})`,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        id: 'macos-seatbelt',
        name: 'macOS Seatbelt (sandbox-exec)',
        platform: 'darwin',
        available: false,
        detail: `macOS Seatbelt probe failed (${binary}): ${message}`,
      }
    }
  }

  return {
    id: 'macos-seatbelt',
    name: 'macOS Seatbelt (sandbox-exec)',
    platform: 'darwin',
    async probe() {
      const binary = resolveBinary()
      const status = await runProbe(binary)
      verifiedBinary = status.available ? binary : undefined
      return status
    },
    async assertAvailable() {
      const binary = resolveBinary()
      if (platform !== 'darwin') {
        throw new SandboxUnavailableError(
          'macos-seatbelt',
          `OS sandbox (macos-seatbelt) is unavailable on ${platform}. Refusing to fall back to unsandboxed host execution.`,
        )
      }
      try {
        await access(binary, constants.X_OK)
      } catch (error) {
        verifiedBinary = undefined
        throw new SandboxUnavailableError(
          'macos-seatbelt',
          `OS sandbox (macos-seatbelt) failed to start: ${binary} is missing or not executable. Refusing to fall back to unsandboxed host execution.`,
          error,
        )
      }
      if (verifiedBinary !== binary) {
        const status = await runProbe(binary)
        if (!status.available) {
          verifiedBinary = undefined
          throw new SandboxUnavailableError(
            'macos-seatbelt',
            `OS sandbox (macos-seatbelt) failed preflight: ${status.detail}. Refusing to fall back to unsandboxed host execution.`,
          )
        }
        verifiedBinary = binary
      }
    },
    async wrapCommand(argv, spec) {
      await this.assertAvailable()
      const binary = resolveBinary()
      const profile = await buildMacOsSeatbeltProfile(spec, platform)
      return [binary, '-p', profile, ...argv]
    },
  }
}

export function buildLinuxBwrapArgs(
  policy: EffectiveSandboxPolicy,
  command: string,
  args: readonly string[],
  options: LinuxBwrapBuildOptions,
): string[] {
  const workspaceRoot = assertValidSandboxPath(options.workspaceRoot)
  const homeDir = assertValidSandboxPath(options.homeDir ?? homedir())
  const dataDir = options.dataDir ? assertValidSandboxPath(options.dataDir) : undefined
  const execTmpDir = options.execTmpDir ? assertValidSandboxPath(options.execTmpDir) : undefined
  const gitCommonDir = options.gitCommonDir ? assertValidSandboxPath(options.gitCommonDir) : undefined
  const uploadDir = options.uploadDir ? assertValidSandboxPath(options.uploadDir) : undefined
  const cwd = options.cwd ? assertValidSandboxPath(options.cwd) : undefined

  const safeGitCommonDir = gitCommonDir && (!dataDir || !isPathInside(dataDir, gitCommonDir))
    ? gitCommonDir
    : undefined
  const managedInsideDataDir = Boolean(dataDir && isManagedWorkspaceInsideDataDir(dataDir, workspaceRoot))
  const safeUploadDir = dataDir && uploadDir && isConversationUploadDirInsideDataDir(dataDir, uploadDir)
    ? uploadDir
    : undefined

  const extraReadPaths = uniqueStrings(policy.extraReadPaths)
    .map(assertValidSandboxPath)
    .filter(p => !dataDir || !isPathInside(dataDir, p))
  const extraWritePaths = uniqueStrings(policy.extraWritePaths)
    .map(assertValidSandboxPath)
    .filter(p => !dataDir || !isPathInside(dataDir, p))
  const otherWorkspaces = uniqueStrings(options.otherWorkspaces)
    .map(assertValidSandboxPath)
    .filter(p => p !== workspaceRoot && !isPathInside(p, workspaceRoot))

  const argv: string[] = [
    '--die-with-parent',
    '--new-session',
    '--unshare-pid',
    '--unshare-ipc',
    '--unshare-uts',
  ]

  if (policy.networkMode === 'off') {
    argv.push('--unshare-net')
  }

  argv.push('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp')

  if (execTmpDir) {
    argv.push('--bind', execTmpDir, execTmpDir)
  }

  const systemRoDirs = uniqueStrings([
    ...(options.systemReadOnlyPaths ?? LINUX_BWRAP_SYSTEM_RO_DIRS),
    ...(options.extraSystemReadOnlyPaths ?? []),
  ]).map(assertValidSandboxPath)
  for (const dir of systemRoDirs) {
    argv.push('--ro-bind', dir, dir)
  }

  const maskedTmpfs = new Set<string>()
  const pushTmpfsMask = (target: string) => {
    if (maskedTmpfs.has(target)) return
    maskedTmpfs.add(target)
    argv.push('--tmpfs', target)
  }

  const hostGitAllowedDirs = new Set([
    join(homeDir, '.ssh'),
    join(homeDir, '.config/gh'),
  ])
  const hostGitAllowedFiles = new Set([
    join(homeDir, '.git-credentials'),
  ])

  if (policy.filesystemMode === 'workspace-write') {
    argv.push('--ro-bind', homeDir, homeDir)

    const sensitiveDirs = options.existingSensitiveDirs !== undefined
      ? uniqueStrings(options.existingSensitiveDirs).map(assertValidSandboxPath)
      : uniqueStrings([
          ...LINUX_SENSITIVE_HOME_DIRS.map(rel => join(homeDir, rel)),
          ...PERSONAL_HOME_RELPATHS.map(rel => join(homeDir, rel)),
        ]).map(assertValidSandboxPath)

    for (const dir of sensitiveDirs) {
      if (policy.gitCredentials === 'host' && hostGitAllowedDirs.has(dir)) continue
      pushTmpfsMask(dir)
    }

    const sensitiveFiles = options.existingSensitiveFiles !== undefined
      ? uniqueStrings(options.existingSensitiveFiles).map(assertValidSandboxPath)
      : uniqueStrings(LINUX_SENSITIVE_HOME_FILES.map(rel => join(homeDir, rel))).map(assertValidSandboxPath)

    for (const file of sensitiveFiles) {
      if (policy.gitCredentials === 'host' && hostGitAllowedFiles.has(file)) continue
      argv.push('--ro-bind', '/dev/null', file)
    }
  }

  for (const path of extraReadPaths) {
    argv.push('--ro-bind', path, path)
  }

  if (!managedInsideDataDir) {
    argv.push('--bind', workspaceRoot, workspaceRoot)
  }

  if (safeGitCommonDir) {
    argv.push('--bind', safeGitCommonDir, safeGitCommonDir)
  }

  for (const path of extraWritePaths) {
    argv.push('--bind', path, path)
  }

  // Mask sibling workspaces only if they fall under an already-mounted root.
  const mountedRoots: string[] = [
    ...(policy.filesystemMode === 'workspace-write' ? [homeDir] : []),
    ...extraReadPaths,
    ...extraWritePaths,
    ...(!managedInsideDataDir ? [workspaceRoot] : []),
  ]
  for (const other of otherWorkspaces) {
    if (mountedRoots.some(root => isPathInside(root, other))) {
      pushTmpfsMask(other)
    }
  }

  // Always protect Host dataDir (preferences.json & sessions.sqlite) when under any mounted root or hosting a managed workspace.
  const dataDirExposed = Boolean(
    dataDir && (
      managedInsideDataDir
      || mountedRoots.some(root => isPathInside(root, dataDir))
    ),
  )
  if (dataDir && dataDirExposed) {
    // Force mask after workspace/extra binds even if an earlier sensitive home entry matched.
    if (!maskedTmpfs.has(dataDir) || isPathInside(workspaceRoot, dataDir)) {
      maskedTmpfs.add(dataDir)
      argv.push('--tmpfs', dataDir)
    }
  }

  if (managedInsideDataDir) {
    argv.push('--bind', workspaceRoot, workspaceRoot)
  }

  if (safeUploadDir) {
    argv.push('--ro-bind', safeUploadDir, safeUploadDir)
  }

  // Git & SSH credential delegation
  const sshAuthSock = options.sshAuthSock ?? options.env?.SSH_AUTH_SOCK
  if (policy.gitCredentials === 'ssh-agent') {
    const sshDir = join(homeDir, '.ssh')
    const defaultAgentPaths = [
      join(sshDir, 'known_hosts'),
      join(sshDir, 'config'),
      join(homeDir, '.gitconfig'),
      join(homeDir, '.config/git'),
    ]
    const agentReadPaths = uniqueStrings([
      ...(options.existingGitCredentialPaths ?? defaultAgentPaths),
      ...(options.existingSshPublicKeyPaths ?? []),
    ]).map(assertValidSandboxPath)
    for (const path of agentReadPaths) {
      argv.push('--ro-bind', path, path)
    }
    if (sshAuthSock) {
      const validSock = assertValidSandboxPath(sshAuthSock)
      argv.push('--bind', validSock, validSock, '--setenv', 'SSH_AUTH_SOCK', validSock)
    }
  } else if (policy.gitCredentials === 'host') {
    if (policy.filesystemMode === 'workspace-strict') {
      const defaultHostPaths = [
        join(homeDir, '.ssh'),
        join(homeDir, '.config/gh'),
        join(homeDir, '.git-credentials'),
        join(homeDir, '.gitconfig'),
        join(homeDir, '.config/git'),
      ]
      const hostReadPaths = uniqueStrings(options.existingGitCredentialPaths ?? defaultHostPaths)
        .map(assertValidSandboxPath)
      for (const path of hostReadPaths) {
        argv.push('--ro-bind', path, path)
      }
    }
    if (sshAuthSock) {
      const validSock = assertValidSandboxPath(sshAuthSock)
      argv.push('--bind', validSock, validSock, '--setenv', 'SSH_AUTH_SOCK', validSock)
    }
  } else {
    argv.push('--unsetenv', 'SSH_AUTH_SOCK')
    if (policy.filesystemMode === 'workspace-strict') {
      argv.push('--setenv', 'GIT_CONFIG_GLOBAL', '/dev/null')
    }
  }

  if (policy.sanitizeEnv && options.env) {
    const scrubbedKeys = Object.keys(options.env)
      .filter(key => options.env?.[key] !== undefined && SENSITIVE_ENV_PATTERNS.some(pattern => pattern.test(key)))
      .sort()
    for (const key of scrubbedKeys) {
      argv.push('--unsetenv', key)
    }
  }

  if (cwd) {
    argv.push('--chdir', cwd)
  }

  argv.push('--', command, ...args)
  return argv
}

async function filterExistingPaths(paths: readonly string[]): Promise<string[]> {
  const existing: string[] = []
  for (const candidate of uniqueStrings(paths)) {
    const okStat = await lstat(candidate).catch(() => undefined)
    if (okStat) existing.push(candidate)
  }
  return existing
}

async function resolveLinuxBwrapBinary(options?: SandboxRuntimeOptions): Promise<{
  binary?: string
  explicit: boolean
  checkedPath?: string
}> {
  const explicit = options?.bwrapPath ?? process.env.PI_SANDBOX_BWRAP_PATH
  if (explicit && explicit.trim()) {
    return { binary: explicit.trim(), explicit: true, checkedPath: explicit.trim() }
  }
  const pathDirs = (process.env.PATH ?? '')
    .split(delimiter)
    .map(entry => entry.trim())
    .filter(Boolean)
  const candidates = uniqueStrings([
    '/usr/bin/bwrap',
    ...pathDirs.map(dir => join(dir, 'bwrap')),
  ])
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK)
      return { binary: candidate, explicit: false }
    } catch {
      // Continue searching candidates.
    }
  }
  return { binary: undefined, explicit: false }
}

export function createLinuxBwrapBackend(options?: SandboxRuntimeOptions): SandboxBackend {
  const platform = options?.platform ?? process.platform
  let verifiedBinary: string | undefined

  async function runProbe(): Promise<SandboxBackendStatus> {
    if (platform !== 'linux') {
      return {
        id: 'linux-bwrap',
        name: 'Linux Bubblewrap (bwrap)',
        platform: 'linux',
        available: false,
        detail: `Unavailable on ${platform}. Linux Bubblewrap requires Linux.`,
      }
    }
    const resolved = await resolveLinuxBwrapBinary(options)
    if (!resolved.binary) {
      return {
        id: 'linux-bwrap',
        name: 'Linux Bubblewrap (bwrap)',
        platform: 'linux',
        available: false,
        detail: 'Sandbox binary not found or not executable: bwrap (checked /usr/bin/bwrap and PATH). Install bubblewrap to enable Linux OS sandboxing.',
      }
    }
    try {
      await access(resolved.binary, constants.X_OK)
    } catch {
      return {
        id: 'linux-bwrap',
        name: 'Linux Bubblewrap (bwrap)',
        platform: 'linux',
        available: false,
        detail: `Sandbox binary not found or not executable: ${resolved.binary}`,
      }
    }
    try {
      await execFileAsync(resolved.binary, ['--ro-bind', '/', '/', '--', 'true'], { timeout: 3_000 })
      return {
        id: 'linux-bwrap',
        name: 'Linux Bubblewrap (bwrap)',
        platform: 'linux',
        available: true,
        detail: `Ready (${resolved.binary})`,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        id: 'linux-bwrap',
        name: 'Linux Bubblewrap (bwrap)',
        platform: 'linux',
        available: false,
        detail: `Linux Bubblewrap user-namespace probe failed (${resolved.binary}): ${message}`,
      }
    }
  }

  return {
    id: 'linux-bwrap',
    name: 'Linux Bubblewrap (bwrap)',
    platform: 'linux',
    async probe() {
      const status = await runProbe()
      if (status.available) {
        const resolved = await resolveLinuxBwrapBinary(options)
        verifiedBinary = resolved.binary
      } else {
        verifiedBinary = undefined
      }
      return status
    },
    async assertAvailable() {
      if (platform !== 'linux') {
        throw new SandboxUnavailableError(
          'linux-bwrap',
          `OS sandbox (linux-bwrap) is unavailable on ${platform}. Refusing to fall back to unsandboxed host execution.`,
        )
      }
      const resolved = await resolveLinuxBwrapBinary(options)
      if (!resolved.binary) {
        verifiedBinary = undefined
        throw new SandboxUnavailableError(
          'linux-bwrap',
          'OS sandbox (linux-bwrap) failed to start: bwrap is missing or not executable (checked /usr/bin/bwrap and PATH). Refusing to fall back to unsandboxed host execution.',
        )
      }
      try {
        await access(resolved.binary, constants.X_OK)
      } catch (error) {
        verifiedBinary = undefined
        throw new SandboxUnavailableError(
          'linux-bwrap',
          `OS sandbox (linux-bwrap) failed to start: ${resolved.binary} is missing or not executable. Refusing to fall back to unsandboxed host execution.`,
          error,
        )
      }
      if (verifiedBinary !== resolved.binary) {
        const status = await runProbe()
        if (!status.available) {
          verifiedBinary = undefined
          throw new SandboxUnavailableError(
            'linux-bwrap',
            `OS sandbox (linux-bwrap) failed preflight: ${status.detail}. Refusing to fall back to unsandboxed host execution.`,
          )
        }
        verifiedBinary = resolved.binary
      }
    },
    async wrapCommand(argv, spec) {
      await this.assertAvailable()
      const resolved = await resolveLinuxBwrapBinary(options)
      if (!resolved.binary) {
        throw new SandboxUnavailableError(
          'linux-bwrap',
          'OS sandbox (linux-bwrap) failed to start: bwrap binary disappeared before execution. Refusing to fall back to unsandboxed host execution.',
        )
      }
      if (argv.length === 0) {
        throw new Error('Cannot wrap empty command argv for linux-bwrap sandbox.')
      }

      const home = await canonicalizePath(homedir(), platform)
      const workspaceRoot = await canonicalizePath(spec.workspaceRoot, platform)
      const gitCommonDir = spec.gitCommonDir ? await canonicalizePath(spec.gitCommonDir, platform) : undefined
      const execTmpDir = await canonicalizePath(spec.execTmpDir, platform)
      const dataDir = await canonicalizePath(spec.dataDir, platform)
      const uploadDir = spec.uploadDir ? await canonicalizePath(spec.uploadDir, platform) : undefined
      const extraReadPaths = await Promise.all(spec.policy.extraReadPaths.map(p => canonicalizePath(p, platform)))
      const extraWritePaths = await Promise.all(spec.policy.extraWritePaths.map(p => canonicalizePath(p, platform)))
      const otherWorkspaces = await Promise.all(spec.otherWorkspaces.map(p => canonicalizePath(p, platform)))

      const existingSystemDirs = await filterExistingPaths(LINUX_BWRAP_SYSTEM_RO_DIRS)
      const extraSystemRo = spec.policy.networkMode === 'on'
        ? await filterExistingPaths(['/run/systemd/resolve'])
        : []

      const existingSensitiveDirs: string[] = []
      const existingSensitiveFiles: string[] = []
      if (spec.policy.filesystemMode === 'workspace-write') {
        for (const rel of [...LINUX_SENSITIVE_HOME_DIRS, ...PERSONAL_HOME_RELPATHS, ...LINUX_SENSITIVE_HOME_FILES]) {
          const candidate = await canonicalizePath(join(home, rel), platform)
          const st = await lstat(candidate).catch(() => undefined)
          if (!st) continue
          if (st.isDirectory()) existingSensitiveDirs.push(candidate)
          else existingSensitiveFiles.push(candidate)
        }
      }

      let existingGitCredentialPaths: string[] | undefined
      let existingSshPublicKeyPaths: string[] | undefined
      if (spec.policy.gitCredentials === 'ssh-agent') {
        const sshDir = await canonicalizePath(join(home, '.ssh'), platform)
        existingGitCredentialPaths = await filterExistingPaths([
          join(sshDir, 'known_hosts'),
          join(sshDir, 'known_hosts.old'),
          join(sshDir, 'config'),
          join(sshDir, 'config.d'),
          await canonicalizePath(join(home, '.gitconfig'), platform),
          await canonicalizePath(join(home, '.config/git'), platform),
        ])
        const sshEntries = await readdir(sshDir).catch(() => [])
        existingSshPublicKeyPaths = sshEntries
          .filter(name => name.endsWith('.pub'))
          .map(name => join(sshDir, name))
      } else if (spec.policy.gitCredentials === 'host') {
        existingGitCredentialPaths = await filterExistingPaths([
          await canonicalizePath(join(home, '.ssh'), platform),
          await canonicalizePath(join(home, '.config/gh'), platform),
          await canonicalizePath(join(home, '.git-credentials'), platform),
          await canonicalizePath(join(home, '.gitconfig'), platform),
          await canonicalizePath(join(home, '.config/git'), platform),
        ])
      }

      const rawSock = process.env.SSH_AUTH_SOCK
      const sshAuthSock = rawSock && await stat(rawSock).then(() => true).catch(() => false)
        ? await canonicalizePath(rawSock, platform)
        : undefined

      const bwrapArgs = buildLinuxBwrapArgs(
        {
          ...spec.policy,
          extraReadPaths,
          extraWritePaths,
        },
        argv[0],
        argv.slice(1),
        {
          workspaceRoot,
          homeDir: home,
          execTmpDir,
          dataDir,
          gitCommonDir,
          uploadDir,
          otherWorkspaces,
          sshAuthSock,
          systemReadOnlyPaths: existingSystemDirs,
          extraSystemReadOnlyPaths: extraSystemRo,
          existingSensitiveDirs,
          existingSensitiveFiles,
          existingGitCredentialPaths,
          existingSshPublicKeyPaths,
        },
      )
      return [resolved.binary, ...bwrapArgs]
    },
  }
}

export class SandboxManager {
  private readonly backends: SandboxBackend[]
  private readonly platform: NodeJS.Platform
  private readonly dataDir: string
  private readonly runtimeOptions?: SandboxRuntimeOptions
  private tmpRootPromise?: Promise<string>

  constructor(dataDir: string, options?: SandboxRuntimeOptions) {
    this.dataDir = dataDir
    this.platform = options?.platform ?? process.platform
    this.runtimeOptions = options
    this.backends = [
      createMacOsSeatbeltBackend(options),
      createLinuxBwrapBackend(options),
    ]
  }

  private async ensureTmpRoot(): Promise<string> {
    if (!this.tmpRootPromise) {
      this.tmpRootPromise = mkdtemp(join(tmpdir(), 'oma-sandbox-')).then(async dir => {
        await mkdir(join(dir, 'spill'), { recursive: true, mode: 0o700 })
        return dir
      })
    }
    return this.tmpRootPromise
  }

  async close(): Promise<void> {
    if (!this.tmpRootPromise) return
    const dir = await this.tmpRootPromise.catch(() => undefined)
    this.tmpRootPromise = undefined
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
  }

  private selectBackend(backendId: SandboxBackendId): SandboxBackend | undefined {
    if (backendId === 'auto') {
      return this.backends.find(item => item.platform === this.platform)
    }
    return this.backends.find(item => item.id === backendId)
  }

  private unsupportedBackendDetail(backendId: SandboxBackendId): string {
    const supported = this.backends.map(item => `${item.id} (${item.platform})`).join(', ')
    if (backendId === 'auto') {
      return `No OS sandbox backend is available on ${this.platform}. Supported backends: ${supported}.`
    }
    return `OS sandbox backend "${backendId}" is not supported on ${this.platform}. Supported backends: ${supported}.`
  }

  async status(backendId: SandboxBackendId = 'auto'): Promise<SandboxStatus> {
    const [statuses, sshAgent] = await Promise.all([
      Promise.all(this.backends.map(backend => backend.probe())),
      this.platform === 'win32' ? Promise.resolve(undefined) : probeSshAgent(),
    ])
    const selected = this.selectBackend(backendId)
    const selectedStatus = selected ? statuses.find(item => item.id === selected.id) : undefined
    if (selectedStatus?.available) {
      return {
        platform: this.platform,
        activeBackend: selectedStatus.id,
        available: true,
        detail: selectedStatus.detail,
        backends: statuses,
        sshAgent,
      }
    }
    return {
      platform: this.platform,
      activeBackend: null,
      available: false,
      detail: selectedStatus?.detail ?? this.unsupportedBackendDetail(backendId),
      backends: statuses,
      sshAgent,
    }
  }

  async createExecutionEnv(params: {
    cwd: string
    policy: SandboxPolicy
    workspaceId?: string
    profileId?: string
    otherWorkspaces: string[]
    gitCommonDir?: string
    uploadDir?: string
  }): Promise<ExecutionEnv> {
    const effective = resolveEffectiveSandboxPolicy(params.policy, {
      workspaceId: params.workspaceId,
      profileId: params.profileId,
    })
    if (!effective.enabled) {
      return new CompatNodeExecutionEnv({ cwd: params.cwd })
    }
    const backend = this.selectBackend(effective.backend)
    if (!backend) {
      throw new SandboxUnavailableError(
        effective.backend,
        `${this.unsupportedBackendDetail(effective.backend)} Refusing to fall back to unsandboxed host execution.`,
      )
    }
    await backend.assertAvailable()
    const tmpRoot = await this.ensureTmpRoot()
    const spillDir = await canonicalizePath(join(tmpRoot, 'spill'), this.platform)
    const workspaceRoot = await canonicalizePath(params.cwd, this.platform)
    const dataDir = await canonicalizePath(this.dataDir, this.platform)
    const resolvedGitCommonDir = params.gitCommonDir ?? await resolveGitCommonDir(params.cwd)
    const gitCommonDir = resolvedGitCommonDir ? await canonicalizePath(resolvedGitCommonDir, this.platform) : undefined
    const canonicalUploadDir = params.uploadDir ? await canonicalizePath(params.uploadDir, this.platform) : undefined
    const safeUploadDir = canonicalUploadDir && isConversationUploadDirInsideDataDir(dataDir, canonicalUploadDir)
      ? canonicalUploadDir
      : undefined
    const extraReadPaths = await Promise.all(effective.extraReadPaths.map(p => canonicalizePath(p, this.platform)))
    const extraWritePaths = await Promise.all(effective.extraWritePaths.map(p => canonicalizePath(p, this.platform)))

    return new SandboxedExecutionEnv({
      cwd: params.cwd,
      workspaceRoot,
      gitCommonDir,
      dataDir,
      ...(safeUploadDir ? { uploadDir: safeUploadDir } : {}),
      tmpRoot,
      spillDir,
      otherWorkspaces: params.otherWorkspaces,
      extraReadPaths,
      extraWritePaths,
      policy: effective,
      backend,
      platform: this.platform,
    })
  }

  async runCommand(argv: readonly string[], options: SandboxCommandOptions): Promise<SandboxCommandResult> {
    if (argv.length === 0) {
      return { stdout: '', stderr: 'Empty argv: no program to run', code: 1, killed: false, aborted: false, sandboxed: false }
    }
    const effective = resolveEffectiveSandboxPolicy(options.policy, {
      workspaceId: options.workspaceId,
      profileId: options.profileId,
    })
    const runRaw = (
      command: string,
      args: readonly string[],
      env: NodeJS.ProcessEnv | Record<string, string>,
      sandboxed: boolean,
    ): Promise<SandboxCommandResult> => new Promise(resolvePromise => {
      execFile(command, [...args], {
        cwd: options.cwd,
        timeout: options.timeoutMs,
        maxBuffer: options.maxBuffer,
        signal: options.signal,
        env,
        encoding: 'utf8',
      }, (error, stdout, stderr) => {
        const err = error as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null
        const aborted = Boolean(options.signal?.aborted || err?.code === 'ABORT_ERR')
        const code = !err ? 0 : typeof err.code === 'number' ? err.code : 1
        const stderrText = String(stderr ?? '') || (err && typeof err.code !== 'number' ? err.message : '')
        resolvePromise({
          stdout: String(stdout ?? ''),
          stderr: stderrText,
          code,
          killed: Boolean(err?.killed),
          aborted,
          sandboxed,
        })
      })
    })

    if (!effective.enabled) {
      const env = options.env ? { ...process.env, ...options.env } : process.env
      return runRaw(argv[0], argv.slice(1), env, false)
    }

    const backend = this.selectBackend(effective.backend)
    if (!backend) {
      throw new SandboxUnavailableError(
        effective.backend,
        `${this.unsupportedBackendDetail(effective.backend)} Refusing to fall back to unsandboxed host execution.`,
      )
    }
    await backend.assertAvailable()
    const tmpRoot = await this.ensureTmpRoot()
    const execTmpDir = await mkdtemp(join(tmpRoot, 'exec-'))
    try {
      const workspaceRoot = await canonicalizePath(options.workspaceRoot ?? options.cwd, this.platform)
      const dataDir = await canonicalizePath(this.dataDir, this.platform)
      const resolvedGitCommonDir = options.gitCommonDir ?? await resolveGitCommonDir(workspaceRoot)
      const gitCommonDir = resolvedGitCommonDir ? await canonicalizePath(resolvedGitCommonDir, this.platform) : undefined
      const wrappedArgv = await backend.wrapCommand(argv, {
        workspaceRoot,
        gitCommonDir,
        execTmpDir,
        dataDir,
        otherWorkspaces: options.otherWorkspaces ?? [],
        policy: effective,
      })
      const env = buildSandboxedEnv(
        process.env,
        options.env,
        true,
        execTmpDir,
        effective,
      )
      return await runRaw(wrappedArgv[0], wrappedArgv.slice(1), env, true)
    } finally {
      await rm(execTmpDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  async runSelfTest(policyInput: SandboxPolicy): Promise<SandboxTestResult> {
    const policy = normalizeSandboxPolicy(policyInput)
    const backend = this.selectBackend(policy.backend)
    if (!backend) {
      return {
        ok: false,
        backend: null,
        detail: `Sandbox backend "${policy.backend}" is not supported on ${this.platform}.`,
        checks: [{ name: 'Backend availability', passed: false, detail: `Unsupported backend on ${this.platform}` }],
      }
    }
    const probe = await backend.probe()
    if (!probe.available) {
      return {
        ok: false,
        backend: null,
        detail: probe.detail,
        checks: [{ name: 'Backend availability', passed: false, detail: probe.detail }],
      }
    }

    const checks: SandboxTestCheck[] = [
      { name: 'Backend availability', passed: true, detail: probe.detail },
    ]
    const scratch = await mkdtemp(join(tmpdir(), 'oma-sandbox-selftest-'))
    try {
      const workspace = join(scratch, 'workspace')
      const otherWorkspace = join(scratch, 'other-workspace')
      const fakeDataDir = join(scratch, 'host-data')
      await mkdir(workspace, { recursive: true })
      await mkdir(otherWorkspace, { recursive: true })
      await mkdir(fakeDataDir, { recursive: true })
      await writeFile(join(workspace, 'allowed.txt'), 'workspace-ok\n')
      await writeFile(join(otherWorkspace, 'sibling-secret.txt'), 'SIBLING_SECRET_DO_NOT_READ\n')
      await writeFile(join(fakeDataDir, 'preferences.json'), '{"secret":"HOST_DATA_SECRET"}\n')

      const tempManager = new SandboxManager(fakeDataDir, this.runtimeOptions)
      try {
        const testPolicy: SandboxPolicy = {
          ...policy,
          enabled: true,
          workspaceOverrides: {},
          profileOverrides: {},
        }
        const env = await tempManager.createExecutionEnv({
          cwd: workspace,
          policy: testPolicy,
          otherWorkspaces: [otherWorkspace],
        })

        // Check 1: Allowed workspace read + write via bash
        let wsOut = ''
        const wsRes = await env.exec(
          'cat allowed.txt && echo "wrote-inside" > created.txt && cat created.txt',
          { onOutput: text => { wsOut += text }, timeout: 10 },
          BACKGROUND_CONTEXT,
        )
        const wsPassed = wsRes.ok && wsRes.value.exitCode === 0 && wsOut.includes('workspace-ok') && wsOut.includes('wrote-inside')
        checks.push({
          name: 'Workspace read & write',
          passed: wsPassed,
          detail: wsPassed ? 'Allowed reading and writing inside the active workspace.' : `Unexpected output or exit: ${wsOut.trim() || (wsRes.ok ? wsRes.value.exitCode : wsRes.error.message)}`,
        })

        // Check 2: Unauthorized write outside workspace blocked by OS kernel
        const blockedWriteTarget = join(otherWorkspace, 'escape.txt')
        let writeOut = ''
        const writeRes = await env.exec(
          `echo "escape" > "${blockedWriteTarget}"`,
          { onOutput: text => { writeOut += text }, timeout: 10 },
          BACKGROUND_CONTEXT,
        )
        let escapeExists = false
        try { await access(blockedWriteTarget); escapeExists = true } catch {}
        const writeBlocked = writeRes.ok && writeRes.value.exitCode !== 0 && !escapeExists
        checks.push({
          name: 'Block unauthorized write',
          passed: writeBlocked,
          detail: writeBlocked
            ? 'Blocked writing outside the active workspace (kernel denied).'
            : `Write was not blocked: ${writeOut.trim()}`,
        })

        // Check 3: Unauthorized read of Host dataDir & sibling workspace blocked by OS kernel
        let readOut = ''
        const readRes = await env.exec(
          `cat "${join(fakeDataDir, 'preferences.json')}" "${join(otherWorkspace, 'sibling-secret.txt')}"`,
          { onOutput: text => { readOut += text }, timeout: 10 },
          BACKGROUND_CONTEXT,
        )
        const readBlocked = readRes.ok && readRes.value.exitCode !== 0
          && !readOut.includes('HOST_DATA_SECRET')
          && !readOut.includes('SIBLING_SECRET_DO_NOT_READ')
        checks.push({
          name: 'Block unauthorized read',
          passed: readBlocked,
          detail: readBlocked
            ? 'Blocked reading Host data directory and sibling workspaces.'
            : `Unauthorized data was readable: ${readOut.trim()}`,
        })

        // Check 4: Built-in file tool boundary on ExecutionEnv
        const fileToolRead = await env.readTextFile(join(otherWorkspace, 'sibling-secret.txt'), BACKGROUND_CONTEXT)
        const fileToolBlocked = !fileToolRead.ok && fileToolRead.error.code === 'permission_denied'
        checks.push({
          name: 'File tool workspace boundary',
          passed: fileToolBlocked,
          detail: fileToolBlocked
            ? 'Blocked direct file tool access outside the active workspace.'
            : 'Direct file tool read was not blocked.',
        })

        // Check 5: Network isolation (when networkMode === 'off')
        if (testPolicy.networkMode === 'off') {
          let netOut = ''
          const netRes = await env.exec(
            `"${process.execPath}" -e 'fetch("http://127.0.0.1:1").then(() => process.exit(0)).catch(() => process.exit(42))'`,
            { onOutput: text => { netOut += text }, timeout: 10 },
            BACKGROUND_CONTEXT,
          )
          const netBlocked = netRes.ok && netRes.value.exitCode !== 0
          checks.push({
            name: 'Network isolation',
            passed: netBlocked,
            detail: netBlocked
              ? 'Blocked outbound network requests while network mode is Off.'
              : `Network access was not blocked: ${netOut.trim()}`,
          })
        }

        // Check 6 (conditional): SSH agent readiness when ssh-agent Git auth is enabled
        if (testPolicy.gitCredentials === 'ssh-agent') {
          const agent = await probeSshAgent()
          checks.push({
            name: 'Git SSH agent',
            passed: agent.available && agent.identities > 0,
            detail: agent.detail,
          })
        }
      } finally {
        await tempManager.close()
      }

      const allPassed = checks.every(item => item.passed)
      return {
        ok: allPassed,
        backend: backend.id,
        detail: allPassed
          ? `All ${checks.length} sandbox isolation checks passed (${backend.name}).`
          : 'One or more sandbox isolation checks failed.',
        checks,
      }
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(() => {})
    }
  }
}

type SandboxedEnvOptions = {
  cwd: string
  workspaceRoot: string
  gitCommonDir?: string
  dataDir: string
  uploadDir?: string
  tmpRoot: string
  spillDir: string
  otherWorkspaces: string[]
  extraReadPaths: string[]
  extraWritePaths: string[]
  policy: EffectiveSandboxPolicy
  backend: SandboxBackend
  platform: NodeJS.Platform
}

class SandboxedExecutionEnv implements ExecutionEnv {
  readonly id: string
  cwd: string
  private readonly inner: NodeExecutionEnv
  private readonly opts: SandboxedEnvOptions
  private readonly readRoots: string[]
  private readonly writeRoots: string[]
  private readonly managedInsideDataDir: boolean

  constructor(opts: SandboxedEnvOptions) {
    this.opts = opts
    this.cwd = opts.cwd
    this.inner = new CompatNodeExecutionEnv({ cwd: opts.cwd })
    this.inner.createTempDir = (prefix, context) => this.createTempDir(prefix, context)
    this.id = `sandbox:${opts.backend.id}:${opts.workspaceRoot}`
    this.readRoots = uniqueStrings([
      opts.workspaceRoot,
      opts.spillDir,
      ...(opts.uploadDir ? [opts.uploadDir] : []),
      ...opts.extraReadPaths,
      ...opts.extraWritePaths,
    ])
    this.writeRoots = uniqueStrings([opts.workspaceRoot, ...opts.extraWritePaths])
    this.managedInsideDataDir = isManagedWorkspaceInsideDataDir(opts.dataDir, opts.workspaceRoot)
  }

  private async checkPath(rawPath: string, mode: 'read' | 'write'): Promise<Result<string, FileError>> {
    const resolved = resolveUserPath(this.cwd, rawPath)
    const canonical = await canonicalizePath(resolved, this.opts.platform)
    const insideAllowedManaged = this.managedInsideDataDir && isPathInside(this.opts.workspaceRoot, canonical)
    const insideAllowedUpload = mode === 'read' && Boolean(this.opts.uploadDir && isPathInside(this.opts.uploadDir, canonical))
    if (isPathInside(this.opts.dataDir, canonical) && !insideAllowedManaged && !insideAllowedUpload) {
      return err(new FileError(
        'permission_denied',
        `OS sandbox blocked ${mode} access to protected Host data directory: ${rawPath}`,
        resolved,
      ))
    }
    const roots = mode === 'write' ? this.writeRoots : this.readRoots
    if (!roots.some(root => isPathInside(root, canonical))) {
      return err(new FileError(
        'permission_denied',
        `OS sandbox blocked ${mode} access outside allowed workspace: ${rawPath}`,
        resolved,
      ))
    }
    return ok(resolved)
  }

  async absolutePath(path: string, context: Context): Promise<Result<string, FileError>> {
    return this.inner.absolutePath(path, context)
  }

  async joinPath(parts: string[], context: Context): Promise<Result<string, FileError>> {
    return this.inner.joinPath(parts, context)
  }

  async readTextFile(path: string, context: Context): Promise<Result<string, FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    return this.inner.readTextFile(allowed.value, context)
  }

  async openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    return this.inner.openTextLineReader(allowed.value, context)
  }

  async readTextLines(path: string, options: { maxLines?: number } | undefined, context: Context): Promise<Result<string[], FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    return this.inner.readTextLines(allowed.value, options, context)
  }

  async readBinaryFile(path: string, context: Context): Promise<Result<Uint8Array, FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    return this.inner.readBinaryFile(allowed.value, context)
  }

  async openBinaryReader(path: string, options: { noFollow?: boolean } | undefined, context: Context): Promise<Result<BinaryReader, FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    return this.inner.openBinaryReader(allowed.value, options, context)
  }

  async writeFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>> {
    const allowed = await this.checkPath(path, 'write')
    if (!allowed.ok) return allowed
    return this.inner.writeFile(allowed.value, content, context)
  }

  async appendFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>> {
    const allowed = await this.checkPath(path, 'write')
    if (!allowed.ok) return allowed
    return this.inner.appendFile(allowed.value, content, context)
  }

  async truncateFile(path: string, size: number, context: Context): Promise<Result<void, FileError>> {
    const allowed = await this.checkPath(path, 'write')
    if (!allowed.ok) return allowed
    return this.inner.truncateFile(allowed.value, size, context)
  }

  async flushFile(path: string, context: Context): Promise<Result<void, FileError>> {
    const allowed = await this.checkPath(path, 'write')
    if (!allowed.ok) return allowed
    return this.inner.flushFile(allowed.value, context)
  }

  async flushDir(path: string, context: Context): Promise<Result<void, FileError>> {
    const allowed = await this.checkPath(path, 'write')
    if (!allowed.ok) return allowed
    return this.inner.flushDir(allowed.value, context)
  }

  async renameFile(sourcePath: string, destinationPath: string, context: Context): Promise<Result<void, FileError>> {
    const source = await this.checkPath(sourcePath, 'write')
    if (!source.ok) return source
    const destination = await this.checkPath(destinationPath, 'write')
    if (!destination.ok) return destination
    return this.inner.renameFile(source.value, destination.value, context)
  }

  async fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    return this.inner.fileInfo(allowed.value, context)
  }

  async listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    return this.inner.listDir(allowed.value, context)
  }

  async listFiles(path: string, options: ListFilesOptions | undefined, context: Context): Promise<Result<FileListing, FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    const innerEnv: ExecutionEnv = this.inner
    if (!innerEnv.listFiles) return err(new FileError('not_supported', 'listFiles is not supported', allowed.value))
    return innerEnv.listFiles(allowed.value, options, context)
  }

  async openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    return this.inner.openDirReader(allowed.value, context)
  }

  async watch(targets: readonly WatchTarget[], onChange: (change: FileChange) => void, context: Context): Promise<Result<FileWatcher, FileError>> {
    for (const target of targets) {
      const allowed = await this.checkPath(target.path, 'read')
      if (!allowed.ok) return allowed
    }
    return this.inner.watch(targets, onChange, context)
  }

  async canonicalPath(path: string, context: Context): Promise<Result<string, FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    return this.inner.canonicalPath(allowed.value, context)
  }

  async exists(path: string, context: Context): Promise<Result<boolean, FileError>> {
    const allowed = await this.checkPath(path, 'read')
    if (!allowed.ok) return allowed
    return this.inner.exists(allowed.value, context)
  }

  async createDir(path: string, options: { recursive?: boolean } | undefined, context: Context): Promise<Result<void, FileError>> {
    const allowed = await this.checkPath(path, 'write')
    if (!allowed.ok) return allowed
    return this.inner.createDir(allowed.value, options, context)
  }

  async remove(path: string, options: { recursive?: boolean; force?: boolean } | undefined, context: Context): Promise<Result<void, FileError>> {
    const allowed = await this.checkPath(path, 'write')
    if (!allowed.ok) return allowed
    return this.inner.remove(allowed.value, options, context)
  }

  async createTempDir(prefix: string | undefined, _context: Context): Promise<Result<string, FileError>> {
    try {
      await mkdir(this.opts.spillDir, { recursive: true, mode: 0o700 })
      const dir = await mkdtemp(join(this.opts.spillDir, prefix ?? 'tmp-'))
      return ok(dir)
    } catch (error) {
      return err(new FileError('unknown', error instanceof Error ? error.message : String(error), this.opts.spillDir))
    }
  }

  async createTempFile(options: { prefix?: string; suffix?: string } | undefined, context: Context): Promise<Result<string, FileError>> {
    const dir = await this.createTempDir('tmp-', context)
    if (!dir.ok) return dir
    const filePath = join(dir.value, `${options?.prefix ?? ''}${randomUUID()}${options?.suffix ?? ''}`)
    try {
      await writeFile(filePath, '')
      return ok(filePath)
    } catch (error) {
      return err(new FileError('unknown', error instanceof Error ? error.message : String(error), filePath))
    }
  }

  async exec(command: string | readonly string[], options: ShellExecOptions | undefined, context: Context): Promise<Result<ShellExecResult, ExecutionError>> {
    const effectiveCwd = options?.cwd ? resolveUserPath(this.cwd, options.cwd) : this.cwd
    const cwdAllowed = await this.checkPath(effectiveCwd, 'read')
    if (!cwdAllowed.ok) {
      return err(new ExecutionError('spawn_error', cwdAllowed.error.message, cwdAllowed.error))
    }

    let innerArgv: string[]
    if (typeof command === 'string') {
      const shell = await resolveDefaultShell()
      innerArgv = [shell, '-c', command]
    } else {
      if (command.length === 0) return err(new ExecutionError('spawn_error', 'Empty argv: no program to run'))
      innerArgv = [...command]
    }

    const execTmpDir = await mkdtemp(join(this.opts.tmpRoot, 'exec-'))
    try {
      const wrappedArgv = await this.opts.backend.wrapCommand(innerArgv, {
        workspaceRoot: this.opts.workspaceRoot,
        gitCommonDir: this.opts.gitCommonDir,
        execTmpDir,
        dataDir: this.opts.dataDir,
        ...(this.opts.uploadDir ? { uploadDir: this.opts.uploadDir } : {}),
        otherWorkspaces: this.opts.otherWorkspaces,
        policy: this.opts.policy,
      })
      const env = buildSandboxedEnv(
        process.env,
        options?.env,
        options?.inheritEnv ?? true,
        execTmpDir,
        this.opts.policy,
      )
      const result = await this.inner.exec(wrappedArgv, {
        ...options,
        cwd: effectiveCwd,
        env,
        inheritEnv: false,
      }, context)
      if (!result.ok && result.error.code === 'spawn_error') {
        return err(new ExecutionError(
          'spawn_error',
          `OS sandbox (${this.opts.backend.id}) failed to start command: ${result.error.message}. Refusing to fall back to unsandboxed host execution.`,
          result.error,
        ))
      }
      return result
    } catch (error) {
      if (error instanceof SandboxUnavailableError) {
        return err(new ExecutionError('spawn_error', error.message, error))
      }
      const message = error instanceof Error ? error.message : String(error)
      return err(new ExecutionError(
        'spawn_error',
        `OS sandbox (${this.opts.backend.id}) failed to initialize: ${message}. Refusing to fall back to unsandboxed host execution.`,
        error instanceof Error ? error : undefined,
      ))
    } finally {
      await rm(execTmpDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  async cleanup(context: Context): Promise<void> {
    await this.inner.cleanup(context)
  }
}
