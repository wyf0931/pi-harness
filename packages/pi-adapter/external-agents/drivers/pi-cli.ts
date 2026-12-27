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

const PROTECTED_FLAGS = ['-p', '--print', '--mode'] as const

function permissionArgsFor(mode: ExternalPermissionMode, extraArgs: readonly string[]): string[] {
  if (hasFlag(extraArgs, ['--tools', '-t', '--no-tools', '-nt'])) return []
  if (mode === 'read-only') return ['--tools', 'read,grep,find,ls']
  if (mode === 'workspace-write') return ['--tools', 'read,write,edit,bash,grep,find,ls']
  return []
}

function parsePiModels(stdout: string): ExternalEngineModelOption[] {
  const models: ExternalEngineModelOption[] = []
  const seen = new Set<string>()
  const lines = stdout.split(/\r?\n/)
  for (const raw of lines) {
    const line = raw.trim()
    if (!line || /^provider\s+model\b/i.test(line)) continue
    const cols = line.split(/\s+/)
    if (cols.length < 2) continue
    const provider = cols[0]
    const model = cols[1]
    if (!provider || !model || provider.startsWith('-')) continue
    const id = `${provider}/${model}`
    if (seen.has(id)) continue
    seen.add(id)
    models.push({ id, name: `${model} (${provider})`, provider })
    if (models.length >= 200) break
  }
  return models
}

function extractPiUsage(raw: unknown): ExternalAgentUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const u = raw as Record<string, unknown>
  const num = (...keys: string[]) => {
    for (const key of keys) {
      const value = u[key]
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
    }
    return undefined
  }
  const inputTokens = num('input', 'inputTokens', 'input_tokens')
  const outputTokens = num('output', 'outputTokens', 'output_tokens')
  const cacheReadTokens = num('cacheRead', 'cacheReadTokens', 'cache_read_tokens')
  const cacheWriteTokens = num('cacheWrite', 'cacheWriteTokens', 'cache_write_tokens')
  const totalTokens = num('totalTokens', 'total_tokens')
    ?? (inputTokens !== undefined || outputTokens !== undefined
      ? (inputTokens ?? 0) + (outputTokens ?? 0) + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0)
      : undefined)
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) return undefined
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  }
}

function summarizePiToolArgs(args: unknown): string | undefined {
  if (!args || typeof args !== 'object') return undefined
  const record = args as Record<string, unknown>
  for (const key of ['command', 'path', 'file_path', 'pattern', 'query', 'url']) {
    const val = record[key]
    if (typeof val === 'string' && val.trim()) {
      return redactTextFields(val).replace(/\s+/g, ' ').trim().slice(0, 120)
    }
  }
  return undefined
}

function extractPiResultText(result: unknown): string {
  if (typeof result === 'string') return result
  if (!result || typeof result !== 'object') return ''
  const record = result as Record<string, unknown>
  if (typeof record.output === 'string') return record.output
  if (Array.isArray(record.content)) {
    return record.content
      .flatMap(part => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text' && typeof (part as Record<string, unknown>).text === 'string'
        ? [(part as Record<string, unknown>).text as string]
        : [])
      .join('\n')
  }
  return ''
}

function createPiParser(): DriverStreamParser {
  let sessionId: string | undefined
  let streamedText = ''
  let finalText = ''
  let lastUsage: ExternalAgentUsage | undefined
  let finishedEmitted = false
  const toolMeta = new Map<string, { name: string; path?: string; at: number }>()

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

      if (type === 'session') {
        sessionId = typeof data.id === 'string' ? data.id : sessionId
        events.push({
          type: 'session_started',
          externalSessionId: sessionId,
          provider: 'pi',
          at: now,
        })
        return events
      }

      if (type === 'message_update') {
        const ame = data.assistantMessageEvent && typeof data.assistantMessageEvent === 'object'
          ? data.assistantMessageEvent as Record<string, unknown>
          : undefined
        if (ame) {
          if (ame.type === 'text_delta' && typeof ame.delta === 'string') {
            streamedText += ame.delta
            events.push({ type: 'text', text: ame.delta, at: now })
          } else if (ame.type === 'thinking_delta' && typeof ame.delta === 'string') {
            events.push({ type: 'thinking', text: ame.delta, at: now })
          }
        }
        const usage = extractPiUsage(data.usage)
        if (usage) {
          lastUsage = usage
        }
        return events
      }

      if (type === 'message_end') {
        const message = data.message && typeof data.message === 'object' ? data.message as Record<string, unknown> : undefined
        if (message?.role === 'assistant') {
          if (Array.isArray(message.content)) {
            const text = message.content
              .flatMap(part => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text' && typeof (part as Record<string, unknown>).text === 'string'
                ? [(part as Record<string, unknown>).text as string]
                : [])
              .join('')
              .trim()
            if (text) finalText = text
          }
          const usage = extractPiUsage(message.usage ?? data.usage)
          if (usage) {
            lastUsage = usage
            events.push({ type: 'usage', usage, at: now })
          }
        }
        return events
      }

      if (type === 'tool_execution_start') {
        const callId = typeof data.toolCallId === 'string' ? data.toolCallId : `tool-${now}`
        const toolName = typeof data.toolName === 'string' ? data.toolName : 'tool'
        const argsObj = data.args && typeof data.args === 'object' ? data.args as Record<string, unknown> : undefined
        const filePath = typeof argsObj?.path === 'string' ? argsObj.path : typeof argsObj?.file_path === 'string' ? argsObj.file_path : undefined
        toolMeta.set(callId, { name: toolName, path: filePath, at: now })
        events.push({
          type: 'tool_start',
          callId,
          toolName,
          summary: summarizePiToolArgs(argsObj),
          ...(argsObj ? { input: redactStructured(argsObj) } : {}),
          at: now,
        })
        return events
      }

      if (type === 'tool_execution_end') {
        const callId = typeof data.toolCallId === 'string' ? data.toolCallId : ''
        const meta = callId ? toolMeta.get(callId) : undefined
        const toolName = typeof data.toolName === 'string' ? data.toolName : meta?.name
        const isError = Boolean(data.isError)
        const output = extractPiResultText(data.result)
        const durationMs = typeof data.durationMs === 'number' && Number.isFinite(data.durationMs)
          ? data.durationMs
          : meta
            ? Math.max(0, now - meta.at)
            : undefined
        if (callId) {
          events.push({
            type: 'tool_end',
            callId,
            toolName,
            status: isError ? 'error' : 'done',
            ...(output ? { output: redactTextFields(output).slice(0, 4000) } : {}),
            ...(durationMs !== undefined ? { durationMs } : {}),
            at: now,
          })
        }
        if (!isError && meta?.path && toolName && /^(write|edit)$/i.test(toolName)) {
          events.push({
            type: 'file_touched',
            path: meta.path,
            action: toolName.toLowerCase() === 'write' ? 'create' : 'edit',
            at: now,
          })
        }
        return events
      }

      if (type === 'agent_end' || type === 'agent_settled') {
        if (!finishedEmitted) {
          finishedEmitted = true
          const text = (finalText || streamedText).trim()
          events.push({
            type: 'finished',
            finalText: text || undefined,
            externalSessionId: sessionId,
            usage: lastUsage,
            at: now,
          })
        }
        return events
      }

      if (type === 'error') {
        const msg = typeof data.message === 'string' ? data.message : 'Pi CLI error.'
        finishedEmitted = true
        events.push({ type: 'failed', message: redactTextFields(msg), at: now })
      }
      return events
    },
    flush(now = Date.now()): ExternalAgentEvent[] {
      if (finishedEmitted) return []
      const text = (finalText || streamedText).trim()
      if (!text) return []
      finishedEmitted = true
      return [{
        type: 'finished',
        finalText: text,
        externalSessionId: sessionId,
        usage: lastUsage,
        at: now,
      }]
    },
  }
}

export const piCliDriver: ExternalAgentDriver = {
  id: 'pi',
  displayName: 'Pi',
  vendor: 'Pi Coding Agent',
  description: 'Local Pi coding agent CLI with installed extensions (e.g. pi-lens LSP/formatters), skills, and multi-provider auth.',
  defaultCommand: 'pi',
  loginHint: 'pi auth login <provider>',
  installHint: 'Install Pi CLI and ensure `pi` is on your PATH (~/.local/bin/pi).',
  homepage: 'https://pi.dev',
  sandboxNote: 'Pi CLI enforces read-only/workspace-write via tool allowlists (--tools) and does not provide an OS-level sandbox.',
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
    { arg: '--no-skills', description: 'Disable Pi skills discovery and loading' },
    { arg: '--no-extensions', description: 'Disable Pi extensions discovery and built-in extensions' },
    { arg: '--no-mcp', description: 'Disable Pi built-in MCP server connections' },
    { arg: '--no-lens', description: 'Start with pi-lens LSP/diagnostics disabled for faster runs' },
    { arg: '--no-session', description: 'Run ephemeral without saving Pi session files' },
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
    const [versionProbe, modelsProbe] = await Promise.all([
      runProbeCommand(resolved.command, ['--version'], { env: resolved.env, timeoutMs: ctx.timeoutMs ?? 5_000 }),
      runProbeCommand(resolved.command, ['--list-models'], { env: resolved.env, timeoutMs: ctx.timeoutMs ?? 8_000 }),
    ])
    const version = parseVersionOutput(versionProbe.stdout || versionProbe.stderr)
    const models = modelsProbe.ok ? parsePiModels(modelsProbe.stdout) : []
    const authStatus = models.length > 0
      ? 'ready'
      : modelsProbe.ok
        ? 'unauthenticated'
        : 'unknown'
    return {
      installStatus: 'installed',
      resolvedPath: resolved.resolvedPath,
      version,
      authStatus,
      authDetail: authStatus === 'ready'
        ? `${models.length} models configured`
        : authStatus === 'unauthenticated'
          ? 'No configured models; run `pi auth login <provider>`'
          : undefined,
      models,
      checkedAt,
    }
  },

  async listModels(ctx: DriverDetectContext): Promise<ExternalEngineModelOption[]> {
    const resolved = resolveCliExecutable(ctx.command || this.defaultCommand, { env: ctx.env, homeDir: ctx.homeDir })
    if (!resolved.found) return []
    const probe = await runProbeCommand(resolved.command, ['--list-models'], {
      env: resolved.env,
      timeoutMs: ctx.timeoutMs ?? 8_000,
    })
    return probe.ok ? parsePiModels(probe.stdout) : []
  },

  buildInvocation(req: ExternalExecutionRequest, cfg: ResolvedEngineConfig): DriverInvocation {
    const safeExtra = sanitizeUserExtraArgs(cfg.extraArgs, PROTECTED_FLAGS)
    const args: string[] = [
      '-p',
      '--mode', 'json',
      ...permissionArgsFor(cfg.permissionMode, safeExtra),
    ]
    if (cfg.model?.trim() && !hasFlag(safeExtra, ['--model'])) {
      args.push('--model', cfg.model.trim())
    }
    if (cfg.effort && cfg.effort !== 'default' && !hasFlag(safeExtra, ['--thinking'])) {
      args.push('--thinking', cfg.effort)
    }
    if (req.resumeSessionId?.trim() && !hasFlag(safeExtra, ['--session', '--session-id'])) {
      args.push('--session', req.resumeSessionId.trim())
    }
    args.push(...safeExtra, '--', req.prompt)
    return {
      command: cfg.command || this.defaultCommand,
      args,
      env: cfg.env,
    }
  },

  formatCommandPreview(cfg: ResolvedEngineConfig): string {
    const safeExtra = sanitizeUserExtraArgs(cfg.extraArgs, PROTECTED_FLAGS)
    const args: string[] = [...permissionArgsFor(cfg.permissionMode, safeExtra)]
    if (cfg.model?.trim() && !hasFlag(safeExtra, ['--model'])) {
      args.push('--model', cfg.model.trim())
    }
    if (cfg.effort && cfg.effort !== 'default' && !hasFlag(safeExtra, ['--thinking'])) {
      args.push('--thinking', cfg.effort)
    }
    args.push(...safeExtra)
    return formatArgsPreview(cfg.command || this.defaultCommand, args)
  },

  createParser: createPiParser,
}
