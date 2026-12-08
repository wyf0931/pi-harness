import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { Registry, ToolRegistration } from '@earendil-works/pi-durable'
import {
  createMcpToolName, limitMcpContent, McpClient, mcpNamespace, normalizeMcpInputSchema,
  StdioTransport, StreamableHttpTransport, toLlmContent, validateMcpServerConfig,
} from '@earendil-works/pi-mcp'
import type { McpConfig, McpServer, McpServerDetails, McpUpdateInput } from '../protocol/index.ts'
import type { PreferenceStore } from './preferences.ts'

export function manageMcp(store: PreferenceStore, registry: Registry) {
  const instances = new Map<string, { client: McpClient; tools: ToolRegistration[] }>()
  const connecting = new Map<string, Promise<boolean>>()
  let closing = false
  const failures = new Map<string, string>()
  const extension = defineExtension<ToolRegistration>({ name: 'external-mcp', tools: [] })
  registry.install(extension)
  const deferredExtension = defineExtension<ToolRegistration>({ name: 'external-mcp-deferred', tools: [] })
  registry.install(deferredExtension)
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
  function publish(name: string) {
    publishTools(extension.name, [...instances.values()].flatMap(instance => instance.tools))
    publishTools(serverExtension(name, false).name, instances.get(name)?.tools ?? [])
  }

  async function configs() {
    const path = process.env.PI_MCP_CONFIG ?? join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent'), 'mcp.json')
    const entries = new Map<string, { source: McpServer['source']; config: unknown }>()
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
      if (found === undefined) throw new Error('MCP configuration references a missing environment variable')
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
      const client = new McpClient({
        name: 'Pi Harness', version: '0.1.0',
        requestTimeoutMs: Math.min(checked.config.timeout ?? 10_000, 30_000),
      })
      try {
        if (checked.kind === 'http') {
          const url = new URL(expand(checked.config.url))
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid URL')
          await client.connect(new StreamableHttpTransport({ url: url.href, headers: expandValues(checked.config.headers) }))
        } else {
          const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'USERPROFILE', 'SystemRoot']
            .flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []))
          await client.connect(new StdioTransport({
            command: expand(checked.config.command), args: checked.config.args?.map(expand),
            cwd: checked.config.cwd, inheritEnv: false, env: { ...env, ...expandValues(checked.config.env) },
          }))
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
              } catch {
                return { output: [{ type: 'text', text: 'The MCP server could not complete this tool call.' }], isError: true }
              }
            },
          })
        })
        instances.set(name, { client, tools })
        failures.delete(name)
        client.onClose(() => {
          if (instances.get(name)?.client !== client) return
          instances.delete(name)
          failures.set(name, 'Connection closed')
          publish(name)
        })
        publish(name)
        return true
      } catch {
        failures.set(name, 'Connection failed. Check the server command, URL or credentials.')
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

  return {
    allServers: (deferred: boolean) => deferred ? deferredExtension : extension,
    forServers: (names: string[], deferred: boolean) => names.map(name => serverExtension(name, deferred)),
    async start() {
      const entries = await configs()
      await Promise.all(store.read().mcpEnabled.map(name => {
        const item = entries.get(name)
        return item ? connect(name, item.config) : undefined
      }))
    },
    async list(): Promise<{ servers: McpServer[]; issue?: string }> {
      const entries = await configs()
      const servers = [...entries].map(([name, item]): McpServer => {
        const config = validateMcpServerConfig(name, item.config)
        const instance = instances.get(name)
        const issue = config.kind === 'invalid' ? 'Invalid server configuration' : failures.get(name)
        return {
          name, source: item.source, transport: config.kind === 'http' ? 'http' : 'stdio',
          enabled: store.read().mcpEnabled.includes(name),
          status: instance ? 'connected' : connecting.has(name) ? 'connecting' : issue ? 'error' : 'disconnected',
          tools: instance?.tools.map(tool => tool.name) ?? [], issue,
        }
      })
      return { servers: servers.sort((a, b) => a.name.localeCompare(b.name)), issue: failures.get('@import') }
    },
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
      await disconnect(name)
      await store.update(draft => {
        draft.mcp[name] = next
      })
      if (store.read().mcpEnabled.includes(name)) await connect(name, next)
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
    async setEnabled(name: string, enabled: boolean) {
      const item = (await configs()).get(name)
      if (!item) return false
      await store.update(draft => {
        draft.mcpEnabled = draft.mcpEnabled.filter(value => value !== name)
        if (enabled) draft.mcpEnabled.push(name)
      })
      if (enabled) return connect(name, item.config)
      await connecting.get(name)
      if (store.read().mcpEnabled.includes(name)) return true
      await disconnect(name)
      return true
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
