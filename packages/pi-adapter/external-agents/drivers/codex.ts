import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  ExternalEngineDetection,
  ExternalEngineModelOption,
  ExternalPermissionMode,
} from '../../../protocol/index.ts'
import { redactStructured, redactTextFields } from '../../redaction.ts'
import {
  formatArgsPreview,
  hasFlag,
  parseVersionOutput,
  resolveCliExecutable,
  runProbeCommand,
  sanitizeUserExtraArgs,
} from '../probe.ts'
import type {
  DriverDetectContext,
  DriverInvocation,
  DriverStreamParser,
  ExternalAgentDriver,
  ExternalAgentEvent,
  ExternalAgentUsage,
  ExternalExecutionRequest,
  ResolvedEngineConfig,
} from '../types.ts'

const PROTECTED_FLAGS = ['--json', '--experimental-json', '-C', '--cd'] as const

const CURATED_CODEX_MODELS: readonly ExternalEngineModelOption[] = [
  { id: 'gpt-5.4', name: 'GPT-5.4', provider: 'openai' },
  { id: 'gpt-5.3-codex', name: 'GPT-5.3 Codex', provider: 'openai' },
  { id: 'gpt-5.2-codex', name: 'GPT-5.2 Codex', provider: 'openai' },
  { id: 'o3', name: 'o3', provider: 'openai' },
  { id: 'o4-mini', name: 'o4-mini', provider: 'openai' },
]

async function readConfiguredCodexModel(homeDir: string): Promise<string | undefined> {
  try {
    const codexHome = process.env.CODEX_HOME?.trim() || join(homeDir, '.codex')
    const raw = await readFile(join(codexHome, 'config.toml'), 'utf8')
    const match = raw.match(/^\s*model\s*=\s*["']([^"']+)["']/m)
    return match?.[1]?.trim() || undefined
  } catch {
    return undefined
  }
}

async function discoverCodexModels(homeDir: string): Promise<ExternalEngineModelOption[]> {
  const configured = await readConfiguredCodexModel(homeDir)
  const list: ExternalEngineModelOption[] = []
  const seen = new Set<string>()
  if (configured) {
    seen.add(configured)
    list.push({ id: configured, name: `${configured} (config.toml)`, provider: 'openai' })
  }
  for (const item of CURATED_CODEX_MODELS) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    list.push(item)
  }
  return list
}

function permissionArgsFor(mode: ExternalPermissionMode, extraArgs: readonly string[], isResume: boolean): string[] {
  if (hasFlag(extraArgs, ['-s', '--sandbox', '--dangerously-bypass-approvals-and-sandbox', '--approve-for-me'])) {
    return []
  }
  if (mode === 'full-access') return ['--dangerously-bypass-approvals-and-sandbox']
  if (isResume) return []
  if (mode === 'read-only') return ['-s', 'read-only']
  return ['-s', 'workspace-write']
}

function extractCodexUsage(raw: unknown): ExternalAgentUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const u = raw as Record<string, unknown>
  const num = (key: string) => typeof u[key] === 'number' && Number.isFinite(u[key]) && u[key] >= 0 ? u[key] : undefined
  const inputTokens = num('input_tokens')
  const cacheReadTokens = num('cached_input_tokens')
  const outputTokens = num('output_tokens')
  const totalTokens = num('total_tokens')
    ?? (inputTokens !== undefined || outputTokens !== undefined
      ? (inputTokens ?? 0) + (outputTokens ?? 0)
      : undefined)
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) return undefined
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  }
}

function createCodexParser(): DriverStreamParser {
  let threadId: string | undefined
  let finalText = ''
  let lastUsage: ExternalAgentUsage | undefined
  let finishedEmitted = false
  const startedTools = new Map<string, { name: string; at: number }>()

  return {
    pushLine(line: string, now = Date.now()): ExternalAgentEvent[] {
      const trimmed = line.trim()
      if (!trimmed) return []
      let data: Record<string, unknown>
      try {
        const parsed: unknown = JSON.parse(trimmed)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
        data = parsed as Record<string, unknown>
      } catch {
        return []
      }

      const events: ExternalAgentEvent[] = []
      const type = typeof data.type === 'string' ? data.type : ''

      if (type === 'thread.started') {
        threadId = typeof data.thread_id === 'string' ? data.thread_id : threadId
        events.push({
          type: 'session_started',
          externalSessionId: threadId,
          provider: 'codex',
          at: now,
        })
        return events
      }

      if (type === 'item.started' || type === 'item.updated' || type === 'item.completed') {
        const item = data.item && typeof data.item === 'object' ? data.item as Record<string, unknown> : undefined
        if (!item) return events
        const itemType = typeof item.type === 'string' ? item.type : ''
        const itemId = typeof item.id === 'string' ? item.id : `item-${now}`

        if (itemType === 'reasoning') {
          if (type === 'item.completed' && typeof item.text === 'string' && item.text.trim()) {
            events.push({ type: 'thinking', text: item.text.trim(), at: now })
          }
          return events
        }

        if (itemType === 'agent_message') {
          if (typeof item.text === 'string' && item.text.trim()) {
            finalText = item.text.trim()
            if (type === 'item.completed') {
              events.push({ type: 'text', text: finalText, isFinal: true, at: now })
            }
          }
          return events
        }

        if (itemType === 'command_execution') {
          const command = typeof item.command === 'string' ? item.command : ''
          if (type === 'item.started' || !startedTools.has(itemId)) {
            startedTools.set(itemId, { name: 'bash', at: now })
            events.push({
              type: 'tool_start',
              callId: itemId,
              toolName: 'bash',
              summary: command ? redactTextFields(command).slice(0, 120) : undefined,
              input: command ? redactStructured({ command }) : undefined,
              at: now,
            })
          }
          if (type === 'item.completed') {
            const started = startedTools.get(itemId)
            const exitCode = typeof item.exit_code === 'number' ? item.exit_code : undefined
            const failed = item.status === 'failed' || item.status === 'declined' || (exitCode !== undefined && exitCode !== 0)
            const output = typeof item.aggregated_output === 'string' ? item.aggregated_output : ''
            events.push({
              type: 'tool_end',
              callId: itemId,
              toolName: 'bash',
              status: failed ? 'error' : 'done',
              output: output
                ? redactTextFields(output).slice(0, 4000)
                : exitCode !== undefined
                  ? `Exit code ${exitCode}`
                  : undefined,
              ...(started ? { durationMs: Math.max(0, now - started.at) } : {}),
              at: now,
            })
          }
          return events
        }

        if (itemType === 'file_change') {
          const changes = Array.isArray(item.changes) ? item.changes : []
          const paths = changes
            .map(entry => entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).path === 'string'
              ? (entry as Record<string, unknown>).path as string
              : undefined)
            .filter((p): p is string => Boolean(p))
          if (type === 'item.started' || !startedTools.has(itemId)) {
            startedTools.set(itemId, { name: 'file_change', at: now })
            events.push({
              type: 'tool_start',
              callId: itemId,
              toolName: 'file_change',
              summary: paths.length ? paths.slice(0, 3).join(', ') : undefined,
              input: paths.length ? redactStructured({ files: paths }) : undefined,
              at: now,
            })
          }
          if (type === 'item.completed') {
            const started = startedTools.get(itemId)
            events.push({
              type: 'tool_end',
              callId: itemId,
              toolName: 'file_change',
              status: item.status === 'failed' ? 'error' : 'done',
              output: paths.length ? `Modified: ${paths.join(', ')}` : undefined,
              ...(started ? { durationMs: Math.max(0, now - started.at) } : {}),
              at: now,
            })
            for (const entry of changes) {
              if (!entry || typeof entry !== 'object') continue
              const record = entry as Record<string, unknown>
              if (typeof record.path !== 'string') continue
              const kind = record.kind === 'add' ? 'create' : record.kind === 'delete' ? 'delete' : 'edit'
              events.push({ type: 'file_touched', path: record.path, action: kind, at: now })
            }
          }
          return events
        }

        if (itemType === 'mcp_tool_call' || itemType === 'web_search') {
          const toolName = itemType === 'web_search'
            ? 'web_search'
            : typeof item.tool === 'string'
              ? item.tool
              : typeof item.name === 'string'
                ? item.name
                : 'mcp_tool_call'
          if (type === 'item.started' || !startedTools.has(itemId)) {
            startedTools.set(itemId, { name: toolName, at: now })
            const query = typeof item.query === 'string' ? item.query : undefined
            events.push({
              type: 'tool_start',
              callId: itemId,
              toolName,
              summary: query ? redactTextFields(query).slice(0, 120) : undefined,
              input: item.arguments && typeof item.arguments === 'object'
                ? redactStructured(item.arguments as object)
                : query
                  ? redactStructured({ query })
                  : undefined,
              at: now,
            })
          }
          if (type === 'item.completed') {
            const started = startedTools.get(itemId)
            events.push({
              type: 'tool_end',
              callId: itemId,
              toolName,
              status: item.status === 'failed' ? 'error' : 'done',
              ...(typeof item.result === 'string' ? { output: redactTextFields(item.result).slice(0, 4000) } : {}),
              ...(started ? { durationMs: Math.max(0, now - started.at) } : {}),
              at: now,
            })
          }
          return events
        }
        return events
      }

      if (type === 'turn.completed') {
        const usage = extractCodexUsage(data.usage)
        if (usage) {
          lastUsage = usage
          events.push({ type: 'usage', usage, at: now })
        }
        finishedEmitted = true
        events.push({
          type: 'finished',
          finalText: finalText || undefined,
          externalSessionId: threadId,
          usage: lastUsage,
          at: now,
        })
        return events
      }

      if (type === 'turn.failed' || type === 'error') {
        const errObj = data.error && typeof data.error === 'object' ? data.error as Record<string, unknown> : undefined
        const message = typeof data.message === 'string'
          ? data.message
          : typeof errObj?.message === 'string'
            ? errObj.message
            : typeof data.error === 'string'
              ? data.error
              : 'Codex turn failed.'
        finishedEmitted = true
        events.push({ type: 'failed', message: redactTextFields(message), at: now })
      }
      return events
    },
    flush(now = Date.now()): ExternalAgentEvent[] {
      if (finishedEmitted || !finalText.trim()) return []
      finishedEmitted = true
      return [{
        type: 'finished',
        finalText: finalText.trim(),
        externalSessionId: threadId,
        usage: lastUsage,
        at: now,
      }]
    },
  }
}

export const codexDriver: ExternalAgentDriver = {
  id: 'codex',
  displayName: 'Codex',
  vendor: 'OpenAI',
  description: 'OpenAI Codex CLI with native sandbox execution, patch editing, shell tooling, and ChatGPT/API auth.',
  defaultCommand: 'codex',
  loginHint: 'codex login',
  installHint: 'npm install -g @openai/codex',
  homepage: 'https://github.com/openai/codex',
  capabilities: {
    streaming: true,
    resume: true,
    toolEvents: true,
    usageReporting: true,
    modelOverride: true,
    effortOverride: true,
    permissionModes: ['read-only', 'workspace-write', 'full-access'],
    extraArgs: true,
  },
  recommendedArgs: [
    { arg: '--ephemeral', description: 'Do not persist Codex session files to disk' },
    { arg: '--no-subagents', description: 'Disable Codex internal subagent spawning' },
    { arg: '--search', description: 'Enable live web search tool' },
    { arg: '--approve-for-me', description: 'Route approvals through automatic review in workspace-write sandbox' },
  ],

  async detect(ctx: DriverDetectContext): Promise<ExternalEngineDetection> {
    const checkedAt = Date.now()
    const homeDir = ctx.homeDir ?? homedir()
    const resolved = resolveCliExecutable(ctx.command || this.defaultCommand, { env: ctx.env, homeDir })
    if (!resolved.found) {
      return {
        installStatus: 'missing',
        authStatus: 'unknown',
        models: [],
        checkedAt,
      }
    }
    const [versionProbe, authProbe, models] = await Promise.all([
      runProbeCommand(resolved.command, ['--version'], { env: resolved.env, timeoutMs: ctx.timeoutMs ?? 5_000 }),
      runProbeCommand(resolved.command, ['login', 'status'], { env: resolved.env, timeoutMs: ctx.timeoutMs ?? 5_000 }),
      discoverCodexModels(homeDir),
    ])
    const version = parseVersionOutput(versionProbe.stdout || versionProbe.stderr)
    const authText = `${authProbe.stdout}\n${authProbe.stderr}`.trim()
    const authStatus = authProbe.ok && /logged\s*in/i.test(authText)
      ? 'ready'
      : /not\s+logged\s*in|unauth|no\s+credentials/i.test(authText)
        ? 'unauthenticated'
        : authProbe.ok
          ? 'ready'
          : 'unauthenticated'
    return {
      installStatus: 'installed',
      resolvedPath: resolved.resolvedPath,
      version,
      authStatus,
      authDetail: redactTextFields(authText.split(/\r?\n/)[0] ?? '').slice(0, 140) || undefined,
      models,
      checkedAt,
    }
  },

  async listModels(ctx: DriverDetectContext): Promise<ExternalEngineModelOption[]> {
    return discoverCodexModels(ctx.homeDir ?? homedir())
  },

  buildInvocation(req: ExternalExecutionRequest, cfg: ResolvedEngineConfig): DriverInvocation {
    const safeExtra = sanitizeUserExtraArgs(cfg.extraArgs, PROTECTED_FLAGS)
    const isResume = Boolean(req.resumeSessionId?.trim())
    const args: string[] = isResume
      ? ['exec', 'resume', '--json', '--skip-git-repo-check']
      : ['exec', '--json', '--skip-git-repo-check', '-C', req.cwd]

    args.push(...permissionArgsFor(cfg.permissionMode, safeExtra, isResume))

    if (cfg.model?.trim() && !hasFlag(safeExtra, ['-m', '--model'])) {
      args.push('-m', cfg.model.trim())
    }
    if (cfg.effort && cfg.effort !== 'default') {
      const hasEffort = safeExtra.some(item => item.includes('model_reasoning_effort'))
      if (!hasEffort) {
        args.push('-c', `model_reasoning_effort=${cfg.effort}`)
      }
    }
    args.push(...safeExtra)
    if (isResume) {
      args.push(req.resumeSessionId!.trim())
    }
    args.push('-')
    return {
      command: cfg.command || this.defaultCommand,
      args,
      stdin: req.prompt,
      env: cfg.env,
    }
  },

  formatCommandPreview(cfg: ResolvedEngineConfig): string {
    const safeExtra = sanitizeUserExtraArgs(cfg.extraArgs, PROTECTED_FLAGS)
    const args: string[] = ['exec', ...permissionArgsFor(cfg.permissionMode, safeExtra, false)]
    if (cfg.model?.trim() && !hasFlag(safeExtra, ['-m', '--model'])) {
      args.push('-m', cfg.model.trim())
    }
    if (cfg.effort && cfg.effort !== 'default' && !safeExtra.some(item => item.includes('model_reasoning_effort'))) {
      args.push('-c', `model_reasoning_effort=${cfg.effort}`)
    }
    args.push(...safeExtra)
    return formatArgsPreview(cfg.command || this.defaultCommand, args)
  },

  createParser: createCodexParser,
}
