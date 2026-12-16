import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { access, mkdir, realpath, rm, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type {
  GitChangedFile,
  GitCommitSummary,
  GitWorktreeEntry,
  SandboxSshAgentStatus,
  SessionGitPushResult,
  SessionGitStatus,
  SessionWorktree,
  SessionWorktreeStatus,
  WorkspaceGitInfo,
  WorktreeRemovalResult,
} from '../protocol/index.ts'

const execFileAsync = promisify(execFile)

export class GitWorktreeError extends Error {
  readonly code: 'not_git_repo' | 'branch_in_use' | 'invalid_branch' | 'invalid_worktree' | 'dirty_worktree' | 'push_blocked' | 'git_failed'
  readonly statusCode: number
  constructor(
    code: GitWorktreeError['code'],
    message: string,
    statusCode = 400,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'GitWorktreeError'
    this.code = code
    this.statusCode = statusCode
  }
}

async function git(args: readonly string[], cwd: string, timeout = 15_000): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('git', [...args], {
    cwd,
    timeout,
    maxBuffer: 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
    },
  })
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target)
    return true
  } catch {
    return false
  }
}

async function canonicalIfExists(target: string): Promise<string> {
  try {
    return await realpath(target)
  } catch {
    return resolve(target)
  }
}

export async function isGitRepo(dir: string): Promise<boolean> {
  if (!dir || !(await pathExists(dir))) return false
  try {
    const { stdout } = await git(['rev-parse', '--is-inside-work-tree'], dir, 5_000)
    return stdout.trim() === 'true'
  } catch {
    return false
  }
}

/**
 * Resolves the canonical root of the Git worktree containing `dir`.
 */
export async function resolveGitToplevel(dir: string): Promise<string | undefined> {
  if (!dir || !(await pathExists(dir))) return undefined
  try {
    const { stdout } = await git(['rev-parse', '--show-toplevel'], dir, 5_000)
    const trimmed = stdout.trim()
    return trimmed ? await canonicalIfExists(trimmed) : undefined
  } catch {
    return undefined
  }
}

/**
 * Resolves the canonical shared `.git` directory when `dir` is a linked Git worktree
 * (i.e. `.git` is a file pointing to `<main-repo>/.git/worktrees/<name>`).
 * Returns `undefined` when `dir` is not a linked worktree or when the resolved path
 * does not look like a Git metadata directory.
 */
export async function resolveGitCommonDir(dir: string): Promise<string | undefined> {
  if (!dir || !(await pathExists(dir))) return undefined
  try {
    const [topRes, gitDirRes, commonRes] = await Promise.all([
      git(['rev-parse', '--show-toplevel'], dir, 5_000),
      git(['rev-parse', '--git-dir'], dir, 5_000),
      git(['rev-parse', '--git-common-dir'], dir, 5_000),
    ])
    const toplevel = await canonicalIfExists(topRes.stdout.trim())
    const gitDir = await canonicalIfExists(resolve(dir, gitDirRes.stdout.trim()))
    const commonDir = await canonicalIfExists(resolve(dir, commonRes.stdout.trim()))
    // Only linked worktrees have a distinct gitDir under `<commonDir>/worktrees/...`.
    if (!commonDir || commonDir === toplevel || gitDir === commonDir) return undefined
    // Guardrail: verify HEAD exists inside commonDir so we never over-broaden sandbox scope.
    if (!(await pathExists(join(commonDir, 'HEAD')))) return undefined
    return commonDir
  } catch {
    return undefined
  }
}

/**
 * Resolves the canonical main repository root for either the main working tree or any linked worktree.
 */
export async function resolveMainRepoRoot(dir: string): Promise<string | undefined> {
  if (!dir || !(await pathExists(dir))) return undefined
  try {
    const worktrees = await listGitWorktrees(dir)
    const main = worktrees.find(item => item.isMain)
    if (main) return main.path
    return await resolveGitToplevel(dir)
  } catch {
    return await resolveGitToplevel(dir)
  }
}

export async function listGitWorktrees(dir: string): Promise<GitWorktreeEntry[]> {
  const { stdout } = await git(['worktree', 'list', '--porcelain'], dir, 8_000)
  const blocks = stdout.trim().split(/\r?\n\r?\n/).filter(Boolean)
  const entries: GitWorktreeEntry[] = []
  for (let index = 0; index < blocks.length; index++) {
    const lines = blocks[index].split(/\r?\n/)
    let wtPath = ''
    let head: string | undefined
    let branch: string | undefined
    let detached = false
    let bare = false
    let locked = false
    let prunable = false
    for (const line of lines) {
      if (line.startsWith('worktree ')) wtPath = line.slice('worktree '.length).trim()
      else if (line.startsWith('HEAD ')) head = line.slice('HEAD '.length).trim()
      else if (line.startsWith('branch ')) branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '')
      else if (line === 'detached') detached = true
      else if (line === 'bare') bare = true
      else if (line === 'locked' || line.startsWith('locked ')) locked = true
      else if (line === 'prunable' || line.startsWith('prunable ')) prunable = true
    }
    if (!wtPath) continue
    entries.push({
      path: await canonicalIfExists(wtPath),
      head,
      branch,
      detached: detached || undefined,
      bare: bare || undefined,
      isMain: index === 0,
      locked: locked || undefined,
      prunable: prunable || undefined,
    })
  }
  return entries
}

export async function listGitBranches(dir: string): Promise<string[]> {
  try {
    const { stdout } = await git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], dir, 8_000)
    return stdout.split(/\r?\n/).map(item => item.trim()).filter(Boolean).sort()
  } catch {
    return []
  }
}

export async function currentGitBranch(dir: string): Promise<{ branch?: string; detached: boolean; headSha?: string }> {
  let headSha: string | undefined
  try {
    const res = await git(['rev-parse', '--short', 'HEAD'], dir, 5_000)
    headSha = res.stdout.trim() || undefined
  } catch {
    // Unborn HEAD
  }
  try {
    const res = await git(['symbolic-ref', '--short', 'HEAD'], dir, 5_000)
    const branch = res.stdout.trim()
    return { branch: branch || undefined, detached: !branch, headSha }
  } catch {
    return { branch: undefined, detached: Boolean(headSha), headSha }
  }
}

export async function inspectWorkspaceGit(workspacePath: string): Promise<WorkspaceGitInfo> {
  if (!(await isGitRepo(workspacePath))) {
    return { isGitRepo: false, branches: [], worktrees: [] }
  }
  const [repoRoot, head, branches, worktrees] = await Promise.all([
    resolveMainRepoRoot(workspacePath),
    currentGitBranch(workspacePath),
    listGitBranches(workspacePath),
    listGitWorktrees(workspacePath),
  ])
  return {
    isGitRepo: true,
    repoRoot: repoRoot ?? await canonicalIfExists(workspacePath),
    currentBranch: head.branch,
    branches,
    worktrees,
  }
}

function sanitizeBranchSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/\/+/g, '/')
    .replace(/-+/g, '-')
    .replace(/^[-/]+|[-/]+$/g, '')
    .slice(0, 60)
}

function directorySlugForBranch(branch: string): string {
  const base = branch
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return base || 'worktree'
}

export async function validateBranchName(repoRoot: string, branch: string): Promise<string> {
  const trimmed = branch.trim()
  if (!trimmed || trimmed.startsWith('-') || trimmed.includes('..') || /\s/.test(trimmed)) {
    throw new GitWorktreeError('invalid_branch', `Invalid Git branch name: "${branch}".`, 400)
  }
  try {
    await git(['check-ref-format', '--branch', trimmed], repoRoot, 5_000)
    return trimmed
  } catch (error) {
    throw new GitWorktreeError('invalid_branch', `Invalid Git branch name: "${trimmed}".`, 400, error)
  }
}

async function branchExists(repoRoot: string, branch: string): Promise<boolean> {
  try {
    await git(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], repoRoot, 5_000)
    return true
  } catch {
    return false
  }
}

async function hasCommitHead(repoRoot: string): Promise<boolean> {
  try {
    await git(['rev-parse', '--verify', 'HEAD'], repoRoot, 5_000)
    return true
  } catch {
    return false
  }
}

export async function createManagedWorktree(input: {
  workspacePath: string
  baseDir: string
  branch?: string
  baseBranch?: string
}): Promise<SessionWorktree> {
  if (!(await isGitRepo(input.workspacePath))) {
    throw new GitWorktreeError('not_git_repo', 'Selected workspace is not a Git repository.', 400)
  }
  const repoRoot = (await resolveMainRepoRoot(input.workspacePath)) ?? await canonicalIfExists(input.workspacePath)
  if (!(await hasCommitHead(repoRoot))) {
    throw new GitWorktreeError('git_failed', 'Cannot create a Git worktree before the repository has an initial commit.', 400)
  }

  const head = await currentGitBranch(input.workspacePath)
  const suffix = randomBytes(3).toString('hex')
  const requestedBranch = input.branch?.trim()
    ? await validateBranchName(repoRoot, input.branch.trim())
    : `oma/${sanitizeBranchSlug(basename(repoRoot) || 'task')}-${suffix}`

  const existingWorktrees = await listGitWorktrees(repoRoot)
  const occupied = existingWorktrees.find(item => item.branch === requestedBranch)
  if (occupied) {
    throw new GitWorktreeError(
      'branch_in_use',
      `Branch "${requestedBranch}" is already checked out in worktree "${occupied.path}". Choose a different branch or attach that existing worktree.`,
      409,
    )
  }

  const existingLocalBranch = await branchExists(repoRoot, requestedBranch)
  const baseBranch = input.baseBranch?.trim() || head.branch || 'HEAD'

  await mkdir(input.baseDir, { recursive: true, mode: 0o700 })
  let targetPath = join(input.baseDir, directorySlugForBranch(requestedBranch))
  if (await pathExists(targetPath)) {
    targetPath = join(input.baseDir, `${directorySlugForBranch(requestedBranch)}-${randomBytes(2).toString('hex')}`)
  }

  try {
    if (existingLocalBranch) {
      await git(['worktree', 'add', targetPath, requestedBranch], repoRoot, 20_000)
    } else {
      await git(['worktree', 'add', '-b', requestedBranch, targetPath, baseBranch], repoRoot, 20_000)
    }
    const canonicalPath = await canonicalIfExists(targetPath)
    return {
      mode: 'managed',
      repoRoot,
      path: canonicalPath,
      branch: requestedBranch,
      baseBranch: existingLocalBranch ? undefined : (baseBranch === 'HEAD' ? head.branch : baseBranch),
      createdAt: Date.now(),
    }
  } catch (error) {
    await rm(targetPath, { recursive: true, force: true }).catch(() => {})
    const err = error as { stderr?: string; message?: string }
    const detail = (err.stderr || err.message || 'Failed to create Git worktree.').trim()
    throw new GitWorktreeError('git_failed', `Failed to create Git worktree: ${detail}`, 400, error)
  }
}

export async function attachExistingWorktree(input: {
  workspacePath: string
  worktreePath: string
}): Promise<SessionWorktree> {
  if (!(await isGitRepo(input.workspacePath))) {
    throw new GitWorktreeError('not_git_repo', 'Selected workspace is not a Git repository.', 400)
  }
  const repoRoot = (await resolveMainRepoRoot(input.workspacePath)) ?? await canonicalIfExists(input.workspacePath)
  const requested = await canonicalIfExists(input.worktreePath)
  const worktrees = await listGitWorktrees(repoRoot)
  const matched = worktrees.find(item => item.path === requested)
  if (!matched) {
    throw new GitWorktreeError(
      'invalid_worktree',
      `Worktree "${input.worktreePath}" does not belong to repository "${repoRoot}".`,
      400,
    )
  }
  if (matched.bare) {
    throw new GitWorktreeError('invalid_worktree', 'Cannot bind a session to a bare Git repository.', 400)
  }
  if (matched.prunable || !(await pathExists(matched.path))) {
    throw new GitWorktreeError('invalid_worktree', `Worktree directory "${matched.path}" is missing on disk.`, 400)
  }
  const head = await currentGitBranch(matched.path)
  return {
    mode: 'existing',
    repoRoot,
    path: matched.path,
    branch: matched.branch ?? head.branch ?? (head.headSha ? `detached@${head.headSha}` : 'HEAD'),
    createdAt: Date.now(),
  }
}

export async function validateSessionWorktree(worktree: SessionWorktree): Promise<{
  ok: boolean
  status: SessionWorktreeStatus
  detail?: string
}> {
  if (!(await pathExists(worktree.path))) {
    return {
      ok: false,
      status: 'missing',
      detail: `Bound worktree path no longer exists: ${worktree.path}. Refusing to fall back to the main workspace.`,
    }
  }
  try {
    const info = await stat(worktree.path)
    if (!info.isDirectory()) {
      return {
        ok: false,
        status: 'invalid',
        detail: `Bound worktree path is not a directory: ${worktree.path}. Refusing to fall back to the main workspace.`,
      }
    }
  } catch {
    return {
      ok: false,
      status: 'missing',
      detail: `Bound worktree path is inaccessible: ${worktree.path}. Refusing to fall back to the main workspace.`,
    }
  }
  const toplevel = await resolveGitToplevel(worktree.path)
  const canonicalTarget = await canonicalIfExists(worktree.path)
  if (!toplevel || toplevel !== canonicalTarget) {
    return {
      ok: false,
      status: 'invalid',
      detail: `Bound directory is no longer a valid Git worktree: ${worktree.path}. Refusing to fall back to the main workspace.`,
    }
  }
  return { ok: true, status: 'ok' }
}

async function readUpstreamInfo(cwd: string): Promise<{ upstream?: string; ahead?: number; behind?: number }> {
  try {
    const up = await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], cwd, 5_000)
    const upstream = up.stdout.trim()
    if (!upstream) return {}
    const counts = await git(['rev-list', '--left-right', '--count', `${upstream}...HEAD`], cwd, 5_000)
    const parts = counts.stdout.trim().split(/\s+/).map(Number)
    const behind = Number.isFinite(parts[0]) ? parts[0] : 0
    const ahead = Number.isFinite(parts[1]) ? parts[1] : 0
    return { upstream, ahead, behind }
  } catch {
    return {}
  }
}

async function countUnpushedCommits(cwd: string, baseBranch?: string): Promise<number> {
  const upstream = await readUpstreamInfo(cwd)
  if (upstream.upstream) return upstream.ahead ?? 0
  if (baseBranch) {
    try {
      const { stdout } = await git(['rev-list', '--count', `${baseBranch}..HEAD`], cwd, 5_000)
      const count = Number(stdout.trim())
      if (Number.isFinite(count)) return count
    } catch {
      // Base branch may have been deleted or renamed; fall through.
    }
  }
  try {
    const { stdout } = await git(['rev-list', '--count', 'HEAD', '--not', '--remotes'], cwd, 5_000)
    const count = Number(stdout.trim())
    return Number.isFinite(count) ? count : 0
  } catch {
    return 0
  }
}

async function readWorkingTreeChanges(cwd: string): Promise<{
  changedFiles: GitChangedFile[]
  uncommittedCount: number
  untrackedCount: number
}> {
  const { stdout } = await git(['status', '--porcelain'], cwd, 8_000)
  const lines = stdout.split(/\r?\n/).filter(Boolean)
  const changedFiles: GitChangedFile[] = []
  let untrackedCount = 0
  for (const line of lines) {
    const code = line.slice(0, 2)
    const filePath = line.slice(3).trim()
    if (!filePath) continue
    if (code === '??') untrackedCount += 1
    changedFiles.push({ status: code.trim() || 'M', path: filePath })
  }
  return {
    changedFiles: changedFiles.slice(0, 100),
    uncommittedCount: lines.length,
    untrackedCount,
  }
}

async function readRecentCommits(cwd: string, limit = 5): Promise<GitCommitSummary[]> {
  try {
    const { stdout } = await git(['log', `-n${limit}`, '--format=%h\t%s\t%cr'], cwd, 5_000)
    return stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map(line => {
        const [sha = '', subject = '', authorDate] = line.split('\t')
        return { sha, subject, authorDate: authorDate || undefined }
      })
      .filter(item => item.sha)
  } catch {
    return []
  }
}

async function hasAnyRemote(cwd: string): Promise<boolean> {
  try {
    const { stdout } = await git(['remote'], cwd, 5_000)
    return Boolean(stdout.trim())
  } catch {
    return false
  }
}

export async function inspectSessionGit(effectiveCwd: string | undefined, worktree?: SessionWorktree): Promise<SessionGitStatus> {
  if (worktree) {
    const validity = await validateSessionWorktree(worktree)
    if (!validity.ok) {
      return {
        isGitRepo: true,
        mode: worktree.mode,
        status: validity.status,
        statusDetail: validity.detail,
        repoRoot: worktree.repoRoot,
        path: worktree.path,
        branch: worktree.branch,
        baseBranch: worktree.baseBranch,
        canPush: false,
        canRemoveWorktree: worktree.mode === 'managed',
      }
    }
  }

  const targetDir = worktree?.path ?? effectiveCwd
  if (!targetDir || !(await isGitRepo(targetDir))) {
    return {
      isGitRepo: false,
      mode: 'main',
      status: 'ok',
    }
  }

  const [repoRoot, head, upstream, changes, recentCommits, remoteReady] = await Promise.all([
    worktree ? Promise.resolve(worktree.repoRoot) : resolveMainRepoRoot(targetDir),
    currentGitBranch(targetDir),
    readUpstreamInfo(targetDir),
    readWorkingTreeChanges(targetDir),
    readRecentCommits(targetDir, 5),
    hasAnyRemote(targetDir),
  ])

  return {
    isGitRepo: true,
    mode: worktree ? worktree.mode : 'main',
    status: 'ok',
    repoRoot: repoRoot ?? await canonicalIfExists(targetDir),
    path: await canonicalIfExists(targetDir),
    branch: head.branch ?? worktree?.branch,
    baseBranch: worktree?.baseBranch,
    detached: head.detached || undefined,
    headSha: head.headSha,
    upstream: upstream.upstream,
    ahead: upstream.ahead,
    behind: upstream.behind,
    clean: changes.uncommittedCount === 0,
    uncommittedCount: changes.uncommittedCount,
    untrackedCount: changes.untrackedCount,
    changedFiles: changes.changedFiles,
    recentCommits,
    canPush: Boolean(remoteReady && head.branch && !head.detached),
    canRemoveWorktree: worktree?.mode === 'managed',
  }
}

export async function removeManagedWorktree(
  worktree: SessionWorktree,
  options?: { force?: boolean },
): Promise<WorktreeRemovalResult> {
  if (worktree.mode !== 'managed') {
    return {
      removed: false,
      path: worktree.path,
      message: 'Existing user-owned worktrees are never deleted automatically by ohmyagent.',
    }
  }

  const force = Boolean(options?.force)
  const exists = await pathExists(worktree.path)
  if (!exists) {
    if (await pathExists(worktree.repoRoot)) {
      await git(['worktree', 'prune'], worktree.repoRoot, 8_000).catch(() => {})
    }
    return {
      removed: true,
      path: worktree.path,
      message: 'Worktree directory was already missing; pruned stale Git worktree metadata.',
    }
  }

  if (!force) {
    const valid = await validateSessionWorktree(worktree)
    if (valid.ok) {
      const [changes, unpushedCount] = await Promise.all([
        readWorkingTreeChanges(worktree.path),
        countUnpushedCommits(worktree.path, worktree.baseBranch),
      ])
      if (changes.uncommittedCount > 0 || unpushedCount > 0) {
        const parts: string[] = []
        if (changes.uncommittedCount > 0) parts.push(`${changes.uncommittedCount} uncommitted change(s)`)
        if (unpushedCount > 0) parts.push(`${unpushedCount} unpushed commit(s)`)
        return {
          removed: false,
          dirty: true,
          uncommittedCount: changes.uncommittedCount,
          unpushedCount,
          path: worktree.path,
          message: `Preserved worktree with ${parts.join(' and ')} at ${worktree.path}. Commit/push or confirm forced removal to discard.`,
        }
      }
    }
  }

  try {
    const args = force
      ? ['worktree', 'remove', '--force', worktree.path]
      : ['worktree', 'remove', worktree.path]
    await git(args, worktree.repoRoot, 15_000)
    await git(['worktree', 'prune'], worktree.repoRoot, 8_000).catch(() => {})
    return {
      removed: true,
      path: worktree.path,
      message: `Removed managed worktree at ${worktree.path}.`,
    }
  } catch (error) {
    if (force) {
      await rm(worktree.path, { recursive: true, force: true }).catch(() => {})
      await git(['worktree', 'prune'], worktree.repoRoot, 8_000).catch(() => {})
      return {
        removed: true,
        path: worktree.path,
        message: `Force-removed worktree directory at ${worktree.path}.`,
      }
    }
    const err = error as { stderr?: string; message?: string }
    throw new GitWorktreeError(
      'dirty_worktree',
      (err.stderr || err.message || 'Failed to remove worktree.').trim(),
      409,
      error,
    )
  }
}

export async function pushSessionBranch(
  cwd: string,
  options?: { allowMain?: boolean },
): Promise<SessionGitPushResult> {
  if (!(await isGitRepo(cwd))) {
    throw new GitWorktreeError('not_git_repo', 'Active directory is not a Git repository.', 400)
  }
  const head = await currentGitBranch(cwd)
  if (!head.branch || head.detached) {
    throw new GitWorktreeError('push_blocked', 'Cannot push from a detached HEAD. Switch to a branch first.', 400)
  }
  if ((head.branch === 'main' || head.branch === 'master') && !options?.allowMain) {
    throw new GitWorktreeError(
      'push_blocked',
      `Direct push to "${head.branch}" requires explicit confirmation.`,
      409,
    )
  }
  const { stdout: remotesOut } = await git(['remote'], cwd, 5_000)
  const remotes = remotesOut.split(/\r?\n/).map(item => item.trim()).filter(Boolean)
  if (!remotes.length) {
    throw new GitWorktreeError('push_blocked', 'No Git remote is configured for this repository.', 400)
  }
  const upstream = await readUpstreamInfo(cwd)
  const remote = upstream.upstream?.split('/')[0] || (remotes.includes('origin') ? 'origin' : remotes[0])
  try {
    const args = upstream.upstream
      ? ['push', remote, head.branch]
      : ['push', '-u', remote, head.branch]
    const { stdout, stderr } = await git(args, cwd, 60_000)
    const output = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n') || `Pushed ${head.branch} to ${remote}.`
    return {
      ok: true,
      branch: head.branch,
      remote,
      output: output.slice(0, 2_000),
    }
  } catch (error) {
    const err = error as { stderr?: string; stdout?: string; message?: string }
    const detail = (err.stderr || err.stdout || err.message || 'git push failed').trim()
    throw new GitWorktreeError('git_failed', detail.slice(0, 1_500), 502, error)
  }
}

export async function probeSshAgent(): Promise<SandboxSshAgentStatus> {
  if (!process.env.SSH_AUTH_SOCK) {
    return {
      available: false,
      identities: 0,
      detail: 'SSH_AUTH_SOCK is not set in the Host environment.',
    }
  }
  try {
    const { stdout } = await execFileAsync('ssh-add', ['-l'], {
      timeout: 3_000,
      env: process.env,
    })
    const lines = stdout.split(/\r?\n/).map(item => item.trim()).filter(Boolean)
    const identities = lines.length
    return {
      available: true,
      identities,
      detail: identities > 0
        ? `${identities} SSH key(s) loaded in ssh-agent.`
        : 'ssh-agent is running, but has no identities loaded.',
    }
  } catch (error) {
    const err = error as { code?: number | string; stdout?: string; stderr?: string; message?: string }
    const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}`.trim()
    // ssh-add exits 1 when the agent is reachable but has no identities loaded.
    if (err.code === 1 && /no identities/i.test(combined)) {
      return {
        available: true,
        identities: 0,
        detail: 'ssh-agent is running, but has no identities loaded. Run `ssh-add --apple-use-keychain` in your terminal.',
      }
    }
    return {
      available: false,
      identities: 0,
      detail: combined || (err.message ?? 'Could not contact ssh-agent.'),
    }
  }
}
