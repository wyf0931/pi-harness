import { existsSync } from 'node:fs'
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

const PROTECTED_FLAGS = ['-p', '--print', '--prompt', '--output-format', '--input-format'] as const

const CURATED_AGY_MODELS: readonly ExternalEngineModelOption[] = [
  { id: 'gemini-4-neon-high', name: 'Gemini Neon (High)', provider: 'google' },
  { id: 'gemini-4-neon-medium', name: 'Gemini Neon (Medium)', provider: 'google' },
  { id: 'gemini-4-carbon-high', name: 'Gemini Carbon (High)', provider: 'google' },
  { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)', provider: 'google' },
  { id: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)', provider: 'anthropic' },
  { id: 'claude-sonnet-5-5-high', name: 'Claude Sonnet 5.5 (High)', provider: 'anthropic' },
]

function hasLocalAgyState(homeDir: string): boolean {
  return [
    join(homeDir, '.gemini', 'antigravity-cli'),
    join(homeDir, '.gemini', 'oauth_creds.json'),
    join(homeDir, '.config', 'antigravity'),
  ].some(path => existsSync(path))
}

function permissionArgsFor(mode: ExternalPermissionMode, extraArgs: readonly string[]): string[] {
  if (hasFlag(extraArgs, ['--mode', '--dangerously-skip-permissions', '--sandbox'])) return []
  if (mode === 'read-only') return ['--mode', 'plan']
  if (mode === 'full-access') return ['--dangerously-skip-permissions']
  return ['--mode', 'accept-edits', '--sandbox']
}

function parseAgyModels(stdout: string): ExternalEngineModelOption[] {
  const models: ExternalEngineModelOption[] = []
  const seen = new Set<string>()
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || /^fetching\b/i.test(line)) continue
    const tab = line.indexOf('\t')
    if (tab > 0) {
      const id = line.slice(0, tab).trim()
      const name = line.slice(tab + 1).trim()
      if (id && !seen.has(id)) {
        seen.add(id)
        models.push({ id, ...(name ? { name } : {}) })
      }
      continue
    }
    const parts = line.split(/\s{2,}/)
    if (parts[0] && /^[a-zA-Z0-9._:/-]+$/.test(parts[0]) && !seen.has(parts[0])) {
      seen.add(parts[0])
      models.push({ id: parts[0], ...(parts[1]?.trim() ? { name: parts[1].trim() } : {}) })
    }
  }
  return models
}

function extractUsage(raw: unknown): ExternalAgentUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  const num = (...keys: string[]) => {
    for (const key of keys) {
      const value = record[key]
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
    }
    return undefined
  }
  const inputTokens = num('input_tokens', 'inputTokens', 'prompt_tokens')
  const outputTokens = num('output_tokens', 'outputTokens', 'completion_tokens')
  const cacheReadTokens = num('cache_read_input_tokens', 'cached_input_tokens', 'cacheReadTokens', 'cache_read_tokens')
  const cacheWriteTokens = num('cache_creation_input_tokens', 'cacheWriteTokens', 'cache_write_tokens')
  const totalTokens = num('total_tokens', 'totalTokens')
    ?? (inputTokens !== undefined || outputTokens !== undefined
      ? (inputTokens ?? 0) + (outputTokens ?? 0) + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0)
      : undefined)
  const costUsd = num('total_cost_usd', 'cost_usd', 'costUsd')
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

function summarizeToolInput(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const record = input as Record<string, unknown>
  for (const key of ['command', 'CommandLine', 'path', 'Path', 'file_path', 'pattern', 'query', 'url']) {
    const val = record[key]
    if (typeof val === 'string' && val.trim()) {
      return redactTextFields(val).replace(/\s+/g, ' ').trim().slice(0, 120)
    }
  }
  return undefined
}

function extractTextFromContent(content: unknown): string {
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

function createAgyParser(): DriverStreamParser {
  let finalText = ''
  let lastSessionId: string | undefined
  let lastUsage: ExternalAgentUsage | undefined
  let finishedEmitted = false
  const toolStartTimes = new Map<string, { name: string; at: number }>()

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
        // Non-JSON diagnostic line; ignore unless nothing else arrives.
        return []
      }

      const events: ExternalAgentEvent[] = []
      const agyEvent = typeof data.event === 'string' ? data.event : ''

      // Native Antigravity CLI (`agy --output-format stream-json`) event envelope:
      // { event: "init" | "step_update" | "result" | "error", ... }
      if (agyEvent) {
        const initObj = data.init && typeof data.init === 'object' ? data.init as Record<string, unknown> : undefined
        const stepObj = data.step_update && typeof data.step_update === 'object' ? data.step_update as Record<string, unknown> : undefined
        const resultObj = data.result && typeof data.result === 'object' ? data.result as Record<string, unknown> : undefined
        const convId = typeof data.conversation_id === 'string'
          ? data.conversation_id
          : typeof stepObj?.conversation_id === 'string'
            ? stepObj.conversation_id
            : typeof resultObj?.conversation_id === 'string'
              ? resultObj.conversation_id
              : undefined
        if (convId && convId !== lastSessionId) {
          lastSessionId = convId
          events.push({
            type: 'session_started',
            externalSessionId: convId,
            ...(typeof initObj?.model === 'string' ? { model: initObj.model } : {}),
            provider: 'antigravity',
            at: now,
          })
        }

        if (agyEvent === 'init') {
          if (!events.length) {
            events.push({
              type: 'session_started',
              externalSessionId: lastSessionId,
              ...(typeof initObj?.model === 'string' ? { model: initObj.model } : {}),
              provider: 'antigravity',
              at: now,
            })
          }
          return events
        }

        if (agyEvent === 'step_update' && stepObj) {
          const stepType = typeof stepObj.step_type === 'string' ? stepObj.step_type : ''
          const state = typeof stepObj.state === 'string' ? stepObj.state.toUpperCase() : ''
          const stepIndex = typeof stepObj.step_index === 'number' ? stepObj.step_index : toolStartTimes.size
          const stepUsage = extractUsage(stepObj.usage)
          if (stepUsage) {
            lastUsage = stepUsage
            events.push({ type: 'usage', usage: stepUsage, at: now })
          }
          if (typeof stepObj.thinking_delta === 'string' && stepObj.thinking_delta) {
            events.push({ type: 'thinking', text: stepObj.thinking_delta, at: now })
          }
          if (stepType === 'agent_response') {
            if (typeof stepObj.text_delta === 'string' && stepObj.text_delta) {
              finalText += stepObj.text_delta
              events.push({ type: 'text', text: stepObj.text_delta, at: now })
            }
            return events
          }
          if (stepType && stepType !== 'user_input') {
            const callId = `agy-step-${stepIndex}`
            const toolName = typeof stepObj.tool_name === 'string' ? stepObj.tool_name : stepType
            if (!toolStartTimes.has(callId)) {
              toolStartTimes.set(callId, { name: toolName, at: now })
              const summary = typeof stepObj.summary === 'string'
                ? redactTextFields(stepObj.summary).slice(0, 120)
                : summarizeToolInput(stepObj.input ?? stepObj.args)
              events.push({
                type: 'tool_start',
                callId,
                toolName,
                ...(summary ? { summary } : {}),
                ...(stepObj.input && typeof stepObj.input === 'object' ? { input: redactStructured(stepObj.input as object) } : {}),
                at: now,
              })
            }
            if (state === 'DONE' || state === 'ERROR' || state === 'FAILED' || state === 'CANCELED') {
              const started = toolStartTimes.get(callId)
              const durationMs = typeof stepObj.duration_seconds === 'number' && Number.isFinite(stepObj.duration_seconds)
                ? Math.round(stepObj.duration_seconds * 1000)
                : started
                  ? Math.max(0, now - started.at)
                  : undefined
              const output = typeof stepObj.output === 'string'
                ? stepObj.output
                : typeof stepObj.error === 'string'
                  ? stepObj.error
                  : undefined
              events.push({
                type: 'tool_end',
                callId,
                toolName,
                status: state === 'DONE' ? 'done' : 'error',
                ...(output ? { output: redactTextFields(output).slice(0, 4000) } : {}),
                ...(durationMs !== undefined ? { durationMs } : {}),
                at: now,
              })
            }
          }
          return events
        }

        if (agyEvent === 'result' && resultObj) {
          const usage = extractUsage(resultObj.usage)
          if (usage) {
            lastUsage = usage
            events.push({ type: 'usage', usage, at: now })
          }
          const responseText = typeof resultObj.response === 'string' ? resultObj.response.trim() : finalText.trim()
          if (responseText) finalText = responseText
          const status = typeof resultObj.status === 'string' ? resultObj.status.toUpperCase() : 'SUCCESS'
          finishedEmitted = true
          if (status !== 'SUCCESS' && status !== 'DONE' && status !== 'OK') {
            const errMsg = typeof resultObj.error === 'string' ? resultObj.error : responseText || `Antigravity ended with status ${status}.`
            events.push({ type: 'failed', message: redactTextFields(errMsg), code: status, at: now })
          } else {
            events.push({
              type: 'finished',
              finalText: finalText || undefined,
              externalSessionId: lastSessionId,
              usage: lastUsage,
              at: now,
            })
          }
          return events
        }

        if (agyEvent === 'error') {
          const errMsg = typeof data.message === 'string'
            ? data.message
            : typeof data.error === 'string'
              ? data.error
              : 'Antigravity stream error.'
          finishedEmitted = true
          events.push({ type: 'failed', message: redactTextFields(errMsg), at: now })
          return events
        }
      }

      const type = typeof data.type === 'string' ? data.type : ''
      const sessionId = typeof data.session_id === 'string'
        ? data.session_id
        : typeof data.conversation_id === 'string'
          ? data.conversation_id
          : undefined
      if (sessionId && sessionId !== lastSessionId) {
        lastSessionId = sessionId
        events.push({
          type: 'session_started',
          externalSessionId: sessionId,
          ...(typeof data.model === 'string' ? { model: data.model } : {}),
          provider: 'antigravity',
          at: now,
        })
      }

      if (type === 'system' && data.subtype === 'init') {
        if (!sessionId) {
          events.push({
            type: 'session_started',
            ...(typeof data.model === 'string' ? { model: data.model } : {}),
            provider: 'antigravity',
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
        const usage = extractUsage(message.usage ?? data.usage)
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
            const callId = typeof block.id === 'string' ? block.id : `tool-${now}-${toolStartTimes.size}`
            const toolName = typeof block.name === 'string' ? block.name : 'tool'
            const inputObj = block.input && typeof block.input === 'object' ? block.input as Record<string, unknown> : undefined
            toolStartTimes.set(callId, { name: toolName, at: now })
            events.push({
              type: 'tool_start',
              callId,
              toolName,
              summary: summarizeToolInput(inputObj),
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
          const started = toolStartTimes.get(callId)
          const outputText = extractTextFromContent(block.content)
          events.push({
            type: 'tool_end',
            callId,
            toolName: started?.name,
            status: block.is_error ? 'error' : 'done',
            ...(outputText ? { output: redactTextFields(outputText).slice(0, 4000) } : {}),
            ...(started ? { durationMs: Math.max(0, now - started.at) } : {}),
            at: now,
          })
        }
        return events
      }

      if (type === 'tool_use') {
        const callId = typeof data.id === 'string' ? data.id : `tool-${now}`
        const toolName = typeof data.name === 'string' ? data.name : 'tool'
        const inputObj = data.input && typeof data.input === 'object' ? data.input as Record<string, unknown> : undefined
        toolStartTimes.set(callId, { name: toolName, at: now })
        events.push({
          type: 'tool_start',
          callId,
          toolName,
          summary: summarizeToolInput(inputObj),
          ...(inputObj ? { input: redactStructured(inputObj) } : {}),
          at: now,
        })
        return events
      }

      if (type === 'tool_result') {
        const callId = typeof data.tool_use_id === 'string' ? data.tool_use_id : typeof data.id === 'string' ? data.id : ''
        if (callId) {
          const started = toolStartTimes.get(callId)
          const outputText = extractTextFromContent(data.content ?? data.output)
          events.push({
            type: 'tool_end',
            callId,
            toolName: started?.name ?? (typeof data.name === 'string' ? data.name : undefined),
            status: data.is_error ? 'error' : 'done',
            ...(outputText ? { output: redactTextFields(outputText).slice(0, 4000) } : {}),
            ...(started ? { durationMs: Math.max(0, now - started.at) } : {}),
            at: now,
          })
        }
        return events
      }

      if (type === 'result') {
        const usage = extractUsage(data.usage ?? data)
        if (usage) {
          lastUsage = usage
          events.push({ type: 'usage', usage, at: now })
        }
        const text = typeof data.result === 'string'
          ? data.result
          : typeof data.text === 'string'
            ? data.text
            : finalText
        if (text) finalText = text
        if (data.is_error) {
          finishedEmitted = true
          events.push({
            type: 'failed',
            message: redactTextFields(text || 'Antigravity returned an error.'),
            code: typeof data.subtype === 'string' ? data.subtype : undefined,
            at: now,
          })
        } else {
          finishedEmitted = true
          events.push({
            type: 'finished',
            finalText: finalText || undefined,
            externalSessionId: lastSessionId,
            usage: lastUsage,
            at: now,
          })
        }
        return events
      }

      if (type === 'error') {
        const msg = typeof data.message === 'string'
          ? data.message
          : typeof data.error === 'string'
            ? data.error
            : 'Antigravity stream error.'
        events.push({ type: 'failed', message: redactTextFields(msg), at: now })
      }
      return events
    },
    flush(now = Date.now()): ExternalAgentEvent[] {
      if (finishedEmitted || !finalText.trim()) return []
      finishedEmitted = true
      return [{
        type: 'finished',
        finalText: finalText.trim(),
        externalSessionId: lastSessionId,
        usage: lastUsage,
        at: now,
      }]
    },
  }
}

export const antigravityDriver: ExternalAgentDriver = {
  id: 'antigravity',
  displayName: 'Antigravity',
  vendor: 'Google',
  description: 'Google Antigravity CLI with Gemini & Claude hybrid orchestration, native tools, MCPs, and skills.',
  defaultCommand: 'agy',
  loginHint: 'agy login',
  installHint: 'Install Antigravity CLI and ensure `agy` is on your PATH (~/.local/bin/agy).',
  homepage: 'https://antigravity.google',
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
    { arg: '--disable-slash-commands', description: 'Disable slash command and skill expansion in print mode' },
    { arg: '--no-server', description: 'Run with an isolated embedded server instead of attaching to a shared daemon' },
    { arg: '--sandbox', description: 'Enable Antigravity terminal sandbox restrictions' },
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
    const versionProbe = await runProbeCommand(resolved.command, ['--version'], {
      env: resolved.env,
      timeoutMs: ctx.timeoutMs ?? 5_000,
    })
    const version = parseVersionOutput(versionProbe.stdout || versionProbe.stderr)
    if (!ctx.includeModels) {
      const localReady = hasLocalAgyState(homeDir)
      return {
        installStatus: 'installed',
        resolvedPath: resolved.resolvedPath,
        version,
        authStatus: localReady ? 'ready' : 'unknown',
        authDetail: localReady
          ? 'Local profile detected (refresh models to verify live quota)'
          : 'Run `agy login` or click Test connection to verify auth',
        models: [...CURATED_AGY_MODELS],
        checkedAt,
      }
    }
    const modelsProbe = await runProbeCommand(resolved.command, ['models'], {
      env: resolved.env,
      timeoutMs: ctx.timeoutMs ?? 12_000,
    })
    const models = modelsProbe.ok ? parseAgyModels(modelsProbe.stdout) : []
    const combinedErr = `${modelsProbe.stdout}\n${modelsProbe.stderr}`.trim()
    const authStatus = modelsProbe.ok && models.length > 0
      ? 'ready'
      : /login|sign\s*in|unauth|credential|token/i.test(combinedErr)
        ? 'unauthenticated'
        : modelsProbe.ok
          ? 'ready'
          : 'unknown'
    return {
      installStatus: 'installed',
      resolvedPath: resolved.resolvedPath,
      version,
      authStatus,
      authDetail: authStatus === 'ready'
        ? `Authenticated · ${models.length} models`
        : authStatus === 'unauthenticated'
          ? 'Sign in with `agy login`'
          : redactTextFields(combinedErr).slice(0, 140) || undefined,
      models: models.length ? models : [...CURATED_AGY_MODELS],
      checkedAt,
    }
  },

  async listModels(ctx: DriverDetectContext): Promise<ExternalEngineModelOption[]> {
    const resolved = resolveCliExecutable(ctx.command || this.defaultCommand, { env: ctx.env, homeDir: ctx.homeDir })
    if (!resolved.found) return []
    const probe = await runProbeCommand(resolved.command, ['models'], {
      env: resolved.env,
      timeoutMs: ctx.timeoutMs ?? 12_000,
    })
    const parsed = probe.ok ? parseAgyModels(probe.stdout) : []
    return parsed.length ? parsed : [...CURATED_AGY_MODELS]
  },

  buildInvocation(req: ExternalExecutionRequest, cfg: ResolvedEngineConfig): DriverInvocation {
    const safeExtra = sanitizeUserExtraArgs(cfg.extraArgs, PROTECTED_FLAGS)
    const args: string[] = [
      '--output-format', 'stream-json',
      ...permissionArgsFor(cfg.permissionMode, safeExtra),
    ]
    if (cfg.model?.trim() && !hasFlag(safeExtra, ['--model'])) {
      args.push('--model', cfg.model.trim())
    }
    if (cfg.effort && cfg.effort !== 'default' && !hasFlag(safeExtra, ['--effort'])) {
      args.push('--effort', cfg.effort)
    }
    if (req.resumeSessionId?.trim() && !hasFlag(safeExtra, ['--conversation', '--resume', '-r'])) {
      args.push('--conversation', req.resumeSessionId.trim())
    }
    args.push(...safeExtra)
    args.push('--print', req.prompt)
    return {
      command: cfg.command || this.defaultCommand,
      args,
      env: cfg.env,
    }
  },

  formatCommandPreview(cfg: ResolvedEngineConfig): string {
    const safeExtra = sanitizeUserExtraArgs(cfg.extraArgs, PROTECTED_FLAGS)
    const args: string[] = [
      ...permissionArgsFor(cfg.permissionMode, safeExtra),
    ]
    if (cfg.model?.trim() && !hasFlag(safeExtra, ['--model'])) {
      args.push('--model', cfg.model.trim())
    }
    if (cfg.effort && cfg.effort !== 'default' && !hasFlag(safeExtra, ['--effort'])) {
      args.push('--effort', cfg.effort)
    }
    args.push(...safeExtra)
    return formatArgsPreview(cfg.command || this.defaultCommand, args)
  },

  createParser: createAgyParser,
}
