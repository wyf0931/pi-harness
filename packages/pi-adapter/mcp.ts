import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { Registry, ToolRegistration } from '@earendil-works/pi-durable'
import {
  createMcpToolName, limitMcpContent, McpAuthRequiredError, McpClient, McpConnectionClosedError,
  McpHttpError, McpInitializeRejectedError, mcpNamespace, McpTimeoutError, normalizeMcpInputSchema,
  StdioTransport, StreamableHttpTransport, toLlmContent, validateMcpServerConfig,
} from '@earendil-works/pi-mcp'
import type { McpConfig, McpServer, McpServerDetails, McpUpdateInput } from '../protocol/index.ts'
import { resolveCliExecutable } from './cli-path.ts'
import type { PreferenceStore } from './preferences.ts'

export type McpServerRuntimeStatus = {
  name: string
  status: 'connected' | 'failed' | 'unconfigured' | 'invalid' | 'idle'
  transport: 'stdio' | 'http' | 'unknown'
  source: 'harness' | 'pi' | 'unconfigured'
  toolCount: number
  tools: string[]
  lastError: string | null
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_STDIO_CONNECT_TIMEOUT_MS = 60_000
const DEFAULT_HTTP_CONNECT_TIMEOUT_MS = 30_000
const MIN_TIMEOUT_MS = 100
const MAX_TIMEOUT_MS = 600_000
const MAX_DIAGNOSTIC_LENGTH = 220

export function resolveMcpTimeouts(kind: 'stdio' | 'http', configured?: number) {
  if (configured !== undefined && Number.isFinite(configured) && configured > 0) {
    // pi-mcp's mcp.json schema defines timeout in seconds, while callers may pass ms (> 600).
    const rawMs = configured <= 600 ? configured * 1_000 : configured
    const clamped = Math.max(MIN_TIMEOUT_MS, Math.min(Math.round(rawMs), MAX_TIMEOUT_MS))
    return { requestTimeoutMs: clamped, connectTimeoutMs: clamped }
  }
  return {
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    connectTimeoutMs: kind === 'stdio' ? DEFAULT_STDIO_CONNECT_TIMEOUT_MS : DEFAULT_HTTP_CONNECT_TIMEOUT_MS,
  }
}

function formatDuration(ms: number) {
  return ms >= 1_000 && ms % 1_000 === 0 ? `${ms / 1_000}s` : `${ms}ms`
}

function sanitizeDiagnostic(text: string, secrets: string[]) {
  let clean = text.replace(/\s+/g, ' ').trim()
  for (const secret of secrets) {
    if (secret.length >= 4) clean = clean.split(secret).join('[REDACTED]')
  }
  clean = clean
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)[^@\s/]+@/gi, '$1[REDACTED]@')
    .replace(/\b(token|secret|password|passwd|api_?key|authorization)=([^\s&;]+)/gi, '$1=[REDACTED]')
  if (clean.length > MAX_DIAGNOSTIC_LENGTH) clean = `${clean.slice(0, MAX_DIAGNOSTIC_LENGTH - 1)}…`
  return clean
}

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const direct = (error as { code?: unknown }).code
  if (typeof direct === 'string') return direct
  const cause = (error as { cause?: unknown }).cause
  return cause && typeof cause === 'object' && typeof (cause as { code?: unknown }).code === 'string'
    ? (cause as { code: string }).code
    : undefined
}

function formatMcpConnectionError(error: unknown, context: {
  kind: 'stdio' | 'http'
  command?: string
  stderr?: string
  secrets: string[]
}) {
  const stderr = context.stderr ? sanitizeDiagnostic(context.stderr, context.secrets) : ''
  const stderrSuffix = stderr ? ` (${stderr})` : ''
  if (error instanceof McpTimeoutError) {
    return `Connection timed out after ${formatDuration(error.timeoutMs)}${stderrSuffix}`
  }
  const code = errorCode(error)
  if (code === 'ENOENT' && context.command) return `Command not found: ${context.command}`
  if (code === 'EACCES' && context.command) return `Permission denied executing command: ${context.command}`
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'EHOSTUNREACH') {
    return `Network error connecting to MCP server (${code}).`
  }
  if (error instanceof McpAuthRequiredError) return 'Authentication required by the MCP server.'
  if (error instanceof McpHttpError) {
    const detail = sanitizeDiagnostic(error.message, context.secrets)
    return detail ? `MCP server returned HTTP ${error.status}: ${detail}` : `MCP server returned HTTP ${error.status}.`
  }
  if (error instanceof McpInitializeRejectedError) {
    const detail = sanitizeDiagnostic(error.message, context.secrets)
    return `${detail || 'MCP server rejected initialization.'}${stderrSuffix}`
  }
  if (error instanceof McpConnectionClosedError) {
    return `Server process closed before completing initialization${stderrSuffix || '.'}`
  }
  const message = error instanceof Error ? sanitizeDiagnostic(error.message, context.secrets) : ''
  if (message.startsWith('Missing environment variable ') || message === 'Invalid MCP server URL.') return message
  if (message) return `${message}${stderrSuffix}`
  return `Connection failed${stderrSuffix || '.'}`
}

export function manageMcp(store: PreferenceStore, registry: Registry) {
  const instances = new Map<string, { client: McpClient; tools: ToolRegistration[]; fingerprint: string }>()
  const fingerprint = (config: unknown) => createHash('sha256').update(JSON.stringify(config)).digest('hex')
  const connecting = new Map<string, Promise<boolean>>()
  let closing = false
  const failures = new Map<string, string>()
  const servers = new Map<string, string>()
  function publishTools(name: string, tools: ToolRegistration[]) {
    registry.install(defineExtension({ name, tools }))
    registry.install(defineExtension({
      name: name + '-deferred',
      tools: tools.map(tool => ({ ...tool, deferred: true })),
    }))
  }
  function serverExtension(name: string, deferred: boolean) {
    let registered = servers.get(name)
    if (!registered) {
      const hash = createHash('sha256').update(name).digest('hex').slice(0, 24)
      registered = `external-mcp-${hash}`
      servers.set(name, registered)
      publishTools(registered, [])
    }
    return defineExtension({ name: deferred ? registered + '-deferred' : registered, tools: [] })
  }
  publishTools('external-mcp', [])
  function publish(name: string) {
    publishTools(serverExtension(name, false).name, instances.get(name)?.tools ?? [])
  }

  async function configs() {
    const path = process.env.PI_MCP_CONFIG ?? join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent'), 'mcp.json')
    const entries = new Map<string, { source: McpServer['source']; config: unknown }>()
    failures.delete('@import')
    try {
      const file = JSON.parse(await readFile(path, 'utf8')) as { mcpServers?: Record<string, unknown> }
      for (const [name, config] of Object.entries(file.mcpServers ?? {})) entries.set(name, { source: 'pi', config })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        // A malformed external file must not block app-owned server management.
        failures.set('@import', 'Unable to read the Pi MCP configuration.')
      }
    }
    for (const [name, config] of Object.entries(store.read().mcp)) entries.set(name, { source: 'harness', config })
    return entries
  }

  function expand(value: string) {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, key: string) => {
      const found = process.env[key]
      if (found === undefined) throw new Error(`Missing environment variable ${key} in MCP configuration.`)
      return found
    })
  }
  function expandValues(record: Record<string, string> = {}) {
    return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, expand(value)]))
  }
  function connect(name: string, raw: unknown) {
    if (closing) return Promise.resolve(false)
    if (instances.has(name)) return Promise.resolve(true)
    const pending = connecting.get(name)
    if (pending) return pending
    const operation = (async () => {
      const checked = validateMcpServerConfig(name, raw)
      if (checked.kind === 'invalid') {
        failures.set(name, 'Invalid server configuration')
        return false
      }
      const timeouts = resolveMcpTimeouts(checked.kind, checked.config.timeout)
      const client = new McpClient({
        name: 'Pi Harness', version: '0.1.0',
        ...timeouts,
      })
      const secrets = checked.kind === 'http'
        ? Object.values(checked.config.headers ?? {})
        : Object.values(checked.config.env ?? {})
      let stdioTransport: StdioTransport | undefined
      let expandedCommand = checked.kind === 'stdio' ? checked.config.command : undefined
      try {
        if (checked.kind === 'http') {
          const url = new URL(expand(checked.config.url))
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid MCP server URL.')
          await client.connect(new StreamableHttpTransport({ url: url.href, headers: expandValues(checked.config.headers) }))
        } else {
          const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'USERPROFILE', 'SystemRoot']
            .flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []))
          expandedCommand = expand(checked.config.command)
          const expandedEnv = expandValues(checked.config.env)
          secrets.push(...Object.values(expandedEnv))
          const mergedEnv = { ...env, ...expandedEnv }
          const resolvedCli = resolveCliExecutable(expandedCommand, { env: mergedEnv })
          stdioTransport = new StdioTransport({
            command: resolvedCli.resolvedPath ?? expandedCommand, args: checked.config.args?.map(expand),
            cwd: checked.config.cwd, inheritEnv: false, env: { ...mergedEnv, ...(resolvedCli.env.PATH ? { PATH: resolvedCli.env.PATH } : {}) },
          })
          await client.connect(stdioTransport)
        }
        const listed = await client.listTools()
        const used = new Set([...instances.values()].flatMap(instance => instance.tools.map(tool => tool.name)))
        const tools = listed.map(tool => {
          const toolName = createMcpToolName(name, tool.name, value => used.has(value))
          used.add(toolName)
          return defineTool({
            name: toolName, description: tool.description || tool.title || `MCP tool ${tool.name}`,
            parameters: normalizeMcpInputSchema(tool.inputSchema), replay: 'unsafe',
            execute: async (args, _api, context) => {
              try {
                const result = await client.callTool(tool.name, args as Record<string, unknown>, { signal: context.abortSignal })
                const limited = await limitMcpContent(toLlmContent(result))
                return { output: limited.content, isError: result.isError === true }
              } catch (callError) {
                const detail = callError instanceof Error ? sanitizeDiagnostic(callError.message, secrets) : ''
                return {
                  output: [{
                    type: 'text',
                    text: detail
                      ? `MCP server "${name}" could not complete tool "${tool.name}": ${detail}`
                      : `MCP server "${name}" could not complete tool "${tool.name}".`,
                  }],
                  isError: true,
                }
              }
            },
          })
        })
        instances.set(name, { client, tools, fingerprint: fingerprint(raw) })
        failures.delete(name)
        client.onClose(() => {
          if (instances.get(name)?.client !== client) return
          instances.delete(name)
          failures.set(name, 'Connection closed')
          publish(name)
        })
        publish(name)
        return true
      } catch (error) {
        failures.set(name, formatMcpConnectionError(error, {
          kind: checked.kind,
          command: expandedCommand,
          stderr: stdioTransport?.stderr,
          secrets,
        }))
        await client.close().catch(() => {})
        return false
      }
    })().finally(() => connecting.delete(name))
    connecting.set(name, operation)
    return operation
  }

  async function disconnect(name: string) {
    await connecting.get(name)
    const instance = instances.get(name)
    instances.delete(name)
    failures.delete(name)
    publish(name)
    await instance?.client.close().catch(() => {})
  }

  async function ensureForServers(names: readonly string[]): Promise<Record<string, boolean>> {
    const unique = [...new Set(names.filter(Boolean))]
    if (!unique.length) return {}
    const entries = await configs()
    const results = await Promise.all(unique.map(async name => {
      const item = entries.get(name)
      const instance = instances.get(name)
      if (instance && (!item || instance.fingerprint !== fingerprint(item.config))) await disconnect(name)
      if (!item) return [name, false] as const
      return [name, await connect(name, item.config)] as const
    }))
    return Object.fromEntries(results)
  }

  async function list(): Promise<{ servers: McpServer[]; issue?: string }> {
    const entries = await configs()
    const catalog = [...entries].map(([name, item]): McpServer => {
      const config = validateMcpServerConfig(name, item.config)
      const instance = instances.get(name)
      const issue = config.kind === 'invalid' ? 'Invalid server configuration' : failures.get(name)
      return {
        name,
        source: item.source,
        scope: 'global',
        transport: config.kind === 'http' ? 'http' : 'stdio',
        tools: instance?.fingerprint === fingerprint(item.config) ? instance.tools.map(tool => tool.name) : [],
        issue,
      }
    })
    return { servers: catalog.sort((a, b) => a.name.localeCompare(b.name)), issue: failures.get('@import') }
  }

  async function statusForServers(names: readonly string[]): Promise<McpServerRuntimeStatus[]> {
    const unique = [...new Set(names.map(name => name.trim()).filter(Boolean))]
    if (!unique.length) return []
    const entries = await configs()
    return unique.map((name): McpServerRuntimeStatus => {
      const item = entries.get(name)
      if (!item) {
        return {
          name,
          status: 'unconfigured',
          transport: 'unknown',
          source: 'unconfigured',
          toolCount: 0,
          tools: [],
          lastError: 'MCP server is not configured locally.',
        }
      }
      const config = validateMcpServerConfig(name, item.config)
      if (config.kind === 'invalid') {
        return {
          name,
          status: 'invalid',
          transport: 'unknown',
          source: item.source,
          toolCount: 0,
          tools: [],
          lastError: 'Invalid server configuration',
        }
      }
      const instance = instances.get(name)
      if (instance?.fingerprint === fingerprint(item.config)) {
        const tools = instance.tools.map(tool => tool.name)
        return {
          name,
          status: 'connected',
          transport: config.kind,
          source: item.source,
          toolCount: tools.length,
          tools,
          lastError: null,
        }
      }
      const issue = failures.get(name)
      if (issue) {
        return {
          name,
          status: 'failed',
          transport: config.kind,
          source: item.source,
          toolCount: 0,
          tools: [],
          lastError: issue,
        }
      }
      return {
        name,
        status: 'idle',
        transport: config.kind,
        source: item.source,
        toolCount: 0,
        tools: [],
        lastError: null,
      }
    })
  }

  return {
    forServers: (names: string[], deferred: boolean) => names.map(name => serverExtension(name, deferred)),
    ensureForServers,
    statusForServers,
    issue: (name: string) => failures.get(name),
    async start() {
      const prefs = store.read()
      const referenced = [
        ...(prefs.defaultProfile?.mcpServers ?? []),
        ...(prefs.profiles ?? []).flatMap(profile => profile.mcpServers ?? []),
      ]
      await ensureForServers(referenced)
    },
    list,
    async get(name: string): Promise<{ status: 'ok'; details: McpServerDetails } | { status: 'read-only' | 'missing' }> {
      const current = store.read().mcp[name]
      if (!current) {
        return (await configs()).has(name) ? { status: 'read-only' } : { status: 'missing' }
      }
      if (current.url !== undefined) {
        return {
          status: 'ok',
          details: { name, transport: 'http', url: current.url, headerKeys: Object.keys(current.headers ?? {}).sort() },
        }
      }
      return {
        status: 'ok',
        details: { name, transport: 'stdio', command: current.command ?? '', args: current.args ?? [], envKeys: Object.keys(current.env ?? {}).sort() },
      }
    },
    async add(input: McpConfig) {
      const { name, ...config } = input
      if (validateMcpServerConfig(name, config).kind === 'invalid') return false
      const entries = await configs()
      return store.update(draft => {
        if ([...entries.keys(), ...Object.keys(draft.mcp)].some(key => mcpNamespace(key) === mcpNamespace(name))) return false
        draft.mcp[name] = input
        return true
      })
    },
    async update(name: string, input: McpUpdateInput): Promise<'ok' | 'invalid' | 'read-only' | 'missing'> {
      const current = store.read().mcp[name]
      if (!current) {
        return (await configs()).has(name) ? 'read-only' : 'missing'
      }
      const next: McpConfig = input.transport === 'http'
        ? { name, url: input.url, headers: input.headers ?? (current.url !== undefined ? (current.headers ?? {}) : {}) }
        : { name, command: input.command, args: input.args, env: input.env ?? (current.url === undefined ? (current.env ?? {}) : {}) }
      const { name: _ignored, ...config } = next
      if (validateMcpServerConfig(name, config).kind === 'invalid') return 'invalid'
      const wasActive = instances.has(name)
      await disconnect(name)
      await store.update(draft => {
        draft.mcp[name] = next
      })
      if (wasActive) await connect(name, next)
      return 'ok'
    },
    async remove(name: string): Promise<'ok' | 'read-only' | 'missing'> {
      const current = store.read().mcp[name]
      if (!current) {
        return (await configs()).has(name) ? 'read-only' : 'missing'
      }
      await store.update(draft => {
        delete draft.mcp[name]
        draft.mcpEnabled = draft.mcpEnabled.filter(value => value !== name)
      })
      await disconnect(name)
      return 'ok'
    },
    async close() {
      closing = true
      await Promise.allSettled(connecting.values())
      const current = [...instances.values()]
      instances.clear()
      await Promise.allSettled(current.map(instance => instance.client.close()))
    },
  }
}
