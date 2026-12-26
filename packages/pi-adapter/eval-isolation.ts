import { execFile } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { EvalGraderResult, EvalIsolationMode, EvalOutcomeGrader, SandboxPolicy } from '../protocol/index.ts'
import { isGitRepo } from './git-worktree.ts'
import { SandboxUnavailableError } from './sandbox.ts'
import type { SandboxManager } from './sandbox.ts'

export type EvalSandboxContext = {
  manager: SandboxManager
  policy: SandboxPolicy
  workspaceId?: string
  profileId?: string
  otherWorkspaces?: string[]
}

const execFileAsync = promisify(execFile)
const SKIP_COPY_NAMES = new Set(['.git', 'node_modules', '.next', 'dist', '.turbo'])

export type IsolatedWorkspaceHandle = {
  cwd: string
  mode: EvalIsolationMode
  cleanup: () => Promise<void>
}

export async function prepareIsolatedWorkspace(
  sourcePath: string,
  mode: EvalIsolationMode = 'none',
): Promise<IsolatedWorkspaceHandle> {
  if (mode === 'none') {
    return { cwd: sourcePath, mode: 'none', cleanup: async () => {} }
  }

  if (mode === 'git_worktree' && await isGitRepo(sourcePath)) {
    const base = await mkdtemp(join(tmpdir(), 'oma-eval-wt-'))
    const wtDir = join(base, 'worktree')
    try {
      await execFileAsync('git', ['worktree', 'add', '--detach', wtDir, 'HEAD'], {
        cwd: sourcePath,
        timeout: 15_000,
      })
      return {
        cwd: wtDir,
        mode: 'git_worktree',
        cleanup: async () => {
          await execFileAsync('git', ['worktree', 'remove', '--force', wtDir], {
            cwd: sourcePath,
            timeout: 10_000,
          }).catch(() => {})
          await rm(base, { recursive: true, force: true }).catch(() => {})
        },
      }
    } catch {
      await rm(base, { recursive: true, force: true }).catch(() => {})
      // Fall through to temp_copy if worktree creation fails (e.g. unborn HEAD)
    }
  }

  const copyDir = await mkdtemp(join(tmpdir(), 'oma-eval-copy-'))
  await cp(sourcePath, copyDir, {
    recursive: true,
    filter: src => {
      const rel = relative(sourcePath, src)
      if (!rel) return true
      const first = rel.split(/[\\/]/)[0]
      return !SKIP_COPY_NAMES.has(first)
    },
  })
  return {
    cwd: copyDir,
    mode: 'temp_copy',
    cleanup: async () => {
      await rm(copyDir, { recursive: true, force: true }).catch(() => {})
    },
  }
}

export async function captureWorkspaceDiff(cwd: string, mode: EvalIsolationMode): Promise<string | undefined> {
  if (mode === 'git_worktree') {
    try {
      const { stdout } = await execFileAsync('git', ['status', '--short'], { cwd, timeout: 5_000 })
      const trimmed = stdout.trim()
      return trimmed ? trimmed.slice(0, 1000) : undefined
    } catch {
      return undefined
    }
  }
  return undefined
}

function safeWorkspacePath(cwd: string, relPath: string): string | undefined {
  const resolved = resolve(cwd, relPath)
  const rel = relative(cwd, resolved)
  if (!rel || rel.startsWith('..') || resolve(rel) === resolved) return undefined
  return resolved
}

export async function runOutcomeGrader(
  grader: EvalOutcomeGrader,
  input: { cwd: string; output: string; prompt: string; sandbox?: EvalSandboxContext },
  signal?: AbortSignal,
): Promise<EvalGraderResult> {
  const started = Date.now()
  const name = grader.name?.trim() || 'Workspace outcome'
  const base = { graderId: grader.id, graderKind: grader.kind, graderName: name } as const
  const failures: string[] = []

  for (const relPath of grader.filesExist ?? []) {
    const target = safeWorkspacePath(input.cwd, relPath)
    if (!target) {
      failures.push(`Invalid file path "${relPath}"`)
      continue
    }
    try {
      await stat(target)
    } catch {
      failures.push(`Expected file "${relPath}" does not exist`)
    }
  }

  for (const check of grader.fileContains ?? []) {
    const target = safeWorkspacePath(input.cwd, check.path)
    if (!target) {
      failures.push(`Invalid file path "${check.path}"`)
      continue
    }
    try {
      const content = await readFile(target, 'utf8')
      if (!content.includes(check.text)) {
        failures.push(`File "${check.path}" did not contain "${check.text.slice(0, 60)}"`)
      }
    } catch {
      failures.push(`Could not read "${check.path}"`)
    }
  }

  if (grader.command?.trim()) {
    const timeoutMs = Math.min(Math.max(grader.timeoutMs ?? 15_000, 500), 60_000)
    const evalEnv = {
      EVAL_OUTPUT: input.output.slice(0, 32_000),
      EVAL_PROMPT: input.prompt.slice(0, 16_000),
    }
    if (input.sandbox) {
      try {
        const result = await input.sandbox.manager.runCommand(['/bin/sh', '-c', grader.command], {
          cwd: input.cwd,
          workspaceRoot: input.cwd,
          policy: input.sandbox.policy,
          workspaceId: input.sandbox.workspaceId,
          profileId: input.sandbox.profileId,
          otherWorkspaces: input.sandbox.otherWorkspaces,
          env: evalEnv,
          timeoutMs,
          maxBuffer: 256 * 1024,
          signal,
        })
        if (result.aborted) {
          return { ...base, status: 'error', reason: 'Outcome command was cancelled.', durationMs: Date.now() - started }
        }
        if (result.code !== 0) {
          const snippet = (result.stderr || result.stdout || '').trim().slice(0, 200)
          failures.push(result.killed
            ? `Command timed out after ${timeoutMs}ms`
            : `Command exited ${result.code}${snippet ? `: ${snippet}` : ''}`)
        }
      } catch (error) {
        if (error instanceof SandboxUnavailableError) {
          return { ...base, status: 'error', reason: error.message, durationMs: Date.now() - started }
        }
        return {
          ...base,
          status: 'error',
          reason: error instanceof Error ? error.message : 'Outcome command failed.',
          durationMs: Date.now() - started,
        }
      }
    } else {
      try {
        await execFileAsync('/bin/sh', ['-c', grader.command], {
          cwd: input.cwd,
          timeout: timeoutMs,
          maxBuffer: 256 * 1024,
          signal,
          env: {
            ...process.env,
            ...evalEnv,
          },
        })
      } catch (error) {
        const err = error as { code?: number | string; killed?: boolean; stderr?: string; stdout?: string; message?: string }
        if (signal?.aborted || err.code === 'ABORT_ERR') {
          return { ...base, status: 'error', reason: 'Outcome command was cancelled.', durationMs: Date.now() - started }
        }
        const snippet = (err.stderr || err.stdout || '').trim().slice(0, 200)
        failures.push(typeof err.code === 'number'
          ? `Command exited ${err.code}${snippet ? `: ${snippet}` : ''}`
          : (err.killed ? `Command timed out after ${timeoutMs}ms` : (err.message ?? 'Command failed')))
      }
    }
  }

  const passed = failures.length === 0
  return {
    ...base,
    status: passed ? 'passed' : 'failed',
    score: passed ? 1 : 0,
    reason: passed ? 'All workspace outcome assertions passed.' : failures.join('; '),
    durationMs: Date.now() - started,
  }
}
