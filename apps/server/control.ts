import type { FastifyInstance } from 'fastify'
import { AUXILIARY_MODEL_KINDS, CUSTOM_PROVIDER_APIS, DEFAULT_PROFILE_ID, EXTERNAL_EFFORT_LEVELS, EXTERNAL_ENGINE_IDS, EXTERNAL_PERMISSION_MODES, MEMORY_BACKENDS, MEMORY_CATEGORIES, MODEL_INPUT_MODALITIES, THINKING_LEVELS, REGISTRY_RESOURCE_KINDS, type CustomProviderInput, type ExternalAgentsGlobalUpdateInput, type ExternalEngineUpdateInput, type FetchCustomModelsInput, type McpInput, type McpUpdateInput, type MemoryBackendSettingsInput, type MemoryEntryInput, type ProfileStageRouting, type RegistryEntryPayload, type StageModelDefaults, type WorkspaceFolderSelection, type WorkspaceRemoval, type WorkspaceRename } from '../../packages/protocol/index.ts'
import { z } from 'zod'
import type { manageMcp } from '../../packages/pi-adapter/mcp.ts'
import type { MemoryManager } from '../../packages/pi-adapter/memory.ts'
import { sanitizeMemoryError } from '../../packages/pi-adapter/memory.ts'
import type { managePiExtensions } from '../../packages/pi-adapter/pi-extension-bridge.ts'
import type { ExternalAgentsManager } from '../../packages/pi-adapter/external-agents/index.ts'
import { CustomModelFetchError, type ModelManager } from '../../packages/pi-adapter/models.ts'
import { validateAutomationSchedule } from '../../packages/pi-adapter/automation-schedule.ts'
import type { manageAutomations } from './automations.ts'
import { defaultProfileInput, profileInput, profileToolsInput } from './profiles.ts'
import type { manageProfiles } from './profiles.ts'
import { teamInput } from './teams.ts'
import type { manageTeams } from './teams.ts'
import type { manageSkillDiscovery } from './skills.ts'
import { SkillConflictError } from './skill-registry.ts'
import { RegistryConflictError, type manageResourceRegistry } from './resource-registry.ts'
import { workspaceFolderName, type manageWorkspaces } from './workspaces.ts'
import { canChooseWorkspaceFolder, chooseWorkspaceFolder } from './folder-picker.ts'

const token = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
const name = z.string().trim().min(1).max(96)
const values = z.record(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_-]{0,95}$/), z.string().max(8192))
const model = z.object({ provider: token, modelId: z.string().min(1).max(240) })
const stageModel = model.extend({ thinkingLevel: z.enum(THINKING_LEVELS).optional() })
const stageRoutingInput = z.object({
  plan: stageModel.optional(),
  execute: stageModel.optional(),
  verify: stageModel.optional(),
  maxReplans: z.number().int().min(0).max(10),
}) satisfies z.ZodType<StageModelDefaults>
const customBaseUrl = z.url({ protocol: /^https?$/ }).max(4096).refine(value => {
  const url = URL.parse(value)
  return url !== null && !url.username && !url.password && !url.search && !url.hash
}, 'Endpoint must not contain credentials, a query, or a fragment.')
const customHeaders = z.record(z.string().regex(/^[!#$%&'*+.^_`|~0-9a-zA-Z-]+$/), z.string().trim().min(1).max(8192).regex(/^[^\r\n\0]+$/))
  .transform(headers => Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])))
const customModelsPath = z.string().trim().max(512).refine(value =>
  !value || (!value.includes('://') && !value.startsWith('//') && !/[\r\n\0?#]/.test(value)),
'Models list path must be a relative path without query parameters or credentials.').optional()
const modelInputModalities = z.array(z.enum(MODEL_INPUT_MODALITIES)).min(1).max(2)
  .refine(list => list.includes('text') && new Set(list).size === list.length, 'Model input capabilities must include text without duplicates.')
const customProviderInput = z.object({
  name,
  baseUrl: customBaseUrl,
  api: z.enum(CUSTOM_PROVIDER_APIS),
  modelsPath: customModelsPath,
  models: z.array(z.object({
    type: z.enum(['chat', ...AUXILIARY_MODEL_KINDS]).optional(),
    id: z.string().trim().min(1).max(240), name,
    contextWindow: z.number().int().positive(),
    maxTokens: z.number().int().positive(),
    input: modelInputModalities.optional(),
    thinkingLevelMap: z.partialRecord(z.enum(THINKING_LEVELS), z.string().trim().min(1).max(64).nullable()).optional(),
  }).refine(model => model.maxTokens <= model.contextWindow, 'Max output tokens must fit in the context window.'))
    .min(1).max(100).refine(models => new Set(models.map(model => model.id)).size === models.length, 'Model IDs must be unique.'),
  key: z.string().trim().max(8192).optional(),
  headers: customHeaders.optional(),
}) satisfies z.ZodType<CustomProviderInput>
const fetchCustomModelsInput = z.object({
  providerId: token.optional(),
  baseUrl: customBaseUrl,
  api: z.enum(CUSTOM_PROVIDER_APIS),
  modelsPath: customModelsPath,
  key: z.string().trim().max(8192).optional(),
  headers: customHeaders.optional(),
}) satisfies z.ZodType<FetchCustomModelsInput>
const workspaceInput = z.object({
  path: z.string().transform(path => path.trimStart()).pipe(z.string().min(1).max(4096)),
  label: z.string().trim().max(96), create: z.boolean(),
})
const mcpInput = z.discriminatedUnion('transport', [
  z.object({ transport: z.literal('stdio'), name: token, command: z.string().trim().min(1).max(4096),
    args: z.array(z.string().max(4096)).max(100), env: values }),
  z.object({ transport: z.literal('http'), name: token, url: z.url({ protocol: /^https?$/ }).max(4096), headers: values }),
]) satisfies z.ZodType<McpInput>
const mcpUpdateInput = z.discriminatedUnion('transport', [
  z.object({ transport: z.literal('stdio'), command: z.string().trim().min(1).max(4096),
    args: z.array(z.string().max(4096)).max(100), env: values.optional() }),
  z.object({ transport: z.literal('http'), url: z.url({ protocol: /^https?$/ }).max(4096), headers: values.optional() }),
]) satisfies z.ZodType<McpUpdateInput>
const automationScheduleInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('interval'), intervalMinutes: z.number().int().min(1).max(43_200) }),
  z.object({ kind: z.literal('daily'), time: z.string().trim().min(5).max(5), timezone: z.string().trim().max(96).optional() }),
  z.object({ kind: z.literal('cron'), expression: z.string().trim().min(9).max(128), timezone: z.string().trim().max(96).optional() }),
]).superRefine((value, ctx) => {
  const err = validateAutomationSchedule(value)
  if (err) ctx.addIssue({ code: 'custom', message: err })
})
const automationFields = z.object({
  name, workspace: token, prompt: z.string().trim().min(1).max(64_000), intervalMinutes: z.number().int().min(1).max(43_200),
  profileId: token,
  schedule: automationScheduleInput.optional(),
})
const automationInput = automationFields.extend({ profileId: token.default(DEFAULT_PROFILE_ID) })
const memorySettingsInput = z.object({
  backend: z.enum(MEMORY_BACKENDS),
}) satisfies z.ZodType<MemoryBackendSettingsInput>
const memoryEntryInput = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  title: z.string().trim().min(1).max(120),
  category: z.enum(MEMORY_CATEGORIES),
  content: z.string().trim().min(1).max(16_000),
  tags: z.array(z.string().trim().min(1).max(48)).max(12).optional(),
}) satisfies z.ZodType<MemoryEntryInput>

const externalEngineIdParam = z.object({ id: z.enum(EXTERNAL_ENGINE_IDS) })
const externalEnvMap = z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,95}$/), z.string().max(8192))
const externalGlobalUpdateInput = z.object({
  defaultPermissionMode: z.enum(EXTERNAL_PERMISSION_MODES).optional(),
  maxConcurrent: z.number().int().min(1).max(8).optional(),
  defaultTimeoutMs: z.number().int().min(10_000).max(3_600_000).optional(),
}) satisfies z.ZodType<ExternalAgentsGlobalUpdateInput>
const externalEngineUpdateInput = z.object({
  enabled: z.boolean().optional(),
  command: z.string().trim().max(1024).refine(v => !/[\0\r\n]/.test(v), 'Command must not contain control characters.').optional(),
  model: z.string().trim().max(240).optional(),
  effort: z.enum(EXTERNAL_EFFORT_LEVELS).optional(),
  permissionMode: z.enum(['inherit', ...EXTERNAL_PERMISSION_MODES] as const).optional(),
  extraArgs: z.array(z.string().trim().min(1).max(512).refine(v => !/[\0\r\n]/.test(v), 'Argument must not contain control characters.')).max(64).optional(),
  env: externalEnvMap.optional(),
  removeEnvKeys: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,95}$/)).max(64).optional(),
  timeoutMs: z.number().int().min(10_000).max(3_600_000).nullable().optional(),
}) satisfies z.ZodType<ExternalEngineUpdateInput>

export function registerControl(server: FastifyInstance, { workspaces, models, mcp, memory, extensions, externalAgents, automations, profiles, teams, skillDiscovery, resourceRegistry }: {
  workspaces: Awaited<ReturnType<typeof manageWorkspaces>>
  models: ModelManager
  mcp: ReturnType<typeof manageMcp>
  memory: MemoryManager
  extensions: ReturnType<typeof managePiExtensions>
  externalAgents: ExternalAgentsManager
  automations: Awaited<ReturnType<typeof manageAutomations>>
  profiles: ReturnType<typeof manageProfiles>
  teams: ReturnType<typeof manageTeams>
  skillDiscovery: ReturnType<typeof manageSkillDiscovery>
  resourceRegistry: ReturnType<typeof manageResourceRegistry>
}) {
  function stageRoutingError(stageRouting?: ProfileStageRouting) {
    if (!stageRouting) return
    for (const choice of [stageRouting.plan, stageRouting.execute, stageRouting.verify]) {
      if (choice && !models.stageChoice(choice)) return 'A selected stage model is unavailable.'
    }
  }

  function profileModelError(model?: { provider: string; modelId: string }) {
    if (model && !models.stageChoice(model)) return 'The selected default model is unavailable.'
  }

  async function profileResourceError(input: { skillIds: string[]; extensionIds?: string[]; mcpServers: string[] }) {
    let availableSkillIds: Set<string> | undefined
    if (input.skillIds.length) {
      const lists = await Promise.all([
        skillDiscovery.list(),
        ...workspaces.list().map(item => skillDiscovery.list(item.path)),
      ])
      availableSkillIds = new Set(lists.flat().map(skill => skill.id))
    }
    let availableExtensionIds: Set<string> | undefined
    if (input.extensionIds?.length) {
      const discovered = await extensions.listAll()
      availableExtensionIds = new Set(discovered.map(ext => ext.id))
    }
    const integrations = input.mcpServers.length ? await mcp.list() : undefined
    if (input.skillIds.some(id => !availableSkillIds?.has(id))) return 'A selected skill is unavailable.'
    if (input.extensionIds?.some(id => !availableExtensionIds?.has(id))) return 'A selected extension is unavailable.'
    if (input.mcpServers.some(name => !integrations?.servers.some(server => server.name === name))) {
      return 'A selected MCP server is unavailable.'
    }
  }

  server.get('/api/teams', async () => teams.list())
  server.post('/api/teams', async (request, reply) => {
    const result = await teams.add(teamInput.parse(request.body))
    if (!result.team) return reply.code(400).send({ error: result.error })
    return reply.code(201).send(result.team)
  })
  server.post('/api/teams/:id', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params)
    const result = await teams.save(id, teamInput.parse(request.body))
    if (result.team) return result.team
    if (result.error === 'Team not found.') return reply.code(404).send({ error: result.error })
    if (result.error === 'A team with this name already exists.') return reply.code(409).send({ error: result.error })
    return reply.code(400).send({ error: result.error })
  })
  server.post('/api/teams/:id/remove', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params)
    const result = await teams.remove(id)
    if (result === 'missing') return reply.code(404).send({ error: 'Team not found.' })
    return { removed: true }
  })
  server.get('/api/profiles', async () => profiles.list())
  server.post('/api/profiles', async (request, reply) => {
    const input = profileInput.parse(request.body)
    const error = await profileResourceError(input)
    if (error) return reply.code(400).send({ error })
    const modelError = profileModelError(input.defaultModel)
    if (modelError) return reply.code(400).send({ error: modelError })
    const stageError = stageRoutingError(input.stageRouting)
    if (stageError) return reply.code(400).send({ error: stageError })
    const profile = await profiles.add(input)
    if (!profile) return reply.code(409).send({ error: 'A profile with this name already exists.' })
    return reply.code(201).send(profile)
  })
  server.post('/api/profiles/default', async (request, reply) => {
    const input = defaultProfileInput.parse(request.body)
    const inheritExtensions = input.inheritExtensions ?? true
    const error = await profileResourceError({
      ...input,
      skillIds: input.inheritSkills ? [] : input.skillIds,
      extensionIds: inheritExtensions ? [] : (input.extensionIds ?? []),
    })
    if (error) return reply.code(400).send({ error })
    const modelError = profileModelError(input.defaultModel)
    if (modelError) return reply.code(400).send({ error: modelError })
    const stageError = stageRoutingError(input.stageRouting)
    if (stageError) return reply.code(400).send({ error: stageError })
    return profiles.saveDefault(input)
  })
  server.post('/api/profiles/:id', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params)
    const input = profileInput.parse(request.body)
    const current = profiles.find(id)
    if (!current) return reply.code(404).send({ error: 'Profile not found.' })
    const error = await profileResourceError({
      ...input,
      skillIds: input.skillIds.filter(skill => !current.skillIds.includes(skill)),
      extensionIds: (input.extensionIds ?? []).filter(extId => !(current.extensionIds ?? []).includes(extId)),
      mcpServers: input.mcpServers.filter(name => !current.mcpServers.includes(name)),
    })
    if (error) return reply.code(400).send({ error })
    const modelError = profileModelError(input.defaultModel)
    if (modelError) return reply.code(400).send({ error: modelError })
    const stageError = stageRoutingError(input.stageRouting)
    if (stageError) return reply.code(400).send({ error: stageError })
    const result = await profiles.save(id, input)
    if (result.profile) return result.profile
    if (result.status === 'missing') return reply.code(404).send({ error: 'Profile not found.' })
    return reply.code(409).send({ error: 'A profile with this name already exists.' })
  })
  server.post('/api/profiles/:id/tools', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params)
    const { tools } = z.object({ tools: profileToolsInput }).parse(request.body)
    const profile = await profiles.setTools(id, tools)
    return profile ?? reply.code(404).send({ error: 'Profile not found.' })
  })
  server.post('/api/profiles/:id/remove', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params)
    const referencedTeam = teams.list().find(team =>
      team.leaderProfileId === id || team.members.some(member => member.profileId === id))
    if (referencedTeam) {
      return reply.code(409).send({ error: `This profile is used by team "${referencedTeam.name}". Remove it from the team first.` })
    }
    const result = await profiles.remove(id)
    if (result === 'default') return reply.code(409).send({ error: 'The Default profile cannot be deleted.' })
    if (result === 'missing') return reply.code(404).send({ error: 'Profile not found.' })
    return { removed: true }
  })
  server.get('/api/models', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return models.settings()
  })
  server.post('/api/models/default', async (request, reply) => {
    if (!await models.select(model.parse(request.body))) return reply.code(400).send({ error: 'Configure the provider and choose an available model.' })
    return models.settings()
  })
  server.post('/api/models/auxiliary', async (request, reply) => {
    const { kind, ...input } = z.object({
      kind: z.enum(AUXILIARY_MODEL_KINDS), enabled: z.boolean(), choice: model.optional(),
    }).parse(request.body)
    if (!await models.saveAuxiliary(kind, input)) return reply.code(400).send({ error: 'Choose a supported model for this capability.' })
    return reply.header('Cache-Control', 'no-store').send(await models.settings())
  })
  server.post('/api/models/stage-routing', async (request, reply) => {
    const input = stageRoutingInput.parse(request.body)
    if (!await models.saveStageRouting(input)) {
      return reply.code(400).send({ error: 'Choose available planner, executor, and verifier models before saving orchestration defaults.' })
    }
    return reply.header('Cache-Control', 'no-store').send(await models.settings())
  })
  server.post('/api/models/provider', async (request, reply) => {
    const { provider, fields, remove, add, unlist } = z.object({ provider: token, fields: values.optional(), remove: z.boolean().optional(), add: z.boolean().optional(), unlist: z.boolean().optional() }).parse(request.body)
    if (unlist) await models.unlist(provider)
    else if (remove) await models.remove(provider)
    else if (!fields || !await models.configure(provider, fields, add)) return reply.code(400).send({ error: 'This provider does not accept those credential fields.' })
    return models.settings()
  })
  server.post('/api/models/provider/remove', async (request, reply) => {
    const { provider } = z.object({ provider: token }).parse(request.body)
    if (!await models.removeProvider(provider)) return reply.code(404).send({ error: 'Provider not found.' })
    return models.settings()
  })
  server.post('/api/models/custom-provider', async (request, reply) => {
    const input = customProviderInput.safeParse(request.body)
    if (!input.success) return reply.code(400).send({ error: 'Check the endpoint, protocol, model details, and headers.' })
    if (!await models.addCustom(input.data)) return reply.code(409).send({ error: 'This provider already exists. Edit it to add models.' })
    return models.settings()
  })
  server.post('/api/models/custom-provider/:provider/update', async (request, reply) => {
    const { provider } = z.object({ provider: token }).parse(request.params)
    const input = customProviderInput.safeParse(request.body)
    if (!input.success) return reply.code(400).send({ error: 'Check the endpoint, protocol, model details, and headers.' })
    if (!await models.updateCustom(provider, input.data)) return reply.code(404).send({ error: 'Custom provider not found.' })
    return models.settings()
  })
  server.post('/api/models/custom-provider/remove', async (request, reply) => {
    const { provider } = z.object({ provider: token }).parse(request.body)
    if (!await models.removeProvider(provider, true)) return reply.code(404).send({ error: 'Custom provider not found.' })
    return models.settings()
  })
  server.post('/api/models/custom-provider/fetch-models', async (request, reply) => {
    const input = fetchCustomModelsInput.safeParse(request.body)
    if (!input.success) return reply.code(400).send({ error: 'Check the endpoint URL, protocol, models list path, and headers.' })
    try {
      const result = await models.fetchCustomModels(input.data)
      return reply.header('Cache-Control', 'no-store').send(result)
    } catch (cause) {
      if (cause instanceof CustomModelFetchError) {
        const status = cause.code === 'invalid_path' ? 400
          : cause.code === 'auth_failed' ? 401
          : cause.code === 'timeout' ? 504
          : cause.code === 'network_error' ? 502
          : 422
        return reply.code(status).send({ error: cause.message, code: cause.code })
      }
      return reply.code(502).send({ error: 'Could not fetch models from the provider.' })
    }
  })
  server.post('/api/models/refresh', async (request, reply) => {
    const { provider } = z.object({ provider: token }).parse(request.body)
    if (!await models.refresh(provider)) return reply.code(422).send({ error: 'The provider catalog could not be refreshed.' })
    return models.settings()
  })
  server.get('/api/workspaces/default', async () => workspaces.currentDefault())
  server.post('/api/workspaces/default', async (request, reply) => {
    const { path } = workspaceInput.pick({ path: true }).parse(request.body)
    const workspace = await workspaces.setDefault(path)
    return workspace ?? reply.code(400).send({ error: 'Enter an accessible absolute folder path.' })
  })
  server.get('/api/workspaces', async () => workspaces.list())
  let choosingFolder = false
  server.post('/api/workspaces/choose-folder', async (request, reply) => {
    if (!canChooseWorkspaceFolder) return reply.code(501).send({ error: 'Enter the folder path on this Host.' })
    if (choosingFolder) return reply.code(409).send({ error: 'The folder picker is already open.' })
    const abort = new AbortController()
    const cancel = () => abort.abort()
    reply.raw.once('close', cancel)
    choosingFolder = true
    try {
      const path = await chooseWorkspaceFolder(abort.signal)
      const selection: WorkspaceFolderSelection | null = path === null ? null : { path, label: workspaceFolderName(path) }
      return { selection }
    } catch (cause) {
      if (abort.signal.aborted) return reply
      request.log.warn({ code: (cause as NodeJS.ErrnoException).code }, 'Unable to open the macOS folder picker')
      return reply.code(503).send({ error: 'Could not open the folder picker. Enter the folder path instead.' })
    } finally {
      choosingFolder = false
      reply.raw.off('close', cancel)
    }
  })
  server.post('/api/workspaces', async (request, reply) => {
    const { path, label, create } = workspaceInput.parse(request.body)
    const workspace = await workspaces.add(path, label, create)
    if (!workspace) return reply.code(400).send({ error: 'Enter an accessible absolute folder path. For a new folder, its parent must exist.' })
    return reply.code(201).send(workspace)
  })
  server.post('/api/workspaces/:id/rename', async (request, reply) => {
    const { id } = z.object({ id: token }).parse(request.params)
    const { label } = (z.object({ label: name }) satisfies z.ZodType<WorkspaceRename>).parse(request.body)
    return await workspaces.rename(id, label) ?? reply.code(404).send({ error: 'Workspace not found' })
  })
  server.post('/api/workspaces/:id/remove', async (request, reply) => {
    const { id } = z.object({ id: token }).parse(request.params)
    const result: WorkspaceRemoval | 'default' | undefined = await workspaces.remove(id)
    if (result === 'default') return reply.code(409).send({ error: 'The default workspace cannot be removed.' })
    return result ?? reply.code(404).send({ error: 'Workspace not found' })
  })
  server.get('/api/skills/discovery', async () => skillDiscovery.settings())
  server.get('/api/skills/discovery/directories', async () => skillDiscovery.directories())
  server.post('/api/skills/discovery', async (request, reply) => {
    const directories = z.array(z.string().trim().min(1).max(4096)).max(12)
    const registry = z.object({
      id: z.string().trim().min(1).max(64),
      name: z.string().trim().min(1).max(120),
      kind: z.enum(['official', 'skills-sh', 'custom']),
      url: z.string().trim().max(2048).optional(),
      enabled: z.boolean(),
    })
    const policy = z.object({
      includePiHome: z.boolean(),
      userPaths: directories,
      workspacePaths: directories,
      installTarget: z.enum(['agents-user', 'agents-workspace']).optional(),
      registries: z.array(registry).max(16).optional(),
    }).parse(request.body)
    try { return await skillDiscovery.save(policy) }
    catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : 'Invalid skill directories' }) }
  })
  server.get('/api/skills/registry', async request => {
    const { q, workspace } = z.object({ q: z.string().max(200).optional(), workspace: token.optional() }).parse(request.query)
    const workspacePath = workspaces.list().find(item => item.id === workspace)?.path
    const catalog = await resourceRegistry.catalog('skill', q ?? '', workspacePath)
    return {
      entries: catalog.entries.map(entry => ({
        id: entry.id,
        name: entry.name,
        description: entry.description,
        source: entry.source,
        sourceId: entry.sourceId,
        sourceKind: entry.sourceKind,
        installRef: entry.installRef,
        ...(entry.maintainer ? { maintainer: entry.maintainer } : {}),
        ...(entry.repo ? { repo: entry.repo } : {}),
        ...(entry.homepage ? { homepage: entry.homepage } : {}),
        installed: entry.installed,
        ...(entry.installedTargetId ? { installedPath: entry.installedTargetId } : {}),
      })),
      warnings: catalog.warnings,
      installTarget: catalog.installScope === 'workspace' ? 'agents-workspace' : 'agents-user',
      installDirectory: catalog.installDestination,
    }
  })
  server.post('/api/skills/registry/install', async (request, reply) => {
    const body = z.object({
      name: z.string().trim().min(1).max(120),
      description: z.string().trim().max(400).optional(),
      sourceId: z.string().trim().max(64).optional(),
      sourceKind: z.enum(['official', 'skills-sh', 'custom']),
      installRef: z.string().trim().min(1).max(512),
      maintainer: z.string().trim().max(120).optional(),
      version: z.string().trim().max(64).optional(),
      content: z.string().max(50_000).optional(),
      workspace: token.optional(),
      overwrite: z.boolean().optional(),
    }).parse(request.body)
    const workspacePath = workspaces.list().find(item => item.id === body.workspace)?.path
    try {
      const result = await resourceRegistry.install('skill', {
        name: body.name,
        description: body.description,
        sourceId: body.sourceId,
        sourceKind: body.sourceKind,
        installRef: body.installRef,
        maintainer: body.maintainer,
        version: body.version,
        payload: body.content ? { content: body.content } : undefined,
        workspace: body.workspace,
        overwrite: body.overwrite,
      }, workspacePath)
      return { name: result.name, installedPath: result.destination }
    } catch (error) {
      if (error instanceof SkillConflictError || error instanceof RegistryConflictError) {
        return reply.code(409).send({ error: error.message })
      }
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Failed to install skill' })
    }
  })
  server.post('/api/skills/registry/uninstall', async (request, reply) => {
    const body = z.object({
      name: z.string().trim().min(1).max(120),
      installRef: z.string().trim().min(1).max(512).optional(),
      sourceId: z.string().trim().max(64).optional(),
      sourceKind: z.enum(['official', 'skills-sh', 'custom']).optional(),
      scope: z.enum(['user', 'workspace']).optional(),
      workspace: token.optional(),
    }).parse(request.body)
    const workspacePath = workspaces.list().find(item => item.id === body.workspace)?.path
    try { return await resourceRegistry.uninstall('skill', body, workspacePath) }
    catch (error) {
      if (error instanceof SkillConflictError || error instanceof RegistryConflictError) {
        return reply.code(409).send({ error: error.message })
      }
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Failed to uninstall skill' })
    }
  })
  const resourceId = z.string().regex(/^[0-9a-f]{24}$/)
  const includeHiddenQuery = z.enum(['0', '1', 'true', 'false']).optional().transform(v => v === '1' || v === 'true')
  server.get('/api/skills', async request => {
    const { workspace, includeHidden } = z.object({ workspace: token.optional(), includeHidden: includeHiddenQuery }).parse(request.query)
    const hidden = skillDiscovery.hiddenIds()
    const items = await skillDiscovery.list(workspaces.list().find(item => item.id === workspace)?.path)
    return items
      .map(({ content: _content, ...item }) => ({ ...item, hidden: hidden.has(item.id) }))
      .filter(item => includeHidden || !item.hidden)
  })
  server.post('/api/skills/visibility', async request => {
    const { id, hidden } = z.object({ id: resourceId, hidden: z.boolean() }).parse(request.body)
    return skillDiscovery.setHidden(id, hidden)
  })
  server.get('/api/skills/:id', async (request, reply) => {
    const { id } = z.object({ id: token }).parse(request.params)
    const { workspace } = z.object({ workspace: token.optional() }).parse(request.query)
    const items = await skillDiscovery.list(workspaces.list().find(item => item.id === workspace)?.path)
    const skill = items.find(item => item.id === id)
    if (!skill) return reply.code(404).send({ error: 'Skill not found' })
    return skill
  })
  server.get('/api/mcp', async () => mcp.list())
  server.get('/api/mcp/:name', async (request, reply) => {
    const { name: serverName } = z.object({ name: token }).parse(request.params)
    const result = await mcp.get(serverName)
    if (result.status !== 'ok') {
      return reply.code(result.status === 'read-only' ? 403 : 404).send({
        error: result.status === 'read-only' ? 'Pi-imported MCP servers are read-only.' : 'MCP server not found.',
      })
    }
    return result.details
  })
  server.post('/api/mcp', async (request, reply) => {
    const { transport: _transport, ...input } = mcpInput.parse(request.body)
    if (!await mcp.add(input)) return reply.code(400).send({ error: 'Invalid MCP configuration or server name already in use.' })
    return reply.code(201).send(await mcp.list())
  })
  server.post('/api/mcp/:name/update', async (request, reply) => {
    const { name: serverName } = z.object({ name: token }).parse(request.params)
    const input = mcpUpdateInput.parse(request.body)
    const result = await mcp.update(serverName, input)
    if (result === 'missing') return reply.code(404).send({ error: 'MCP server not found.' })
    if (result === 'read-only') return reply.code(403).send({ error: 'Pi-imported MCP servers are read-only.' })
    if (result === 'invalid') return reply.code(400).send({ error: 'Invalid MCP configuration.' })
    return mcp.list()
  })
  server.post('/api/mcp/:name/remove', async (request, reply) => {
    const { name: serverName } = z.object({ name: token }).parse(request.params)
    const result = await mcp.remove(serverName)
    if (result === 'missing') return reply.code(404).send({ error: 'MCP server not found.' })
    if (result === 'read-only') return reply.code(403).send({ error: 'Pi-imported MCP servers are read-only.' })
    return mcp.list()
  })
  const workspaceByQuery = (workspace?: string) => {
    if (!workspace) return { ok: true as const, path: undefined }
    const found = workspaces.list().find(item => item.id === workspace)
    return found ? { ok: true as const, path: found.path } : { ok: false as const, path: undefined }
  }
  server.get('/api/extensions', async (request, reply) => {
    const { workspace, includeHidden } = z.object({ workspace: token.optional(), includeHidden: includeHiddenQuery }).parse(request.query)
    const resolved = workspaceByQuery(workspace)
    if (!resolved.ok) return reply.code(404).send({ error: 'Workspace not found.' })
    const items = await extensions.list(resolved.path)
    return items.filter(item => includeHidden || !item.hidden)
  })
  server.post('/api/extensions/visibility', async request => {
    const { id, hidden } = z.object({ id: resourceId, hidden: z.boolean() }).parse(request.body)
    return extensions.setHidden(id, hidden)
  })
  server.post('/api/extensions/reload', async (request, reply) => {
    const { workspace, includeHidden } = z.object({ workspace: token.optional(), includeHidden: z.boolean().optional() }).parse(request.body ?? {})
    const resolved = workspaceByQuery(workspace)
    if (!resolved.ok) return reply.code(404).send({ error: 'Workspace not found.' })
    const items = await extensions.reload(resolved.path)
    return items.filter(item => includeHidden || !item.hidden)
  })
  server.get('/api/automations', async () => automations.list())
  server.get('/api/automations/runs', async request => {
    const { automation, before } = z.object({ automation: z.uuid(), before: z.uuid().optional() }).parse(request.query)
    return automations.history(automation, before)
  })
  server.post('/api/automations', async (request, reply) => {
    const input = automationInput.parse(request.body)
    if (!workspaces.list().some(item => item.id === input.workspace)) return reply.code(404).send({ error: 'Workspace not found' })
    if (!profiles.find(input.profileId)) return reply.code(400).send({ error: 'Profile not found.' })
    return reply.code(201).send(await automations.add(input))
  })
  server.post('/api/automations/:id', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params)
    const command = z.discriminatedUnion('action', [
      z.object({ action: z.literal('run') }), z.object({ action: z.literal('enable'), enabled: z.boolean() }),
      z.object({ action: z.literal('delete') }),
      automationFields.extend({ action: z.literal('update') }),
    ]).parse(request.body)
    if (command.action === 'delete') {
      const result = await automations.remove(id)
      if (result === 'missing') return reply.code(404).send({ error: 'Automation not found' })
      if (result === 'enabled') return reply.code(409).send({ error: 'Pause the automation before deleting it.' })
      return automations.list()
    }
    if (!automations.list().some(item => item.id === id)) return reply.code(404).send({ error: 'Automation not found' })
    if (command.action === 'update') {
      if (!workspaces.list().some(item => item.id === command.workspace)) return reply.code(404).send({ error: 'Workspace not found' })
      if (!profiles.find(command.profileId)) return reply.code(400).send({ error: 'Profile not found.' })
      const result = await automations.update(id, {
        name: command.name, workspace: command.workspace, prompt: command.prompt,
        intervalMinutes: command.intervalMinutes, profileId: command.profileId,
        schedule: command.schedule,
      })
      if (result.status === 'missing') return reply.code(404).send({ error: 'Automation not found' })
      return automations.list()
    }
    if (command.action === 'run') await automations.run(id)
    else await automations.enable(id, command.enabled)
    return automations.list()
  })

  const profileIdParam = z.object({ profileId: token })
  const memoryEntryIdParam = profileIdParam.extend({ entryId: z.string().trim().min(1).max(120) })

  server.get('/api/memory/settings', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return memory.settings()
  })
  server.post('/api/memory/settings', async (request, reply) => {
    memorySettingsInput.parse(request.body)
    try {
      reply.header('Cache-Control', 'no-store')
      return await memory.saveSettings()
    } catch (error) {
      return reply.code(400).send({ error: sanitizeMemoryError(error) })
    }
  })
  server.post('/api/memory/test', async (request, reply) => {
    if (request.body && typeof request.body === 'object' && Object.keys(request.body).length > 0) {
      memorySettingsInput.parse(request.body)
    }
    reply.header('Cache-Control', 'no-store')
    return memory.testConnection()
  })
  server.get('/api/memory/profiles/:profileId/entries', async (request, reply) => {
    const { profileId } = profileIdParam.parse(request.params)
    if (!profiles.find(profileId)) return reply.code(404).send({ error: 'Profile not found.' })
    const { q, category, limit } = z.object({
      q: z.string().max(500).optional(),
      category: z.enum(MEMORY_CATEGORIES).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }).parse(request.query)
    reply.header('Cache-Control', 'no-store')
    return memory.listEntries(profileId, { query: q, category, limit })
  })
  server.post('/api/memory/profiles/:profileId/entries', async (request, reply) => {
    const { profileId } = profileIdParam.parse(request.params)
    if (!profiles.find(profileId)) return reply.code(404).send({ error: 'Profile not found.' })
    const input = memoryEntryInput.parse(request.body)
    try {
      const saved = await memory.saveEntry(profileId, input)
      return reply.code(input.id ? 200 : 201).send(saved)
    } catch (error) {
      return reply.code(400).send({ error: sanitizeMemoryError(error) })
    }
  })
  server.post('/api/memory/profiles/:profileId/entries/:entryId/delete', async (request, reply) => {
    const { profileId, entryId } = memoryEntryIdParam.parse(request.params)
    if (!profiles.find(profileId)) return reply.code(404).send({ error: 'Profile not found.' })
    try {
      const deleted = await memory.deleteEntry(profileId, entryId)
      if (!deleted) return reply.code(404).send({ error: 'Memory entry not found.' })
      return { deleted: true }
    } catch (error) {
      return reply.code(400).send({ error: sanitizeMemoryError(error) })
    }
  })
  server.post('/api/memory/profiles/:profileId/clear', async (request, reply) => {
    const { profileId } = profileIdParam.parse(request.params)
    if (!profiles.find(profileId)) return reply.code(404).send({ error: 'Profile not found.' })
    try {
      const removed = await memory.clearProfile(profileId)
      return { removed }
    } catch (error) {
      return reply.code(400).send({ error: sanitizeMemoryError(error) })
    }
  })

  // #108 Unified Extension Registry endpoints
  const registryKindParam = z.object({ kind: z.enum(REGISTRY_RESOURCE_KINDS) })
  const registrySourceSchema = z.object({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(120),
    kind: z.enum(['official', 'skills-sh', 'custom']),
    url: z.string().trim().max(2048).optional(),
    enabled: z.boolean(),
  })
  const registryInstallSchema = z.object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(400).optional(),
    sourceId: z.string().trim().max(64).optional(),
    sourceKind: z.enum(['official', 'skills-sh', 'custom']),
    installRef: z.string().trim().min(1).max(512),
    maintainer: z.string().trim().max(120).optional(),
    version: z.string().trim().max(64).optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
    scope: z.enum(['user', 'workspace']).optional(),
    workspace: token.optional(),
    overwrite: z.boolean().optional(),
    force: z.boolean().optional(),
    allowUnresolvedDependencies: z.boolean().optional(),
    dependencySelections: z.array(z.object({
      kind: z.enum(['skill', 'mcp', 'extension']),
      name: z.string().trim().min(1).max(120),
      sourceId: z.string().trim().min(1).max(64),
      sourceKind: z.enum(['official', 'skills-sh', 'custom']),
      installRef: z.string().trim().min(1).max(512),
      version: z.string().trim().max(64).optional(),
    })).max(50).optional(),
  })

  server.get('/api/registry/:kind/sources', async request => {
    const { kind } = registryKindParam.parse(request.params)
    return {
      kind,
      sources: resourceRegistry.getSources(kind),
      installScope: resourceRegistry.getInstallScope(kind),
    }
  })

  server.post('/api/registry/:kind/sources', async (request, reply) => {
    const { kind } = registryKindParam.parse(request.params)
    const body = z.object({
      sources: z.array(registrySourceSchema).max(16),
      installScope: z.enum(['user', 'workspace']).optional(),
    }).parse(request.body)
    try {
      return await resourceRegistry.saveSources(kind, body.sources, body.installScope)
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Invalid registry sources.' })
    }
  })

  server.get('/api/registry/:kind/catalog', async request => {
    const { kind } = registryKindParam.parse(request.params)
    const { q, workspace } = z.object({ q: z.string().max(200).optional(), workspace: token.optional() }).parse(request.query)
    const workspacePath = workspaces.list().find(item => item.id === workspace)?.path
    return resourceRegistry.catalog(kind, q ?? '', workspacePath)
  })

  server.post('/api/registry/:kind/install', async (request, reply) => {
    const { kind } = registryKindParam.parse(request.params)
    const body = registryInstallSchema.parse(request.body)
    const workspacePath = workspaces.list().find(item => item.id === body.workspace)?.path
    try {
      return await resourceRegistry.install(kind, {
        ...body,
        payload: body.payload as RegistryEntryPayload | undefined,
      }, workspacePath)
    } catch (error) {
      if (error instanceof RegistryConflictError) {
        return reply.code(409).send({ error: error.message, code: error.code })
      }
      if (error instanceof SkillConflictError) {
        return reply.code(409).send({ error: error.message, code: 'conflict' })
      }
      return reply.code(400).send({ error: error instanceof Error ? error.message : `Failed to install ${kind}.` })
    }
  })

  server.post('/api/registry/:kind/upgrade', async (request, reply) => {
    const { kind } = registryKindParam.parse(request.params)
    const body = registryInstallSchema.parse(request.body)
    const workspacePath = workspaces.list().find(item => item.id === body.workspace)?.path
    try {
      return await resourceRegistry.upgrade(kind, {
        ...body,
        payload: body.payload as RegistryEntryPayload | undefined,
      }, workspacePath)
    } catch (error) {
      if (error instanceof RegistryConflictError) {
        return reply.code(409).send({ error: error.message, code: error.code })
      }
      if (error instanceof SkillConflictError) {
        return reply.code(409).send({ error: error.message, code: 'conflict' })
      }
      return reply.code(400).send({ error: error instanceof Error ? error.message : `Failed to upgrade ${kind}.` })
    }
  })

  server.post('/api/registry/:kind/uninstall', async (request, reply) => {
    const { kind } = registryKindParam.parse(request.params)
    const body = z.object({
      name: z.string().trim().min(1).max(120),
      scope: z.enum(['user', 'workspace']).optional(),
      installRef: z.string().trim().min(1).max(512).optional(),
      sourceId: z.string().trim().max(64).optional(),
      sourceKind: z.enum(['official', 'skills-sh', 'custom']).optional(),
      workspace: token.optional(),
    }).parse(request.body)
    const workspacePath = workspaces.list().find(item => item.id === body.workspace)?.path
    try {
      return await resourceRegistry.uninstall(kind, body, workspacePath)
    } catch (error) {
      if (error instanceof RegistryConflictError || error instanceof SkillConflictError) {
        return reply.code(409).send({ error: error.message, ...(error instanceof RegistryConflictError ? { code: error.code } : { code: 'conflict' }) })
      }
      return reply.code(400).send({ error: error instanceof Error ? error.message : `Failed to uninstall ${kind}.` })
    }
  })

  server.get('/api/external-agents', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const query = z.object({ refresh: z.enum(['0', '1', 'true', 'false']).optional() }).parse(request.query)
    const force = query.refresh === '1' || query.refresh === 'true'
    return externalAgents.overview(force)
  })
  server.post('/api/external-agents/settings', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const input = externalGlobalUpdateInput.parse(request.body)
    return externalAgents.updateGlobal(input)
  })
  server.post('/api/external-agents/:id', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { id } = externalEngineIdParam.parse(request.params)
    const input = externalEngineUpdateInput.parse(request.body)
    return externalAgents.updateEngine(id, input)
  })
  server.post('/api/external-agents/:id/test', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { id } = externalEngineIdParam.parse(request.params)
    return externalAgents.testEngine(id)
  })
  server.post('/api/external-agents/:id/models', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { id } = externalEngineIdParam.parse(request.params)
    return externalAgents.refreshModels(id)
  })
}
