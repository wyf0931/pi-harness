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

const PROTECTED_FLAGS = ['-p', '--print', '--output-format', '--input-format'] as const

const CURATED_CLAUDE_MODELS: readonly ExternalEngineModelOption[] = [
  { id: 'sonnet', name: 'Claude Sonnet (latest alias)', provider: 'anthropic' },
  { id: 'opus', name: 'Claude Opus (latest alias)', provider: 'anthropic' },
  { id: 'haiku', name: 'Claude Haiku (latest alias)', provider: 'anthropic' },
]

function permissionArgsFor(mode: ExternalPermissionMode, extraArgs: readonly string[]): string[] {
  if (hasFlag(extraArgs, ['--permission-mode', '--dangerously-skip-permissions', '--restricted'])) return []
  if (mode === 'read-only') return ['--permission-mode', 'plan', '--permission-prompts', 'none']
  if (mode === 'full-access') return ['--dangerously-skip-permissions']
  return ['--permission-mode', 'acceptEdits', '--permission-prompts', 'none']
}

function extractUsage(raw: unknown, costUsdRaw?: unknown): ExternalAgentUsage | undefined {
  const record = raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined
  const num = (obj: Record<string, unknown> | undefined, ...keys: string[]) => {
    if (!obj) return undefined
    for (const key of keys) {
      const value = obj[key]
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
    }
    return undefined
  }
  const inputTokens = num(record, 'input_tokens', 'inputTokens')
  const outputTokens = num(record, 'output_tokens', 'outputTokens')
  const cacheReadTokens = num(record, 'cache_read_input_tokens', 'cacheReadTokens')
  const cacheWriteTokens = num(record, 'cache_creation_input_tokens', 'cacheWriteTokens')
  const totalTokens = num(record, 'total_tokens', 'totalTokens')
    ?? (inputTokens !== undefined || outputTokens !== undefined
      ? (inputTokens ?? 0) + (outputTokens ?? 0) + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0)
      : undefined)
  const costUsd = typeof costUsdRaw === 'number' && Number.isFinite(costUsdRaw) && costUsdRaw >= 0
    ? costUsdRaw
    : num(record, 'total_cost_usd', 'cost_usd')
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined && costUsd === undefined) {
    return undefined
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  }
}

function summarizeClaudeToolInput(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const record = input as Record<string, unknown>
  for (const key of ['command', 'file_path', 'path', 'pattern', 'query', 'url', 'description']) {
    const val = record[key]
    if (typeof val === 'string' && val.trim()) {
      return redactTextFields(val).replace(/\s+/g, ' ').trim().slice(0, 120)
    }
  }
  return undefined
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap(item => {
      if (!item || typeof item !== 'object') return []
      const part = item as Record<string, unknown>
      if (part.type === 'text' && typeof part.text === 'string') return [part.text]
      return []
    })
    .join('')
}

function createClaudeParser(): DriverStreamParser {
  let sessionId: string | undefined
  let finalText = ''
  let lastUsage: ExternalAgentUsage | undefined
  let finishedEmitted = false
  const startedTools = new Map<string, { name: string; path?: string; at: number }>()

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
      if (typeof data.session_id === 'string' && data.session_id && data.session_id !== sessionId) {
        sessionId = data.session_id
        if (type === 'system') {
          events.push({
            type: 'session_started',
            externalSessionId: sessionId,
            ...(typeof data.model === 'string' ? { model: data.model } : {}),
            provider: 'claude-code',
            at: now,
          })
        }
      }

      if (type === 'system') {
        if (data.subtype === 'init' && !events.length) {
          events.push({
            type: 'session_started',
            externalSessionId: sessionId,
            ...(typeof data.model === 'string' ? { model: data.model } : {}),
            provider: 'claude-code',
            at: now,
          })
        }
        return events
      }

      if (type === 'stream_event' && data.event && typeof data.event === 'object') {
        const inner = data.event as Record<string, unknown>
        const delta = inner.delta as Record<string, unknown> | undefined
        if (delta && typeof delta === 'object') {
          if (delta.type === 'text_delta' && typeof delta.text === 'string') {
            finalText += delta.text
            events.push({ type: 'text', text: delta.text, at: now })
          } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
            events.push({ type: 'thinking', text: delta.thinking, at: now })
          }
        }
        return events
      }

      if (type === 'assistant') {
        const message = (data.message && typeof data.message === 'object' ? data.message : data) as Record<string, unknown>
        const usage = extractUsage(message.usage)
        if (usage) {
          lastUsage = usage
          events.push({ type: 'usage', usage, at: now })
        }
        const content = Array.isArray(message.content) ? message.content : []
        for (const item of content) {
          if (!item || typeof item !== 'object') continue
          const block = item as Record<string, unknown>
          if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim()) {
            events.push({ type: 'thinking', text: block.thinking, at: now })
          } else if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
            finalText = block.text
            events.push({ type: 'text', text: block.text, at: now })
          } else if (block.type === 'tool_use') {
            const callId = typeof block.id === 'string' ? block.id : `tool-${now}-${startedTools.size}`
            const toolName = typeof block.name === 'string' ? block.name : 'tool'
            const inputObj = block.input && typeof block.input === 'object' ? block.input as Record<string, unknown> : undefined
            const filePath = typeof inputObj?.file_path === 'string' ? inputObj.file_path : typeof inputObj?.path === 'string' ? inputObj.path : undefined
            startedTools.set(callId, { name: toolName, path: filePath, at: now })
            events.push({
              type: 'tool_start',
              callId,
              toolName,
              summary: summarizeClaudeToolInput(inputObj),
              ...(inputObj ? { input: redactStructured(inputObj) } : {}),
              at: now,
            })
          }
        }
        return events
      }

      if (type === 'user') {
        const message = (data.message && typeof data.message === 'object' ? data.message : data) as Record<string, unknown>
        const content = Array.isArray(message.content) ? message.content : []
        for (const item of content) {
          if (!item || typeof item !== 'object') continue
          const block = item as Record<string, unknown>
          if (block.type !== 'tool_result') continue
          const callId = typeof block.tool_use_id === 'string' ? block.tool_use_id : ''
          if (!callId) continue
          const started = startedTools.get(callId)
          const output = extractTextContent(block.content)
          const failed = Boolean(block.is_error)
          events.push({
            type: 'tool_end',
            callId,
            toolName: started?.name,
            status: failed ? 'error' : 'done',
            ...(output ? { output: redactTextFields(output).slice(0, 4000) } : {}),
            ...(started ? { durationMs: Math.max(0, now - started.at) } : {}),
            at: now,
          })
          if (!failed && started?.path && /^(Write|Edit|MultiEdit|NotebookEdit)$/i.test(started.name)) {
            events.push({
              type: 'file_touched',
              path: started.path,
              action: started.name.toLowerCase() === 'write' ? 'create' : 'edit',
              at: now,
            })
          }
        }
        return events
      }

      if (type === 'result') {
        const usage = extractUsage(data.usage, data.total_cost_usd)
        if (usage) {
          lastUsage = usage
          events.push({ type: 'usage', usage, at: now })
        }
        const text = typeof data.result === 'string' ? data.result : finalText
        if (text) finalText = text
        finishedEmitted = true
        if (data.is_error) {
          events.push({
            type: 'failed',
            message: redactTextFields(text || 'Claude Code returned an error.'),
            code: typeof data.subtype === 'string' ? data.subtype : undefined,
            at: now,
          })
        } else {
          events.push({
            type: 'finished',
            finalText: finalText || undefined,
            externalSessionId: sessionId,
            usage: lastUsage,
            at: now,
          })
        }
      }
      return events
    },
    flush(now = Date.now()): ExternalAgentEvent[] {
      if (finishedEmitted || !finalText.trim()) return []
      finishedEmitted = true
      return [{
        type: 'finished',
        finalText: finalText.trim(),
        externalSessionId: sessionId,
        usage: lastUsage,
        at: now,
      }]
    },
  }
}

export const claudeCodeDriver: ExternalAgentDriver = {
  id: 'claude-code',
  displayName: 'Claude Code',
  vendor: 'Anthropic',
  description: 'Anthropic Claude Code CLI with native editing, hooks, plugins, MCPs, and subscription/API auth.',
  defaultCommand: 'claude',
  loginHint: 'claude auth login',
  installHint: 'curl -fsSL https://claude.ai/install.sh | bash',
  homepage: 'https://code.claude.com',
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
    { arg: '--bare', description: 'Minimal mode: skip hooks, LSP, plugins, and auto-memory' },
    { arg: '--safe-mode', description: 'Disable user customizations while keeping auth and built-in tools' },
    { arg: '--disable-slash-commands', description: 'Disable all skills and slash commands' },
    { arg: '--no-session-persistence', description: 'Run ephemeral session without writing to ~/.claude' },
  ],

  async detect(ctx: DriverDetectContext): Promise<ExternalEngineDetection> {
    const checkedAt = Date.now()
    const resolved = resolveCliExecutable(ctx.command || this.defaultCommand, { env: ctx.env, homeDir: ctx.homeDir })
    if (!resolved.found) {
      return {
        installStatus: 'missing',
        authStatus: 'unknown',
        models: [],
        checkedAt,
      }
    }
    const [versionProbe, authProbe] = await Promise.all([
      runProbeCommand(resolved.command, ['--version'], { env: resolved.env, timeoutMs: ctx.timeoutMs ?? 5_000 }),
      runProbeCommand(resolved.command, ['auth', 'status'], { env: resolved.env, timeoutMs: ctx.timeoutMs ?? 5_000 }),
    ])
    const version = parseVersionOutput(versionProbe.stdout || versionProbe.stderr)
    let authStatus: ExternalEngineDetection['authStatus'] = 'unknown'
    let authDetail: string | undefined
    try {
      const parsed = JSON.parse(authProbe.stdout.trim()) as {
        loggedIn?: boolean
        authMethod?: string
        apiProvider?: string
      }
      if (parsed.loggedIn === true) {
        authStatus = 'ready'
        authDetail = [parsed.authMethod, parsed.apiProvider].filter(Boolean).join(' · ') || 'Logged in'
      } else if (parsed.loggedIn === false) {
        authStatus = 'unauthenticated'
        authDetail = 'Not logged in'
      }
    } catch {
      const text = `${authProbe.stdout}\n${authProbe.stderr}`.trim()
      if (authProbe.ok && /logged\s*in|authenticated/i.test(text)) {
        authStatus = 'ready'
        authDetail = redactTextFields(text.split(/\r?\n/)[0] ?? '').slice(0, 120)
      } else if (/not\s+logged\s*in|unauth/i.test(text)) {
        authStatus = 'unauthenticated'
        authDetail = 'Not logged in'
      }
    }
    return {
      installStatus: 'installed',
      resolvedPath: resolved.resolvedPath,
      version,
      authStatus,
      authDetail,
      models: [...CURATED_CLAUDE_MODELS],
      checkedAt,
    }
  },

  async listModels(): Promise<ExternalEngineModelOption[]> {
    return [...CURATED_CLAUDE_MODELS]
  },

  buildInvocation(req: ExternalExecutionRequest, cfg: ResolvedEngineConfig): DriverInvocation {
    const safeExtra = sanitizeUserExtraArgs(cfg.extraArgs, PROTECTED_FLAGS)
    const args: string[] = [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      ...permissionArgsFor(cfg.permissionMode, safeExtra),
    ]
    if (cfg.model?.trim() && !hasFlag(safeExtra, ['--model'])) {
      args.push('--model', cfg.model.trim())
    }
    if (cfg.effort && cfg.effort !== 'default' && !hasFlag(safeExtra, ['--effort'])) {
      args.push('--effort', cfg.effort)
    }
    if (req.resumeSessionId?.trim() && !hasFlag(safeExtra, ['-r', '--resume'])) {
      args.push('--resume', req.resumeSessionId.trim())
    }
    args.push(...safeExtra)
    return {
      command: cfg.command || this.defaultCommand,
      args,
      stdin: req.prompt,
      env: cfg.env,
    }
  },

  formatCommandPreview(cfg: ResolvedEngineConfig): string {
    const safeExtra = sanitizeUserExtraArgs(cfg.extraArgs, PROTECTED_FLAGS)
    const args: string[] = [...permissionArgsFor(cfg.permissionMode, safeExtra)]
    if (cfg.model?.trim() && !hasFlag(safeExtra, ['--model'])) {
      args.push('--model', cfg.model.trim())
    }
    if (cfg.effort && cfg.effort !== 'default' && !hasFlag(safeExtra, ['--effort'])) {
      args.push('--effort', cfg.effort)
    }
    args.push(...safeExtra)
    return formatArgsPreview(cfg.command || this.defaultCommand, args)
  },

  createParser: createClaudeParser,
}
