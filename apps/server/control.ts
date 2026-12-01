import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { manageMcp } from '../../packages/pi-adapter/mcp.ts'
import type { ModelManager } from '../../packages/pi-adapter/models.ts'
import type { manageAutomations } from './automations.ts'
import { listSkills } from './skills.ts'
import type { manageWorkspaces } from './workspaces.ts'

const token = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
const name = z.string().trim().min(1).max(96)
const values = z.record(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_-]{0,95}$/), z.string().max(8192))
const model = z.object({ provider: token, modelId: z.string().min(1).max(240) })
const workspaceInput = z.object({
  path: z.string().trim().min(1).max(4096), label: z.string().trim().max(96), create: z.boolean(),
})
const mcpInput = z.discriminatedUnion('transport', [
  z.object({ transport: z.literal('stdio'), name: token, command: z.string().trim().min(1).max(4096),
    args: z.array(z.string().max(4096)).max(100), env: values }),
  z.object({ transport: z.literal('http'), name: token, url: z.url({ protocol: /^https?$/ }).max(4096), headers: values }),
])
const automationInput = z.object({
  name, workspace: token, prompt: z.string().trim().min(1).max(64_000), intervalMinutes: z.number().int().min(1).max(43_200),
})

export function registerControl(server: FastifyInstance, { workspaces, models, mcp, automations }: {
  workspaces: Awaited<ReturnType<typeof manageWorkspaces>>
  models: ModelManager
  mcp: ReturnType<typeof manageMcp>
  automations: ReturnType<typeof manageAutomations>
}) {
  server.get('/api/models', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return models.settings()
  })
  server.post('/api/models/default', async (request, reply) => {
    if (!await models.select(model.parse(request.body))) return reply.code(400).send({ error: 'Configure the provider and choose an available model.' })
    return models.settings()
  })
  server.post('/api/models/provider', async (request, reply) => {
    const { provider, fields, remove } = z.object({ provider: token, fields: values.optional(), remove: z.boolean().optional() }).parse(request.body)
    if (remove) await models.remove(provider)
    else if (!fields || !await models.configure(provider, fields)) return reply.code(400).send({ error: 'This provider does not accept those credential fields.' })
    return models.settings()
  })
  server.post('/api/models/refresh', async (request, reply) => {
    const { provider } = z.object({ provider: token }).parse(request.body)
    if (!await models.refresh(provider)) return reply.code(422).send({ error: 'The provider catalog could not be refreshed.' })
    return models.settings()
  })
  server.get('/api/workspaces', async () => workspaces.list())
  server.post('/api/workspaces', async (request, reply) => {
    const { path, label, create } = workspaceInput.parse(request.body)
    const workspace = await workspaces.add(path, label, create)
    if (!workspace) return reply.code(400).send({ error: 'Enter an accessible absolute folder path. For a new folder, its parent must exist.' })
    return reply.code(201).send(workspace)
  })
  server.get('/api/skills', async request => {
    const { workspace } = z.object({ workspace: token.optional() }).parse(request.query)
    const items = await listSkills(workspaces.list().find(item => item.id === workspace)?.path)
    return items.map(({ content: _content, ...item }) => item)
  })
  server.get('/api/skills/:id', async (request, reply) => {
    const { id } = z.object({ id: token }).parse(request.params)
    const { workspace } = z.object({ workspace: token.optional() }).parse(request.query)
    const items = await listSkills(workspaces.list().find(item => item.id === workspace)?.path)
    const skill = items.find(item => item.id === id)
    if (!skill) return reply.code(404).send({ error: 'Skill not found' })
    return skill
  })
  server.get('/api/mcp', async () => mcp.list())
  server.post('/api/mcp', async (request, reply) => {
    const { transport: _transport, ...input } = mcpInput.parse(request.body)
    if (!await mcp.add(input)) return reply.code(400).send({ error: 'Invalid MCP configuration or server name already in use.' })
    return reply.code(201).send(await mcp.list())
  })
  server.post('/api/mcp/connection', async (request, reply) => {
    const { name, enabled } = z.object({ name: token, enabled: z.boolean() }).parse(request.body)
    if (!await mcp.setEnabled(name, enabled)) return reply.code(422).send({ error: 'The MCP server could not connect. Check its configuration.' })
    return mcp.list()
  })
  server.get('/api/automations', async () => automations.list())
  server.post('/api/automations', async (request, reply) => {
    const input = automationInput.parse(request.body)
    if (!workspaces.list().some(item => item.id === input.workspace)) return reply.code(404).send({ error: 'Workspace not found' })
    return reply.code(201).send(await automations.add(input))
  })
  server.post('/api/automations/:id', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params)
    const command = z.discriminatedUnion('action', [
      z.object({ action: z.literal('run') }), z.object({ action: z.literal('enable'), enabled: z.boolean() }),
    ]).parse(request.body)
    if (!automations.list().some(item => item.id === id)) return reply.code(404).send({ error: 'Automation not found' })
    if (command.action === 'run') await automations.run(id)
    else await automations.enable(id, command.enabled)
    return automations.list()
  })
}
