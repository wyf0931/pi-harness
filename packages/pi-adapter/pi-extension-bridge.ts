import { AsyncLocalStorage } from 'node:async_hooks'
import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'
import type { JitiOptions, TransformOptions, TransformResult } from 'jiti'
import {
  AgentDoc, CompactionTask, defineEntry, defineExtension, defineTool, GenerationTask, hook, ToolTask,
} from '@earendil-works/pi-durable'
import type {
  ConversationId, EntryRecord, Extension, HookApi, JsonObject, Registry, ToolExecutionApi, ToolExecutionResult,
} from '@earendil-works/pi-durable'
import type { JsonValue } from '@earendil-works/chord/json'
import type { Context } from '@earendil-works/chord/context'
import { DEFAULT_EXTENSION_DISCOVERY, DEFAULT_PROFILE_ID } from '../protocol/index.ts'
import type { AgentProfile, PiExtension, PiExtensionCompatibility, PiExtensionDiscoveryPolicy, SandboxPolicy, ThinkingLevel } from '../protocol/index.ts'
import { discoverPiExtensions } from './pi-extension-discovery.ts'
import type { DiscoveredPiExtension } from './pi-extension-discovery.ts'
import type { PreferenceStore } from './preferences.ts'
import type { SandboxManager } from './sandbox.ts'
import { isBunRuntime } from './sqlite.ts'

export const ExtensionCustomEntry = defineEntry<{ customType: string; data?: JsonValue }>('app.pi-extension-custom')

type ExtensionToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

type CapturedTool = {
  name: string
  label?: string
  description?: string
  parameters?: Record<string, unknown>
  prepareArguments?: (args: unknown) => unknown
  execute: (
    toolCallId: string,
    params: unknown,
    signal: AbortSignal | undefined,
    onUpdate: ((partial: { content?: ExtensionToolContent[]; details?: unknown }) => void) | undefined,
    ctx: Record<string, unknown>,
  ) => Promise<{ content?: ExtensionToolContent[]; details?: unknown; isError?: boolean } | undefined>
}

type CapturedHandler = (event: Record<string, unknown>, ctx: Record<string, unknown>) => unknown | Promise<unknown>

type SessionScope = {
  conversationId: ConversationId
  cwd: string
  thinkingLevel: ThinkingLevel
  systemPrompt: string
  entries: ProjectedSessionEntry[]
  pendingEntries: { customType: string; data?: JsonValue }[]
}

type CommandExecutionScope = {
  capturedMessages: string[]
}

type ProjectedSessionEntry =
  | { type: 'custom'; id: string; parentId: string | null; timestamp: string; customType: string; data?: unknown }
  | { type: 'message'; id: string; parentId: string | null; timestamp: string; message: unknown }

const sessionScope = new AsyncLocalStorage<SessionScope>()
const commandScope = new AsyncLocalStorage<CommandExecutionScope>()

export type PiExtensionSandboxContext = {
  manager: SandboxManager
  policy: SandboxPolicy
  workspaceId?: string
  profileId?: string
  otherWorkspaces?: string[]
}

export type PiExtensionBridgeOptions = {
  resolveSandbox?: (workspaceRoot: string, scope?: { conversationId?: ConversationId }) => PiExtensionSandboxContext | undefined
}

export type CapturedExtensionCommand = {
  name: string
  description: string
  argumentHint?: string
  prompt?: string
  handler?: (args: string, ctx: Record<string, unknown>) => unknown | Promise<unknown>
  runnable: boolean
}

export type RunnableExtensionCommand = {
  name: string
  description: string
  argumentHint?: string
  contributor: string
  execute: (args: string, workspacePath?: string) => Promise<{ prompt: string; handled?: boolean }>
}

const SUPPORTED_EVENTS = new Set([
  'session_start',
  'before_agent_start',
  'context',
  'context_with_system',
  'before_provider_request',
  'tool_call',
  'tool_result',
  'tool_execution_end',
  'turn_end',
  'agent_start',
  'agent_end',
  'agent_settled',
  'session_before_compact',
])

function resolveSpecifier(specifier: string) {
  return fileURLToPath(import.meta.resolve(specifier))
}

function buildModuleAliases(): Record<string, string> {
  const shimsDir = resolve(dirname(fileURLToPath(import.meta.url)), 'shims')
  const piAiShim = resolve(shimsDir, 'pi-ai.ts')
  const piCodingAgentShim = resolve(shimsDir, 'pi-coding-agent.ts')
  const piTuiShim = resolve(shimsDir, 'pi-tui.ts')
  const piAgentCoreShim = resolve(shimsDir, 'pi-agent-core.ts')
  const piAiCompat = resolveSpecifier('@earendil-works/pi-ai/compat')
  const piAiModels = resolveSpecifier('@earendil-works/pi-ai/models')
  const piAiOauth = resolveSpecifier('@earendil-works/pi-ai/oauth')
  const piAiProviders = resolveSpecifier('@earendil-works/pi-ai/providers/all')
  const piAiOverflow = resolveSpecifier('@earendil-works/pi-ai/utils/overflow')
  const piAiRetry = resolveSpecifier('@earendil-works/pi-ai/utils/retry')
  const piAiTranscript = resolveSpecifier('@earendil-works/pi-ai/utils/transcript')
  const piAiSessionResources = resolveSpecifier('@earendil-works/pi-ai/session-resources')
  const typeboxEntry = resolveSpecifier('typebox')
  const typeboxCompile = resolveSpecifier('typebox/compile')
  const typeboxValue = resolveSpecifier('typebox/value')

  return {
    '@earendil-works/pi-coding-agent': piCodingAgentShim,
    '@mariozechner/pi-coding-agent': piCodingAgentShim,
    '@earendil-works/pi-tui': piTuiShim,
    '@mariozechner/pi-tui': piTuiShim,
    '@earendil-works/pi-agent-core': piAgentCoreShim,
    '@mariozechner/pi-agent-core': piAgentCoreShim,
    '@earendil-works/pi-ai/providers/all': piAiProviders,
    '@mariozechner/pi-ai/providers/all': piAiProviders,
    '@earendil-works/pi-ai/models': piAiModels,
    '@mariozechner/pi-ai/models': piAiModels,
    '@earendil-works/pi-ai/oauth': piAiOauth,
    '@mariozechner/pi-ai/oauth': piAiOauth,
    '@earendil-works/pi-ai/utils/overflow': piAiOverflow,
    '@mariozechner/pi-ai/utils/overflow': piAiOverflow,
    '@earendil-works/pi-ai/utils/retry': piAiRetry,
    '@mariozechner/pi-ai/utils/retry': piAiRetry,
    '@earendil-works/pi-ai/utils/transcript': piAiTranscript,
    '@mariozechner/pi-ai/utils/transcript': piAiTranscript,
    '@earendil-works/pi-ai/session-resources': piAiSessionResources,
    '@mariozechner/pi-ai/session-resources': piAiSessionResources,
    '@earendil-works/pi-ai/compat': piAiCompat,
    '@mariozechner/pi-ai/compat': piAiCompat,
    '@earendil-works/pi-ai': piAiShim,
    '@mariozechner/pi-ai': piAiShim,
    'typebox/compile': typeboxCompile,
    'typebox/value': typeboxValue,
    typebox: typeboxEntry,
    '@sinclair/typebox/compile': typeboxCompile,
    '@sinclair/typebox/value': typeboxValue,
    '@sinclair/typebox': typeboxEntry,
  }
}

type BunBabelTransform = (options: TransformOptions) => TransformResult

let bunVirtualModules: Promise<Record<string, unknown>> | undefined
let bunBabelTransform: Promise<BunBabelTransform> | undefined

function loadBunVirtualModules(): Promise<Record<string, unknown>> {
  if (!bunVirtualModules) {
    bunVirtualModules = (async () => {
      const [
        piCodingAgentShim,
        piTuiShim,
        piAgentCoreShim,
        piAiShim,
        piAiProviders,
        piAiModels,
        piAiOauth,
        piAiOverflow,
        piAiRetry,
        piAiTranscript,
        piAiSessionResources,
        piAiCompat,
        typeboxEntry,
        typeboxCompile,
        typeboxValue,
      ] = await Promise.all([
        import('./shims/pi-coding-agent.ts'),
        import('./shims/pi-tui.ts'),
        import('./shims/pi-agent-core.ts'),
        import('./shims/pi-ai.ts'),
        import('@earendil-works/pi-ai/providers/all'),
        import('@earendil-works/pi-ai/models'),
        import('@earendil-works/pi-ai/oauth'),
        import('@earendil-works/pi-ai/utils/overflow'),
        import('@earendil-works/pi-ai/utils/retry'),
        import('@earendil-works/pi-ai/utils/transcript'),
        import('@earendil-works/pi-ai/session-resources'),
        import('@earendil-works/pi-ai/compat'),
        import('typebox'),
        import('typebox/compile'),
        import('typebox/value'),
      ])
      return {
        '@earendil-works/pi-coding-agent': piCodingAgentShim,
        '@mariozechner/pi-coding-agent': piCodingAgentShim,
        '@earendil-works/pi-tui': piTuiShim,
        '@mariozechner/pi-tui': piTuiShim,
        '@earendil-works/pi-agent-core': piAgentCoreShim,
        '@mariozechner/pi-agent-core': piAgentCoreShim,
        '@earendil-works/pi-ai/providers/all': piAiProviders,
        '@mariozechner/pi-ai/providers/all': piAiProviders,
        '@earendil-works/pi-ai/models': piAiModels,
        '@mariozechner/pi-ai/models': piAiModels,
        '@earendil-works/pi-ai/oauth': piAiOauth,
        '@mariozechner/pi-ai/oauth': piAiOauth,
        '@earendil-works/pi-ai/utils/overflow': piAiOverflow,
        '@mariozechner/pi-ai/utils/overflow': piAiOverflow,
        '@earendil-works/pi-ai/utils/retry': piAiRetry,
        '@mariozechner/pi-ai/utils/retry': piAiRetry,
        '@earendil-works/pi-ai/utils/transcript': piAiTranscript,
        '@mariozechner/pi-ai/utils/transcript': piAiTranscript,
        '@earendil-works/pi-ai/session-resources': piAiSessionResources,
        '@mariozechner/pi-ai/session-resources': piAiSessionResources,
        '@earendil-works/pi-ai/compat': piAiCompat,
        '@mariozechner/pi-ai/compat': piAiCompat,
        '@earendil-works/pi-ai': piAiShim,
        '@mariozechner/pi-ai': piAiShim,
        'typebox/compile': typeboxCompile,
        'typebox/value': typeboxValue,
        typebox: typeboxEntry,
        '@sinclair/typebox/compile': typeboxCompile,
        '@sinclair/typebox/value': typeboxValue,
        '@sinclair/typebox': typeboxEntry,
      }
    })()
  }
  return bunVirtualModules
}

function loadBunBabelTransform(): Promise<BunBabelTransform> {
  if (!bunBabelTransform) {
    bunBabelTransform = (async () => {
      // @ts-expect-error jiti ships the bundled Babel transform as a plain CommonJS asset without declarations.
      const babelModule = await import('../../node_modules/jiti/dist/babel.cjs', { with: { type: 'text' } }) as { default?: string }
      const babelText = typeof babelModule.default === 'string' ? babelModule.default : String(babelModule)
      const loaded: { exports: unknown } = { exports: {} }
      const factory = new Function('module', 'exports', 'require', '__filename', '__dirname', babelText)
      factory(loaded, loaded.exports, createRequire(import.meta.url), 'babel.cjs', '/')
      if (typeof loaded.exports !== 'function') {
        throw new Error('Failed to initialize the embedded Pi extension transform.')
      }
      return loaded.exports as BunBabelTransform
    })()
  }
  return bunBabelTransform
}

async function importExtensionModule(filePath: string): Promise<unknown> {
  if (isBunRuntime) {
    const [virtualModules, babel] = await Promise.all([loadBunVirtualModules(), loadBunBabelTransform()])
    const options: JitiOptions = {
      interopDefault: true,
      moduleCache: false,
      fsCache: false,
      tryNative: false,
      virtualModules,
      transform: (input: TransformOptions): TransformResult => {
        const result = babel(input)
        if (result.error) throw result.error
        return { code: String(result.code ?? '') }
      },
    }
    const jiti = createJiti(import.meta.url, options)
    return await jiti.import(filePath)
  }
  const options: JitiOptions = {
    alias: buildModuleAliases(),
    interopDefault: true,
    moduleCache: false,
  }
  const jiti = createJiti(import.meta.url, options)
  return await jiti.import(filePath)
}

function createHeadlessUi() {
  const identity = (text: string) => String(text ?? '')
  const theme = new Proxy({}, { get: () => identity })
  return {
    select: async () => undefined,
    confirm: async () => false,
    input: async () => undefined,
    notify: () => {},
    onTerminalInput: () => () => {},
    setStatus: () => {},
    setWorkingMessage: () => {},
    setWorkingVisible: () => {},
    setWorkingIndicator: () => {},
    setHiddenThinkingLabel: () => {},
    setWidget: () => {},
    setFooter: () => {},
    setHeader: () => {},
    setTitle: () => {},
    custom: async () => undefined,
    pasteToEditor: () => {},
    setEditorText: () => {},
    getEditorText: () => '',
    editor: async () => undefined,
    addAutocompleteProvider: () => {},
    setEditorComponent: () => {},
    getEditorComponent: () => undefined,
    theme,
    getAllThemes: () => [],
    getTheme: () => undefined,
    setTheme: () => ({ success: false, error: 'TUI themes are unavailable in headless mode.' }),
    getToolsExpanded: () => false,
    setToolsExpanded: () => {},
  }
}

function createEventBus() {
  const emitter = new EventEmitter()
  return {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      emitter.on(event, listener)
      return () => { emitter.off(event, listener) }
    },
    emit: (event: string, ...args: unknown[]) => { emitter.emit(event, ...args) },
  }
}

const UNSUPPORTED_PI_CLI_PACKAGES = new Set(['pi-subagents'])
const UNSUPPORTED_PI_CLI_REASON = 'Requires Pi CLI subprocess mode (--no-extensions / --mode rpc), which Omatelier sidecar Host does not support. Use built-in delegate_agent / Teams instead.'

async function detectUnsupportedReason(candidate: DiscoveredPiExtension): Promise<string | undefined> {
  const pkg = candidate.packageName ?? candidate.name.split(' ')[0]
  if (UNSUPPORTED_PI_CLI_PACKAGES.has(pkg)) return UNSUPPORTED_PI_CLI_REASON
  try {
    const content = (await readFile(candidate.filePath, 'utf8')).slice(0, 262_144)
    if (content.includes('--no-extensions') && (/--mode['"`\s,]+rpc/.test(content) || content.includes('--no-session'))) {
      return UNSUPPORTED_PI_CLI_REASON
    }
  } catch { /* let module import report unreadable files */ }
  return undefined
}

function isExtensionLoadable(state: LoadedPiExtension): boolean {
  return Boolean(state.extension && !state.error && state.compatibility !== 'tui-only' && state.compatibility !== 'unsupported')
}

function appendNoExtensionsHint(stderrText: string): string {
  if (stderrText.includes('Unknown option "--no-extensions"')) {
    return `${stderrText}\nOmatelier does not support Pi CLI subprocess flags like --no-extensions; use built-in delegate_agent / Teams instead.`
  }
  return stderrText
}

function createSubprocessRunner(bridgeOptions?: PiExtensionBridgeOptions) {
  return async function runSubprocess(
    command: string,
    args: string[],
    options?: { cwd?: string; timeout?: number; signal?: AbortSignal },
  ): Promise<{ stdout: string; stderr: string; code: number; killed: boolean }> {
    const scope = sessionScope.getStore()
    const effectiveCwd = options?.cwd ?? scope?.cwd ?? process.cwd()
    const workspaceRoot = scope?.cwd ?? effectiveCwd
    const sandboxCtx = bridgeOptions?.resolveSandbox?.(
      workspaceRoot,
      scope ? { conversationId: scope.conversationId } : undefined,
    )
    if (sandboxCtx) {
      try {
        const result = await sandboxCtx.manager.runCommand([command, ...args], {
          cwd: effectiveCwd,
          workspaceRoot,
          policy: sandboxCtx.policy,
          workspaceId: sandboxCtx.workspaceId,
          profileId: sandboxCtx.profileId,
          otherWorkspaces: sandboxCtx.otherWorkspaces,
          timeoutMs: options?.timeout ?? 30_000,
          maxBuffer: 4 * 1024 * 1024,
          signal: options?.signal,
        })
        return {
          stdout: result.stdout,
          stderr: appendNoExtensionsHint(result.stderr),
          code: result.code,
          killed: result.killed,
        }
      } catch (error) {
        return {
          stdout: '',
          stderr: error instanceof Error ? error.message : String(error),
          code: 1,
          killed: false,
        }
      }
    }
    return new Promise<{ stdout: string; stderr: string; code: number; killed: boolean }>(resolvePromise => {
      execFile(command, args, {
        cwd: effectiveCwd,
        timeout: options?.timeout ?? 30_000,
        signal: options?.signal,
        maxBuffer: 4 * 1024 * 1024,
      }, (error, stdout, stderr) => {
        const err = error as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null
        const code = !err ? 0 : typeof err.code === 'number' ? err.code : 1
        resolvePromise({
          stdout: String(stdout ?? ''),
          stderr: appendNoExtensionsHint(String(stderr ?? '')),
          code,
          killed: Boolean(err?.killed),
        })
      })
    })
  }
}

function projectSessionEntries(records: readonly EntryRecord[]): ProjectedSessionEntry[] {
  const out: ProjectedSessionEntry[] = []
  let parentId: string | null = null
  for (const record of records) {
    const rawTs = (record.model?.[0] as { timestamp?: number } | undefined)?.timestamp
    const timestamp = new Date(typeof rawTs === 'number' ? rawTs : Date.now()).toISOString()
    if (ExtensionCustomEntry.is(record) && record.data) {
      const id = String(record.id)
      out.push({ type: 'custom', id, parentId, timestamp, customType: record.data.customType, data: record.data.data })
      parentId = id
      continue
    }
    for (const [index, message] of (record.model ?? []).entries()) {
      const id = `${record.id}:${index}`
      out.push({ type: 'message', id, parentId, timestamp, message })
      parentId = id
    }
  }
  return out
}

function toJsonValue(value: unknown): JsonValue | undefined {
  if (value === undefined) return undefined
  try {
    return JSON.parse(JSON.stringify(value)) as JsonValue
  } catch {
    return undefined
  }
}

function buildExtensionContext(scope: SessionScope, extra: {
  signal?: AbortSignal
  model?: unknown
  executeTool?: (name: string, args: unknown) => Promise<unknown>
}) {
  const sessionId = String(scope.conversationId)
  const ui = createHeadlessUi()
  const sessionManager = {
    getSessionId: () => sessionId,
    getSessionFile: () => undefined,
    getCwd: () => scope.cwd,
    getBranch: () => scope.entries,
    getEntries: () => scope.entries,
    getLeafId: () => scope.entries.at(-1)?.id ?? null,
    getLeafEntry: () => scope.entries.at(-1),
    getEntry: (id: string) => scope.entries.find(item => item.id === id),
    getHeader: () => ({ type: 'session', version: 3, id: sessionId, timestamp: new Date().toISOString(), cwd: scope.cwd }),
  }
  return {
    ui,
    mode: 'print' as const,
    hasUI: false,
    cwd: scope.cwd,
    sessionManager,
    modelRegistry: { getApiKey: async () => undefined, getAvailable: () => [], getAll: () => [] },
    model: extra.model,
    scopedModels: [],
    thinkingLevel: scope.thinkingLevel,
    isIdle: () => false,
    isProjectTrusted: () => true,
    signal: extra.signal,
    abort: () => {},
    hasPendingMessages: () => false,
    shutdown: () => {},
    getContextUsage: () => undefined,
    compact: () => {},
    getSystemPrompt: () => scope.systemPrompt,
    tools: [],
    ...(extra.executeTool ? { executeTool: extra.executeTool } : {}),
  }
}

function normalizeOutput(content: ExtensionToolContent[] | undefined): ToolExecutionResult['output'] {
  if (!Array.isArray(content) || content.length === 0) return [{ type: 'text', text: '' }]
  const blocks: ToolExecutionResult['output'] = []
  for (const item of content) {
    if (item?.type === 'text' && typeof item.text === 'string') {
      blocks.push({ type: 'text', text: item.text })
    } else if (item?.type === 'image' && typeof item.data === 'string' && typeof item.mimeType === 'string') {
      blocks.push({ type: 'image', data: item.data, mimeType: item.mimeType })
    }
  }
  return blocks.length ? blocks : [{ type: 'text', text: '' }]
}

async function readHookEntries(api: HookApi, context: Context): Promise<ProjectedSessionEntry[]> {
  try {
    const page = await api.entries({ order: 'ascending' }, 200, undefined, context)
    return projectSessionEntries(page.items)
  } catch {
    return []
  }
}

async function readToolEntries(api: ToolExecutionApi, context: Context): Promise<ProjectedSessionEntry[]> {
  try {
    const page = await api.commit(tx => tx.scanEntries({ conversationId: api.conversationId, order: 'ascending' }, 200), context)
    return projectSessionEntries(page.items)
  } catch {
    return []
  }
}

async function readHookAgent(api: HookApi, context: Context) {
  const agent = await api.snapshot(AgentDoc, api.conversationId, context).catch(() => undefined)
  return {
    cwd: agent?.cwd ?? process.cwd(),
    thinkingLevel: agent?.thinkingLevel ?? 'off' as const,
    systemPrompt: agent?.instructions ?? '',
  }
}

function extractLatestUserPrompt(messages: readonly unknown[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index] as { role?: string; content?: unknown } | undefined
    if (message?.role !== 'user') continue
    if (typeof message.content === 'string') return message.content
    if (Array.isArray(message.content)) {
      const text = message.content
        .filter((part): part is { text?: unknown } => Boolean(part && typeof part === 'object'))
        .map(part => (typeof part.text === 'string' ? part.text : ''))
        .filter(Boolean)
        .join('\n')
      if (text) return text
    }
  }
  return ''
}

function normalizeInjectedUserMessage(raw: unknown): { role: 'user'; content: string; timestamp: number } | undefined {
  if (typeof raw === 'string') {
    return raw.trim() ? { role: 'user', content: raw, timestamp: Date.now() } : undefined
  }
  if (!raw || typeof raw !== 'object') return undefined
  const record = raw as { content?: unknown; text?: unknown }
  if (typeof record.content === 'string' && record.content.trim()) {
    return { role: 'user', content: record.content, timestamp: Date.now() }
  }
  if (Array.isArray(record.content)) {
    const text = record.content
      .filter((part): part is { text?: unknown } => Boolean(part && typeof part === 'object'))
      .map(part => (typeof part.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n')
    if (text.trim()) return { role: 'user', content: text, timestamp: Date.now() }
  }
  if (typeof record.text === 'string' && record.text.trim()) {
    return { role: 'user', content: record.text, timestamp: Date.now() }
  }
  return undefined
}

function expandCommandTemplate(template: string, args: string): string {
  const trimmed = template.trim()
  if (!trimmed) return ''
  if (trimmed.includes('{{args}}')) return trimmed.replaceAll('{{args}}', () => args)
  return args.trim() ? `${trimmed}\n\n${args}` : trimmed
}

function extractCommandMessageText(input: unknown): string | undefined {
  if (typeof input === 'string') return input.trim() || undefined
  if (!input || typeof input !== 'object') return undefined
  const record = input as { prompt?: unknown; text?: unknown; content?: unknown }
  if (typeof record.prompt === 'string' && record.prompt.trim()) return record.prompt
  if (typeof record.text === 'string' && record.text.trim()) return record.text
  if (typeof record.content === 'string' && record.content.trim()) return record.content
  if (Array.isArray(record.content)) {
    const text = record.content
      .filter((part): part is { text?: unknown } => Boolean(part && typeof part === 'object'))
      .map(part => (typeof part.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n')
    if (text.trim()) return text
  }
  return undefined
}

function safeNamespace(name: string, id: string) {
  const cleaned = name.toLowerCase().replace(/^@/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32)
  return cleaned || `pi_ext_${id.slice(0, 8)}`
}

export type LoadedPiExtension = {
  candidate: DiscoveredPiExtension
  durableName: string
  extension?: Extension
  compatibility: PiExtensionCompatibility
  tools: string[]
  commands: string[]
  commandDefinitions: CapturedExtensionCommand[]
  events: string[]
  skippedApis: string[]
  error?: string
}

export async function loadAndBridgePiExtension(
  candidate: DiscoveredPiExtension,
  bridgeOptions?: PiExtensionBridgeOptions,
): Promise<LoadedPiExtension> {
  const durableName = `pi-ext:${candidate.id}`
  const unsupportedReason = await detectUnsupportedReason(candidate)
  if (unsupportedReason) {
    return {
      candidate,
      durableName,
      compatibility: 'unsupported',
      tools: [],
      commands: [],
      commandDefinitions: [],
      events: [],
      skippedApis: [],
      error: unsupportedReason,
    }
  }
  const tools = new Map<string, CapturedTool>()
  const handlers = new Map<string, CapturedHandler[]>()
  const commandDefinitions = new Map<string, CapturedExtensionCommand>()
  const flags = new Map<string, boolean | string | undefined>()
  const skipped = new Set<string>()
  const eventsBus = createEventBus()
  const runSubprocess = createSubprocessRunner(bridgeOptions)
  let activeTools: string[] = []

  const recordSkip = (apiName: string) => { skipped.add(apiName) }

  const piApi = {
    on(event: string, handler: CapturedHandler) {
      if (typeof handler !== 'function') return () => {}
      const list = handlers.get(event) ?? []
      list.push(handler)
      handlers.set(event, list)
      return () => {
        const current = handlers.get(event)
        if (current) handlers.set(event, current.filter(item => item !== handler))
      }
    },
    registerTool(tool: CapturedTool) {
      if (tool && typeof tool.name === 'string' && typeof tool.execute === 'function') {
        tools.set(tool.name, tool)
        if (!activeTools.includes(tool.name)) activeTools.push(tool.name)
      }
    },
    registerCommand(name: string, options?: unknown) {
      if (typeof name !== 'string' || !name.trim()) return
      const trimmedName = name.trim()
      let description = `Extension command from ${candidate.name}`
      let argumentHint: string | undefined
      let prompt: string | undefined
      let handler: CapturedExtensionCommand['handler']

      if (typeof options === 'function') {
        handler = options as CapturedExtensionCommand['handler']
      } else if (typeof options === 'string' && options.trim()) {
        prompt = options.trim()
      } else if (options && typeof options === 'object') {
        const record = options as Record<string, unknown>
        if (typeof record.description === 'string' && record.description.trim()) {
          description = record.description.trim().slice(0, 240)
        }
        if (typeof record.argumentHint === 'string' && record.argumentHint.trim()) {
          argumentHint = record.argumentHint.trim().slice(0, 120)
        }
        if (typeof record.prompt === 'string' && record.prompt.trim()) {
          prompt = record.prompt.trim()
        } else if (typeof record.body === 'string' && record.body.trim()) {
          prompt = record.body.trim()
        }
        if (typeof record.handler === 'function') {
          handler = record.handler as CapturedExtensionCommand['handler']
        } else if (typeof record.execute === 'function') {
          handler = record.execute as CapturedExtensionCommand['handler']
        }
      }

      commandDefinitions.set(trimmedName, {
        name: trimmedName,
        description,
        ...(argumentHint ? { argumentHint } : {}),
        ...(prompt ? { prompt } : {}),
        ...(handler ? { handler } : {}),
        runnable: Boolean(handler || prompt),
      })
    },
    registerShortcut: () => recordSkip('registerShortcut'),
    registerFlag(name: string, options?: { default?: boolean | string }) {
      flags.set(name, options?.default)
    },
    getFlag(name: string) { return flags.get(name) },
    registerMessageRenderer: () => recordSkip('registerMessageRenderer'),
    registerMarkdownTransformer: () => recordSkip('registerMarkdownTransformer'),
    registerEntryRenderer: () => recordSkip('registerEntryRenderer'),
    registerToolRenderer: () => recordSkip('registerToolRenderer'),
    sendMessage: (message?: unknown) => {
      const activeCommand = commandScope.getStore()
      const text = extractCommandMessageText(message)
      if (activeCommand && text) {
        activeCommand.capturedMessages.push(text)
        return
      }
      recordSkip('sendMessage')
    },
    sendUserMessage: (message?: unknown) => {
      const activeCommand = commandScope.getStore()
      const text = extractCommandMessageText(message)
      if (activeCommand && text) {
        activeCommand.capturedMessages.push(text)
        return
      }
      recordSkip('sendUserMessage')
    },
    appendEntry(customType: string, data?: unknown) {
      const store = sessionScope.getStore()
      if (!store || typeof customType !== 'string' || !customType) return
      const json = toJsonValue(data)
      store.pendingEntries.push({ customType, data: json })
      store.entries.push({
        type: 'custom',
        id: `pending-${store.pendingEntries.length}`,
        parentId: store.entries.at(-1)?.id ?? null,
        timestamp: new Date().toISOString(),
        customType,
        data: json,
      })
    },
    appendUsage: () => {},
    setSessionName: () => {},
    getSessionName: () => undefined,
    setLabel: () => {},
    exec: runSubprocess,
    getActiveTools: () => [...activeTools],
    getAllTools: () => [...tools.values()].map(tool => ({
      name: tool.name,
      description: tool.description ?? '',
      parameters: tool.parameters ?? { type: 'object', properties: {} },
      exposure: 'default',
    })),
    getSettings: () => ({}),
    setActiveTools(names: string[]) {
      if (Array.isArray(names)) activeTools = names.filter(name => typeof name === 'string')
    },
    getCommands: () => [...commandDefinitions.values()].map(item => ({
      name: item.name,
      description: item.description,
    })),
    setModel: async () => false,
    getThinkingLevel: () => sessionScope.getStore()?.thinkingLevel ?? 'off',
    setThinkingLevel: () => {},
    registerProvider: () => recordSkip('registerProvider'),
    unregisterProvider: () => {},
    registerMcpServer: () => recordSkip('registerMcpServer'),
    unregisterMcpServer: () => {},
    getMcpServers: () => [],
    registerVirtualModel: () => recordSkip('registerVirtualModel'),
    unregisterVirtualModel: () => {},
    events: eventsBus,
  }

  try {
    const loaded = await importExtensionModule(candidate.filePath)
    const factory = typeof loaded === 'function'
      ? loaded as (api: typeof piApi) => unknown | Promise<unknown>
      : (loaded && typeof loaded === 'object' && typeof (loaded as { default?: unknown }).default === 'function'
        ? (loaded as { default: (api: typeof piApi) => unknown | Promise<unknown> }).default
        : undefined)
    if (!factory) {
      throw new Error('Extension module does not export a default factory function.')
    }
    await factory(piApi)
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    return {
      candidate,
      durableName,
      compatibility: 'error',
      tools: [...tools.keys()],
      commands: [...commandDefinitions.keys()],
      commandDefinitions: [...commandDefinitions.values()],
      events: [...handlers.keys()],
      skippedApis: [...skipped],
      error: message.slice(0, 500),
    }
  }

  const eventNames = [...handlers.keys()]
  for (const eventName of eventNames) {
    if (!SUPPORTED_EVENTS.has(eventName)) skipped.add(`on:${eventName}`)
  }
  const commandDefsList = [...commandDefinitions.values()]
  const commands = commandDefsList.map(item => item.name)
  const runnableCommandsCount = commandDefsList.filter(item => item.runnable).length
  const supportedHooksCount = eventNames.filter(name => SUPPORTED_EVENTS.has(name)).length
  const toolNames = [...tools.keys()]
  const hasRuntimeSurface = toolNames.length > 0 || supportedHooksCount > 0 || runnableCommandsCount > 0
  const compatibility: PiExtensionCompatibility = !hasRuntimeSurface
    ? 'tui-only'
    : skipped.size > 0 ? 'partial' : 'compatible'

  const startedSessions = new Set<ConversationId>()
  const startedRuns = new Set<string>()

  async function ensureSessionStarted(scope: SessionScope, ctx: Record<string, unknown>) {
    if (startedSessions.has(scope.conversationId)) return
    startedSessions.add(scope.conversationId)
    for (const handler of handlers.get('session_start') ?? []) {
      try { await handler({ type: 'session_start', reason: 'startup' }, ctx) } catch { /* isolate extension errors */ }
    }
  }

  async function flushEntries(api: { commit: ToolExecutionApi['commit']; conversationId: ConversationId }, scope: SessionScope, context: Context) {
    if (!scope.pendingEntries.length) return
    const batch = scope.pendingEntries.splice(0, scope.pendingEntries.length)
    await api.commit(async tx => {
      for (const item of batch) {
        await tx.appendEntry(ExtensionCustomEntry, api.conversationId, { data: item })
      }
    }, context)
  }

  async function readToolAgent(api: ToolExecutionApi, context: Context) {
    const agent = await api.agent(context).catch(() => undefined)
    return {
      cwd: agent?.cwd ?? process.cwd(),
      thinkingLevel: agent?.thinkingLevel ?? 'off' as const,
      systemPrompt: agent?.instructions ?? '',
    }
  }

  const bridgedTools = [...tools.values()].map(tool => defineTool({
    name: tool.name,
    description: tool.description ?? `Pi extension tool from ${candidate.name}`,
    parameters: (tool.parameters ?? { type: 'object', properties: {} }) as Record<string, unknown>,
    ...(tool.prepareArguments ? { prepareArguments: (args: unknown) => tool.prepareArguments!(args) } : {}),
    execute: async (args, api, context): Promise<ToolExecutionResult> => {
      const [entries, agent] = await Promise.all([readToolEntries(api, context), readToolAgent(api, context)])
      const scope: SessionScope = { conversationId: api.conversationId, ...agent, entries, pendingEntries: [] }
      return sessionScope.run(scope, async () => {
        const ctx = buildExtensionContext(scope, {
          signal: context.abortSignal,
          executeTool: async (name, toolArgs) => {
            const nested = await api.executeTool(name, (toolArgs ?? {}) as JsonObject, context)
            const text = typeof nested.structuredOutput === 'string'
              ? nested.structuredOutput
              : nested.structuredOutput !== undefined ? JSON.stringify(nested.structuredOutput)
              : nested.diagnostics.map(item => item.message).join('\n')
            return {
              content: [{ type: 'text', text }],
              details: nested.details ?? nested.structuredOutput,
              isError: nested.isError,
            }
          },
        })
        await ensureSessionStarted(scope, ctx)
        const result = await tool.execute(
          api.callId,
          args,
          context.abortSignal,
          partial => {
            const text = (partial?.content ?? []).flatMap(item => item.type === 'text' ? [item.text] : []).join('\n')
            if (text) api.output(text)
          },
          ctx,
        )
        await flushEntries(api, scope, context)
        const details = toJsonValue(result?.details)
        return {
          output: normalizeOutput(result?.content),
          ...(result?.isError ? { isError: true } : {}),
          ...(details !== undefined ? { details } : {}),
        }
      })
    },
  }))

  const bridgedHooks = []

  if (handlers.has('tool_call') || handlers.has('tool_result') || handlers.has('tool_execution_end')) {
    bridgedHooks.push(hook(ToolTask, {
      ...(handlers.has('tool_call') ? {
        async beforeTool(call, api, context) {
          const [entries, agent] = await Promise.all([readHookEntries(api, context), readHookAgent(api, context)])
          const scope: SessionScope = { conversationId: api.conversationId, ...agent, entries, pendingEntries: [] }
          return sessionScope.run(scope, async () => {
            const ctx = buildExtensionContext(scope, { signal: context.abortSignal })
            await ensureSessionStarted(scope, ctx)
            for (const handler of handlers.get('tool_call') ?? []) {
              const verdict = await handler({
                type: 'tool_call', toolName: call.name, toolCallId: call.id, input: call.arguments,
              }, ctx) as { block?: boolean; reason?: string } | undefined
              if (verdict?.block) return { block: verdict.reason || `Blocked by ${candidate.name}` }
            }
          })
        },
      } : {}),
      ...(handlers.has('tool_result') || handlers.has('tool_execution_end') ? {
        async afterTool(call, result, api, context) {
          const [entries, agent] = await Promise.all([readHookEntries(api, context), readHookAgent(api, context)])
          const scope: SessionScope = { conversationId: api.conversationId, ...agent, entries, pendingEntries: [] }
          return sessionScope.run(scope, async () => {
            const ctx = buildExtensionContext(scope, { signal: context.abortSignal })
            await ensureSessionStarted(scope, ctx)
            let current = result
            for (const handler of handlers.get('tool_result') ?? []) {
              const updated = await handler({
                type: 'tool_result',
                toolName: call.name,
                toolCallId: call.id,
                input: call.arguments,
                content: current.output,
                details: current.details,
                isError: Boolean(current.isError),
              }, ctx) as { content?: ExtensionToolContent[]; details?: unknown; isError?: boolean } | undefined
              if (updated && (updated.content || updated.isError !== undefined || updated.details !== undefined)) {
                const nextDetails = updated.details !== undefined ? toJsonValue(updated.details) : current.details
                current = {
                  ...current,
                  ...(updated.content ? { output: normalizeOutput(updated.content) } : {}),
                  ...(updated.isError !== undefined ? { isError: updated.isError } : {}),
                  ...(nextDetails !== undefined ? { details: nextDetails } : {}),
                }
              }
            }
            for (const handler of handlers.get('tool_execution_end') ?? []) {
              try {
                await handler({
                  type: 'tool_execution_end',
                  toolCallId: call.id,
                  toolName: call.name,
                  result: { content: current.output, details: current.details },
                  isError: Boolean(current.isError),
                }, ctx)
              } catch { /* isolate notification errors */ }
            }
            return current === result ? undefined : current
          })
        },
      } : {}),
    }))
  }

  if (handlers.has('context') || handlers.has('context_with_system') || handlers.has('before_agent_start')
    || handlers.has('agent_start') || handlers.has('before_provider_request') || handlers.has('turn_end')
    || handlers.has('agent_end') || handlers.has('agent_settled')) {
    bridgedHooks.push(hook(GenerationTask, {
      ...(handlers.has('context') || handlers.has('context_with_system') || handlers.has('before_agent_start') || handlers.has('agent_start') ? {
        async beforeRequest(request, api, context) {
          const [entries, agent] = await Promise.all([readHookEntries(api, context), readHookAgent(api, context)])
          const scope: SessionScope = { conversationId: api.conversationId, ...agent, entries, pendingEntries: [] }
          return sessionScope.run(scope, async () => {
            const ctx = buildExtensionContext(scope, { signal: context.abortSignal })
            await ensureSessionStarted(scope, ctx)
            let messages = [...request.messages]
            let modified = false
            const runKey = `${api.conversationId}:${api.taskId}`
            if (!startedRuns.has(runKey)) {
              if (startedRuns.size >= 256) {
                const oldest = startedRuns.values().next().value
                if (oldest !== undefined) startedRuns.delete(oldest)
              }
              startedRuns.add(runKey)
              const latestPrompt = extractLatestUserPrompt(messages)
              for (const handler of handlers.get('before_agent_start') ?? []) {
                try {
                  const next = await handler({
                    type: 'before_agent_start',
                    prompt: latestPrompt,
                    systemPrompt: scope.systemPrompt,
                  }, ctx) as { message?: unknown; messages?: typeof messages; systemPrompt?: unknown } | undefined
                  if (Array.isArray(next?.messages)) {
                    messages = next.messages
                    modified = true
                  }
                  if (typeof next?.systemPrompt === 'string') {
                    scope.systemPrompt = next.systemPrompt
                  }
                  const injected = normalizeInjectedUserMessage(next?.message)
                  if (injected) {
                    messages = [...messages, injected as typeof messages[number]]
                    modified = true
                  }
                } catch { /* isolate extension errors */ }
              }
              for (const handler of handlers.get('agent_start') ?? []) {
                try {
                  await handler({ type: 'agent_start' }, ctx)
                } catch { /* isolate extension errors */ }
              }
            }
            for (const handler of handlers.get('context') ?? []) {
              const next = await handler({ type: 'context', messages }, ctx) as { messages?: typeof messages } | undefined
              if (Array.isArray(next?.messages)) {
                messages = next.messages
                modified = true
              }
            }
            for (const handler of handlers.get('context_with_system') ?? []) {
              const next = await handler({ type: 'context_with_system', messages }, ctx) as { messages?: typeof messages } | undefined
              if (Array.isArray(next?.messages)) {
                messages = next.messages
                modified = true
              }
            }
            return modified ? { messages } : undefined
          })
        },
      } : {}),
      ...(handlers.has('before_provider_request') ? {
        async beforeProviderRequest(request, api, context) {
          const [entries, agent] = await Promise.all([readHookEntries(api, context), readHookAgent(api, context)])
          const scope: SessionScope = { conversationId: api.conversationId, ...agent, entries, pendingEntries: [] }
          return sessionScope.run(scope, async () => {
            const ctx = buildExtensionContext(scope, { signal: context.abortSignal, model: request.model })
            await ensureSessionStarted(scope, ctx)
            let payload = request.payload
            let changed = false
            for (const handler of handlers.get('before_provider_request') ?? []) {
              const next = await handler({ type: 'before_provider_request', payload, model: request.model }, ctx)
              if (next !== undefined) {
                payload = next
                changed = true
              }
            }
            return changed ? { payload } : undefined
          })
        },
      } : {}),
      ...(handlers.has('turn_end') ? {
        async afterResponse(message, api, context) {
          const [entries, agent] = await Promise.all([readHookEntries(api, context), readHookAgent(api, context)])
          const scope: SessionScope = { conversationId: api.conversationId, ...agent, entries, pendingEntries: [] }
          await sessionScope.run(scope, async () => {
            const ctx = buildExtensionContext(scope, { signal: context.abortSignal })
            for (const handler of handlers.get('turn_end') ?? []) {
              try { await handler({ type: 'turn_end', turnIndex: 0, message, toolResults: [] }, ctx) } catch { /* isolate */ }
            }
          })
        },
      } : {}),
      ...(handlers.has('agent_end') || handlers.has('agent_settled') || handlers.has('before_agent_start') || handlers.has('agent_start') ? {
        async afterRun(_run, api, context) {
          startedRuns.delete(`${api.conversationId}:${api.taskId}`)
          if (!handlers.has('agent_end') && !handlers.has('agent_settled')) return
          const [entries, agent] = await Promise.all([readHookEntries(api, context), readHookAgent(api, context)])
          const scope: SessionScope = { conversationId: api.conversationId, ...agent, entries, pendingEntries: [] }
          await sessionScope.run(scope, async () => {
            const ctx = buildExtensionContext(scope, { signal: context.abortSignal })
            for (const name of ['agent_end', 'agent_settled'] as const) {
              for (const handler of handlers.get(name) ?? []) {
                try { await handler({ type: name, messages: [] }, ctx) } catch { /* isolate */ }
              }
            }
          })
        },
      } : {}),
    }))
  }

  if (handlers.has('session_before_compact')) {
    bridgedHooks.push(hook(CompactionTask, {
      async beforeCompact(compaction, api, context) {
        const [entries, agent] = await Promise.all([readHookEntries(api, context), readHookAgent(api, context)])
        const scope: SessionScope = { conversationId: api.conversationId, ...agent, entries, pendingEntries: [] }
        return sessionScope.run(scope, async () => {
          const ctx = buildExtensionContext(scope, { signal: context.abortSignal })
          for (const handler of handlers.get('session_before_compact') ?? []) {
            const result = await handler({
              type: 'session_before_compact',
              preparation: { messagesToSummarize: compaction.messages, firstKeptEntryId: String(compaction.firstKept) },
              branchEntries: entries,
              customInstructions: compaction.instructions,
              signal: context.abortSignal,
            }, ctx) as { cancel?: boolean } | undefined
            if (result?.cancel) return { kind: 'decline' as const }
          }
        })
      },
    }))
  }

  const extension = defineExtension({
    name: durableName,
    ...(bridgedTools.length ? {
      namespace: {
        name: safeNamespace(candidate.name, candidate.id),
        description: candidate.description || `Tools provided by Pi extension ${candidate.name}`,
      },
      tools: bridgedTools,
    } : {}),
    ...(bridgedHooks.length ? { hooks: bridgedHooks } : {}),
  })

  return {
    candidate,
    durableName,
    extension,
    compatibility,
    tools: toolNames,
    commands,
    commandDefinitions: commandDefsList,
    events: eventNames,
    skippedApis: [...skipped],
  }
}

export async function executeExtensionCommand(
  command: CapturedExtensionCommand,
  args: string,
  cwd?: string,
): Promise<{ prompt: string; handled?: boolean }> {
  const effectiveCwd = cwd ?? process.cwd()
  const scope: SessionScope = {
    conversationId: 0 as ConversationId,
    cwd: effectiveCwd,
    thinkingLevel: 'off',
    systemPrompt: '',
    entries: [],
    pendingEntries: [],
  }
  const execScope: CommandExecutionScope = { capturedMessages: [] }
  return sessionScope.run(scope, () => commandScope.run(execScope, async () => {
    if (command.handler) {
      const ctx = buildExtensionContext(scope, {})
      const returned = await command.handler(args, ctx)
      const direct = extractCommandMessageText(returned)
      if (direct) return { prompt: direct }
      if (execScope.capturedMessages.length > 0) {
        return { prompt: execScope.capturedMessages.join('\n\n') }
      }
      if (command.prompt) {
        return { prompt: expandCommandTemplate(command.prompt, args) }
      }
      return { prompt: '', handled: true }
    }
    if (command.prompt) {
      return { prompt: expandCommandTemplate(command.prompt, args) }
    }
    throw new Error(`Extension command "/${command.name}" does not define a runnable handler or prompt template.`)
  }))
}

export function managePiExtensions(
  store: PreferenceStore,
  registry: Registry,
  workspaces: () => readonly { id: string; path: string }[],
  bridgeOptions?: PiExtensionBridgeOptions,
) {
  const loaded = new Map<string, LoadedPiExtension>()
  const policy = (): PiExtensionDiscoveryPolicy => store.read().extensionDiscovery ?? DEFAULT_EXTENSION_DISCOVERY

  async function discoverAll(workspacePath?: string) {
    if (workspacePath) return discoverPiExtensions(workspacePath, policy())
    const lists = await Promise.all([
      discoverPiExtensions(undefined, policy()),
      ...workspaces().map(item => discoverPiExtensions(item.path, policy())),
    ])
    const merged = new Map<string, DiscoveredPiExtension>()
    for (const item of lists.flat()) merged.set(item.id, item)
    return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  function formatInfo(candidate: DiscoveredPiExtension, state: LoadedPiExtension): PiExtension {
    const hidden = (store.read().hiddenExtensionIds ?? []).includes(candidate.id)
    return {
      id: candidate.id,
      name: candidate.name,
      version: candidate.version,
      description: candidate.description,
      source: candidate.source,
      packageName: candidate.packageName,
      entryPath: candidate.entryPath,
      loaded: isExtensionLoadable(state),
      compatibility: state.compatibility,
      tools: state.tools,
      commands: state.commands,
      events: state.events,
      skippedApis: state.skippedApis,
      error: state.error,
      hidden,
    }
  }

  async function ensureLoaded(candidate: DiscoveredPiExtension, force = false): Promise<LoadedPiExtension> {
    const existing = loaded.get(candidate.id)
    if (existing && !force) return existing
    if (existing?.extension) registry.uninstall(existing.extension)
    const state = await loadAndBridgePiExtension(candidate, bridgeOptions)
    loaded.set(candidate.id, state)
    if (isExtensionLoadable(state) && state.extension) {
      registry.install(state.extension)
    }
    return state
  }

  function selectForProfile(profile: AgentProfile, workspacePath?: string): Extension[] {
    const inherit = profile.id === DEFAULT_PROFILE_ID && profile.inheritExtensions !== false
    const allowed = inherit ? undefined : new Set(profile.extensionIds ?? [])
    const selected: Extension[] = []
    for (const [id, state] of loaded.entries()) {
      if (!isExtensionLoadable(state) || !state.extension) continue
      if (state.candidate.source === 'Workspace') {
        if (state.candidate.workspacePath !== workspacePath) continue
        selected.push(state.extension)
        continue
      }
      if (allowed && !allowed.has(id)) continue
      selected.push(state.extension)
    }
    return selected
  }

  return {
    async start() {
      const candidates = await discoverAll()
      for (const candidate of candidates) await ensureLoaded(candidate)
    },
    async list(workspacePath?: string): Promise<PiExtension[]> {
      const candidates = await discoverPiExtensions(workspacePath, policy())
      const results: PiExtension[] = []
      for (const candidate of candidates) {
        results.push(formatInfo(candidate, await ensureLoaded(candidate)))
      }
      return results
    },
    async listAll(): Promise<PiExtension[]> {
      const candidates = await discoverAll()
      const results: PiExtension[] = []
      for (const candidate of candidates) {
        results.push(formatInfo(candidate, await ensureLoaded(candidate)))
      }
      return results
    },
    async reload(workspacePath?: string): Promise<PiExtension[]> {
      for (const state of loaded.values()) {
        if (state.extension) registry.uninstall(state.extension)
      }
      loaded.clear()
      const all = await discoverAll()
      for (const candidate of all) await ensureLoaded(candidate, true)
      return this.list(workspacePath)
    },
    async setHidden(id: string, hidden: boolean) {
      await store.update(draft => {
        const current = new Set(draft.hiddenExtensionIds ?? [])
        if (hidden) current.add(id)
        else current.delete(id)
        draft.hiddenExtensionIds = [...current]
      })
      return { id, hidden }
    },
    async ensureForProfile(profile: AgentProfile, workspacePath?: string): Promise<Extension[]> {
      const candidates = await discoverPiExtensions(workspacePath, policy())
      for (const candidate of candidates) await ensureLoaded(candidate)
      return selectForProfile(profile, workspacePath)
    },
    forProfile(profile: AgentProfile, workspacePath?: string): Extension[] {
      return selectForProfile(profile, workspacePath)
    },
    async commands(workspacePath?: string): Promise<RunnableExtensionCommand[]> {
      const candidates = await discoverPiExtensions(workspacePath, policy())
      const results: RunnableExtensionCommand[] = []
      const seen = new Set<string>()
      for (const candidate of candidates) {
        const state = await ensureLoaded(candidate)
        if (!isExtensionLoadable(state)) continue
        for (const cmd of state.commandDefinitions) {
          if (!cmd.runnable) continue
          const normalized = cmd.name.toLowerCase()
          if (seen.has(normalized)) continue
          seen.add(normalized)
          results.push({
            name: normalized,
            description: cmd.description,
            ...(cmd.argumentHint ? { argumentHint: cmd.argumentHint } : {}),
            contributor: candidate.name,
            execute: (args, cwd) => executeExtensionCommand(cmd, args, cwd ?? workspacePath),
          })
        }
      }
      return results
    },
  }
}
