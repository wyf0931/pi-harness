import { commandName, customCommand, manageCommands } from './commands.ts'
import type { CreateSessionWorktreeInput, DesktopActivity, ReplyFeedbackUpdate, SandboxPolicy, SandboxScopeOverride, SessionBranchSendInput, SessionForkInput, SessionPinUpdate, SessionRename, WorkspaceFilePreview, WorkspaceFilePreviewFormat, WorkspaceTreeEntry, WorkspaceTreeResponse } from '../../packages/protocol/index.ts'
import { DEFAULT_GUARDRAIL_POLICY, DEFAULT_PROFILE_ID, DEFAULT_RETRY_POLICY, DEFAULT_TOOL_APPROVAL_MODE, MAX_CHAT_FILE_BYTES, MAX_CHAT_FILES, SANDBOX_BACKENDS, SANDBOX_FILESYSTEM_MODES, SANDBOX_GIT_CREDENTIALS_MODES, SANDBOX_NETWORK_MODES, THINKING_LEVELS, TOOL_APPROVAL_MODES, USAGE_DIMENSIONS, USAGE_RANGES } from '../../packages/protocol/index.ts'
import { GitWorktreeError } from '../../packages/pi-adapter/git-worktree.ts'
import { normalizeSandboxPolicy } from '../../packages/pi-adapter/sandbox.ts'
import { publicTelemetrySettings } from '../../packages/pi-adapter/telemetry.ts'
import { buildNotificationEvent, createNotificationBroker, normalizeNotificationSettings } from '../../packages/pi-adapter/notifications.ts'
import { manageTeams, teamBudgetInput } from './teams.ts'
import { manageProfiles } from './profiles.ts'
import { manageSkillDiscovery } from './skills.ts'
import { timingSafeEqual } from 'node:crypto'
import { mkdir, open, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import fastify from 'fastify'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { create as contentDisposition } from 'content-disposition'
import serveStatic from '@fastify/static'
import { z } from 'zod'
import { openPi, SessionForkError, ToolApprovalError, UserQuestionError } from '../../packages/pi-adapter/index.ts'
import type { PiRuntimeOptions } from '../../packages/pi-adapter/index.ts'
import { configureModels } from '../../packages/pi-adapter/models.ts'
import { normalizeKeepAwakeSettings, openPreferences } from '../../packages/pi-adapter/preferences.ts'
import { manageAutomations } from './automations.ts'
import { registerControl } from './control.ts'
import { acquireDataDirLock, HostLockError } from './data-dir-lock.ts'
import { registerEvals } from './evals.ts'
import { manageResourceRegistry } from './resource-registry.ts'
import { manageWorkspaces } from './workspaces.ts'
import { canChooseWorkspaceFolder } from './folder-picker.ts'

export { HostLockError }

const HOST_TOKEN_COOKIE = 'oma_host_token'

function tokenMatches(candidate: string | undefined, expected: string): boolean {
  if (!candidate) return false
  const a = Buffer.from(candidate, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) {
      return part.slice(eq + 1).trim()
    }
  }
  return undefined
}

export interface EmbeddedWebAsset {
  readonly path: string
  readonly mime: string
  readonly etag: string
  readonly immutable?: boolean
}

export interface StartHostOptions {
  host?: string
  port?: number
  dataDir?: string
  authToken?: string
  dev?: boolean
  logger?: boolean | { level: string }
  installSignalHandlers?: boolean
  embeddedWeb?: ReadonlyMap<string, EmbeddedWebAsset>
  runtime?: PiRuntimeOptions
}

export interface RunningHost {
  readonly url: string
  readonly host: string
  readonly port: number
  readonly dataDir: string
  close(): Promise<void>
}

export async function startHost(options: StartHostOptions = {}): Promise<RunningHost> {
  const root = options.embeddedWeb ? process.cwd() : fileURLToPath(new URL('../../', import.meta.url))
  const host = options.host ?? '127.0.0.1'
  if (!/^(127\.0\.0\.1|localhost)$/.test(host)) {
    throw new Error(`Unsupported host "${host}". Omatelier only binds to loopback (127.0.0.1 or localhost).`)
  }
  const port = z.coerce.number().int().min(0).max(65535).parse(options.port ?? process.env.PORT ?? 4317)
  const data = options.dataDir ? resolve(options.dataDir) : resolve(root, process.env.PI_DATA_DIR ?? '.pi-harness')
  const authToken = (options.authToken ?? process.env.PI_HOST_TOKEN ?? '').trim() || undefined
  await mkdir(data, { recursive: true, mode: 0o700 })
  const dataDirLock = acquireDataDirLock(data, { port })
  let close: (() => Promise<void>) | undefined
  try {
  const preferences = await openPreferences(resolve(data, 'preferences.json'))
  const workspaces = await manageWorkspaces(preferences, data)
  const models = await configureModels(preferences)
  const profiles = manageProfiles(preferences)
  const skillDiscovery = manageSkillDiscovery(preferences)
  const commands = manageCommands(preferences, skillDiscovery)
  const pi = await openPi(resolve(data, 'sessions.sqlite'), workspaces.list, (process.env.PI_ENABLE_CODING ?? '1') === '1',
    models, preferences, skillDiscovery.list, () => workspaces.currentDefault().id, options.runtime)
  commands.setExtensionProvider(workspacePath => pi.extensions.commands(workspacePath))
  const teams = manageTeams(preferences, profiles.find, id => pi.externalAgents.findExternalProfile(id, true))
  const evals = pi.initEvals(snapshot => {
    if (snapshot.targetKind === 'team') {
      const team = teams.find(snapshot.targetId)
      const resolved = team && teams.resolve(team)
      if (!team || !resolved) return undefined
      const effectiveBudget = snapshot.budget ?? team.budget
      return {
        profile: resolved.leader,
        team: {
          id: team.id, name: team.name, mode: team.mode,
          workflow: snapshot.instructions ?? team.workflow,
          leader: resolved.leader, members: resolved.members,
          ...(effectiveBudget ? { budget: effectiveBudget } : {}),
        },
      }
    }
    const profile = profiles.find(snapshot.targetId)
    if (!profile) return undefined
    // Execute against frozen Harness Snapshot fields instead of drifting with live edits (#201).
    const frozenTools = snapshot.tools
      ? snapshot.tools.filter((tool): tool is NonNullable<typeof profile.tools>[number] => typeof tool === 'string')
      : undefined
    return {
      profile: {
        ...profile,
        ...(snapshot.instructions !== undefined ? { instructions: snapshot.instructions } : {}),
        ...(frozenTools !== undefined ? { tools: frozenTools } : {}),
        ...(snapshot.skillIds !== undefined ? { skillIds: [...snapshot.skillIds] } : {}),
        ...(snapshot.extensionIds !== undefined ? { extensionIds: [...snapshot.extensionIds] } : {}),
        ...(snapshot.mcpServers !== undefined ? { mcpServers: [...snapshot.mcpServers] } : {}),
      },
    }
  })
  await evals.resumePendingRuns()
  const notificationBroker = createNotificationBroker()
  const server = fastify({ logger: options.logger ?? true })
  const automations = await manageAutomations(preferences, {
    async dispatch(item, runId) {
      const workspace = workspaces.list().find(entry => entry.id === item.workspace)
      if (!workspace) return 'workspace-unavailable'
      const profile = profiles.find(item.profileId ?? DEFAULT_PROFILE_ID)
      if (!profile) return 'profile-unavailable'
      const session = await pi.create(workspace, profile, undefined, undefined, runId)
      const conversation = await pi.find(session.id)
      if (!conversation || await pi.send(conversation, item.prompt, runId, 'automation') !== 'accepted') return 'dispatch-failed'
    },
    evidence: pi.automationEvidence,
    visible: async id => Boolean(await pi.find(id)),
    logError: error => server.log.error(error),
    onRunFinished(run) {
      const kind = run.status === 'succeeded'
        ? 'automation_succeeded'
        : run.status === 'failed'
          ? 'automation_failed'
          : 'automation_interrupted'
      const durationMs = run.startedAt && run.endedAt ? Math.max(0, run.endedAt - run.startedAt) : undefined
      notificationBroker.publish(buildNotificationEvent({
        dedupeKey: `automation:${run.id}:${kind}`,
        kind,
        title: run.name,
        summary: run.name,
        sessionId: run.sessionId,
        automationId: run.automationId,
        automationRunId: run.id,
        targetPage: 'automations',
        durationMs,
        reason: run.reason,
      }))
    },
  })
  pi.setAutomationsController(automations)
  const stopNotificationWatch = await pi.watchNotifications(
    event => { notificationBroker.publish(event) },
    () => {},
  )
  const streams = new Map<() => void, number | undefined>()
  const dev = options.dev ?? false

server.addHook('onRequest', async (request, reply) => {
  const host = request.headers.host ?? ''
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return reply.code(403).send({ error: 'Local host required' })
  const origin = request.headers.origin
  if (origin && origin !== `http://${host}`) return reply.code(403).send({ error: 'Origin rejected' })
  const pathname = request.url.split('?', 1)[0] ?? '/'
  if (authToken) {
    if (request.method === 'GET' && !pathname.startsWith('/api/')) {
      const parsed = new URL(request.url, 'http://127.0.0.1')
      if (parsed.searchParams.has('token')) {
        const supplied = parsed.searchParams.get('token') ?? undefined
        if (!tokenMatches(supplied, authToken)) {
          return reply.code(401).send({ error: 'Invalid host token' })
        }
        parsed.searchParams.delete('token')
        const query = parsed.searchParams.toString()
        const target = query ? `${parsed.pathname}?${query}` : parsed.pathname
        reply.header('Set-Cookie', `${HOST_TOKEN_COOKIE}=${authToken}; Path=/; HttpOnly; SameSite=Strict`)
        reply.header('Cache-Control', 'no-store')
        return reply.code(302).header('Location', target).send()
      }
    }
    if (pathname.startsWith('/api/')) {
      const authHeader = request.headers.authorization
      const bearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : undefined
      const cookieToken = readCookie(request.headers.cookie, HOST_TOKEN_COOKIE)
      if (!tokenMatches(bearer, authToken) && !tokenMatches(cookieToken, authToken)) {
        return reply.code(401).send({ error: 'Unauthorized' })
      }
    }
  }
  if (request.method === 'POST' && pathname.startsWith('/api/') &&
      request.headers['content-type']?.split(';')[0] !== 'application/json') {
    return reply.code(415).send({ error: 'JSON required' })
  }
})
server.setErrorHandler((error, request, reply) => {
  if (error instanceof ToolApprovalError) return reply.code(error.status).send({ error: error.message })
  if (error instanceof UserQuestionError) return reply.code(error.status).send({ error: error.message })
  if (error instanceof z.ZodError) return reply.code(400).send({ error: error.issues[0]?.message ?? 'Invalid request' })
  if (error instanceof GitWorktreeError) return reply.code(error.statusCode).send({ error: error.message, code: error.code })
  if (error instanceof SessionForkError) return reply.code(error.statusCode).send({ error: error.message })
  const code = typeof error === 'object' && error !== null && 'statusCode' in error ? Number(error.statusCode) : 500
  if (code >= 400 && code < 500) return reply.code(code).send({ error: 'Invalid request' })
  request.log.error(error)
  return reply.code(500).send({ error: 'The workspace host could not complete the request' })
})
const busyInput = z.enum(['steer', 'followUp'])
const retryPolicyInput = z.object({
  enabled: z.boolean(),
  maxRetries: z.number().int().min(0).max(20),
  baseDelayMs: z.number().int().min(100).max(60_000),
  maxDelayMs: z.number().int().min(100).max(300_000),
  requestTimeoutMs: z.number().int().min(1_000).max(600_000).nullable(),
}).refine(policy => policy.maxDelayMs >= policy.baseDelayMs, {
  message: 'Maximum backoff must be greater than or equal to initial backoff.',
})
const guardrailPolicyInput = z.object({
  mode: z.enum(['autonomous', 'audit', 'strict']),
  toolApprovalMode: z.enum(TOOL_APPROVAL_MODES).optional(),
  doomLoopSteerThreshold: z.number().int().min(1).max(20),
  doomLoopTerminateThreshold: z.number().int().min(2).max(30),
  maxOutputSelfHeals: z.number().int().min(0).max(5),
  disabledRules: z.array(z.string().trim().min(1).max(64)).max(32),
}).refine(policy => policy.doomLoopTerminateThreshold >= policy.doomLoopSteerThreshold, {
  message: 'Terminate threshold must be greater than or equal to steer threshold.',
})
const sandboxPath = z.string().trim().min(1).max(4096)
  .refine(value => !/[\0\r\n]/.test(value), 'Path must not contain control characters.')
  .refine(value => value.startsWith('/') || value === '~' || value.startsWith('~/'), 'Sandbox paths must be absolute or start with ~/.')
const sandboxScopeOverrideInput = z.object({
  enabled: z.boolean().optional(),
  filesystemMode: z.enum(SANDBOX_FILESYSTEM_MODES).optional(),
  networkMode: z.enum(SANDBOX_NETWORK_MODES).optional(),
  gitCredentials: z.enum(SANDBOX_GIT_CREDENTIALS_MODES).optional(),
  extraReadPaths: z.array(sandboxPath).max(32).optional(),
  extraWritePaths: z.array(sandboxPath).max(32).optional(),
}) satisfies z.ZodType<SandboxScopeOverride>
const sandboxScopeKey = z.string().trim().min(1).max(128)
const sandboxPolicyInput = z.object({
  enabled: z.boolean(),
  backend: z.enum(SANDBOX_BACKENDS),
  filesystemMode: z.enum(SANDBOX_FILESYSTEM_MODES),
  networkMode: z.enum(SANDBOX_NETWORK_MODES),
  gitCredentials: z.enum(SANDBOX_GIT_CREDENTIALS_MODES).optional().default('off'),
  extraReadPaths: z.array(sandboxPath).max(32),
  extraWritePaths: z.array(sandboxPath).max(32),
  sanitizeEnv: z.boolean(),
  workspaceOverrides: z.record(sandboxScopeKey, sandboxScopeOverrideInput),
  profileOverrides: z.record(sandboxScopeKey, sandboxScopeOverrideInput),
})
const telemetryInput = z.object({
  otlpEnabled: z.boolean(),
  otlpEndpoint: z.string().trim().max(500).refine(
    value => !value || /^https?:\/\/.+/i.test(value),
    'OTLP endpoint must be an http:// or https:// URL.',
  ),
  serviceName: z.string().trim().min(1).max(120),
  headers: z.record(z.string().trim().min(1).max(120), z.string().max(1_000)).nullable().optional(),
})
server.get('/api/health', async (_request, reply) => {
  reply.header('Cache-Control', 'no-store')
  return { ok: true }
})
server.get('/api/settings', async () => {
  const sandboxPolicy = normalizeSandboxPolicy(preferences.read().sandboxPolicy)
  return {
    ...await pi.settings(), defaultWorkspace: workspaces.currentDefault().id, canChooseWorkspaceFolder, busyEnter: preferences.read().busyEnter ?? 'followUp',
    turnLimits: preferences.read().turnLimits ?? { chat: null, team: null },
    retryPolicy: { ...DEFAULT_RETRY_POLICY, ...preferences.read().retryPolicy },
    guardrailPolicy: { ...DEFAULT_GUARDRAIL_POLICY, ...preferences.read().guardrailPolicy },
    sandboxPolicy,
    sandboxStatus: await pi.osSandbox.status(sandboxPolicy.backend),
    telemetry: publicTelemetrySettings(preferences.read().telemetry),
    notifications: normalizeNotificationSettings(preferences.read().notifications),
    keepAwake: normalizeKeepAwakeSettings(preferences.read().keepAwake),
    hostPlatform: process.platform,
    stageRouting: await models.stageRoutingSettings(),
  }
})
server.get('/api/settings/sandbox', async (_request, reply) => {
  reply.header('Cache-Control', 'no-store')
  const policy = normalizeSandboxPolicy(preferences.read().sandboxPolicy)
  return { policy, status: await pi.osSandbox.status(policy.backend) }
})
server.post('/api/settings/sandbox', async request => {
  const input = sandboxPolicyInput.parse(request.body)
  const policy = await preferences.update(draft => {
    draft.sandboxPolicy = normalizeSandboxPolicy(input)
    return draft.sandboxPolicy
  })
  return { policy, status: await pi.osSandbox.status(policy.backend) }
})
server.post('/api/settings/sandbox/test', async request => {
  const candidate = request.body && typeof request.body === 'object' && Object.keys(request.body).length > 0
    ? normalizeSandboxPolicy(sandboxPolicyInput.parse(request.body))
    : normalizeSandboxPolicy(preferences.read().sandboxPolicy)
  return pi.osSandbox.runSelfTest(candidate)
})
const sandboxScopedOverrideBody = z.object({ override: sandboxScopeOverrideInput.nullable() })
server.post('/api/settings/sandbox/workspace/:id', async (request, reply) => {
  const { id } = z.object({ id: sandboxScopeKey }).parse(request.params)
  if (!workspaces.list().some(item => item.id === id)) {
    return reply.code(404).send({ error: 'Workspace not found.' })
  }
  const { override } = sandboxScopedOverrideBody.parse(request.body)
  let updated!: SandboxPolicy
  await preferences.update(draft => {
    const current = normalizeSandboxPolicy(draft.sandboxPolicy)
    const nextOverrides = { ...current.workspaceOverrides }
    if (override) nextOverrides[id] = override
    else delete nextOverrides[id]
    updated = normalizeSandboxPolicy({ ...current, workspaceOverrides: nextOverrides })
    draft.sandboxPolicy = updated
  })
  return { policy: updated, status: await pi.osSandbox.status(updated.backend) }
})
server.post('/api/settings/sandbox/profile/:id', async (request, reply) => {
  const { id } = z.object({ id: sandboxScopeKey }).parse(request.params)
  const { override } = sandboxScopedOverrideBody.parse(request.body)
  const updated = await preferences.update(draft => {
    if (id !== DEFAULT_PROFILE_ID && !draft.profiles?.some(profile => profile.id === id)) return
    const current = normalizeSandboxPolicy(draft.sandboxPolicy)
    const nextOverrides = { ...current.profileOverrides }
    if (override) nextOverrides[id] = override
    else delete nextOverrides[id]
    draft.sandboxPolicy = normalizeSandboxPolicy({ ...current, profileOverrides: nextOverrides })
    return draft.sandboxPolicy
  })
  if (!updated) return reply.code(404).send({ error: 'Profile not found.' })
  return { policy: updated, status: await pi.osSandbox.status(updated.backend) }
})
server.post('/api/settings/busy-enter', async request => {
  const { mode } = z.object({ mode: busyInput }).parse(request.body)
  await preferences.update(draft => { draft.busyEnter = mode })
  return { mode }
})
const turnLimit = z.number().int().positive().nullable()
server.post('/api/settings/turn-limits', async request => {
  const limits = z.object({ chat: turnLimit, team: turnLimit }).parse(request.body)
  await preferences.update(draft => { draft.turnLimits = limits })
  return limits
})
server.post('/api/settings/retry-policy', async request => {
  const policy = retryPolicyInput.parse(request.body)
  await preferences.update(draft => { draft.retryPolicy = policy })
  return policy
})
server.post('/api/settings/guardrail-policy', async request => {
  const parsed = guardrailPolicyInput.parse(request.body)
  let saved = {
    ...parsed,
    toolApprovalMode: parsed.toolApprovalMode
      ?? preferences.read().guardrailPolicy?.toolApprovalMode
      ?? DEFAULT_TOOL_APPROVAL_MODE,
  }
  await preferences.update(draft => {
    saved = {
      ...parsed,
      toolApprovalMode: parsed.toolApprovalMode
        ?? draft.guardrailPolicy?.toolApprovalMode
        ?? DEFAULT_TOOL_APPROVAL_MODE,
    }
    draft.guardrailPolicy = saved
  })
  return saved
})
const notificationSettingsInput = z.object({
  enabled: z.boolean(),
  taskCompletion: z.boolean(),
  needsAttention: z.boolean(),
  automation: z.boolean(),
  notifyWhenForeground: z.boolean(),
  sound: z.boolean(),
})
server.get('/api/settings/notifications', async (_request, reply) => {
  reply.header('Cache-Control', 'no-store')
  return normalizeNotificationSettings(preferences.read().notifications)
})
server.post('/api/settings/notifications', async request => {
  const parsed = normalizeNotificationSettings(notificationSettingsInput.parse(request.body))
  await preferences.update(draft => { draft.notifications = parsed })
  return parsed
})
const keepAwakeSettingsInput = z.object({
  enabled: z.boolean(),
})
server.get('/api/settings/keep-awake', async (_request, reply) => {
  reply.header('Cache-Control', 'no-store')
  return normalizeKeepAwakeSettings(preferences.read().keepAwake)
})
server.post('/api/settings/keep-awake', async request => {
  const parsed = normalizeKeepAwakeSettings(keepAwakeSettingsInput.parse(request.body))
  await preferences.update(draft => { draft.keepAwake = parsed })
  return parsed
})
server.post('/api/settings/telemetry', async request => {
  const body = telemetryInput.parse(request.body)
  await preferences.update(draft => {
    const existingHeaders = draft.telemetry?.headers
    const headers = body.headers === undefined ? existingHeaders : (body.headers ?? undefined)
    draft.telemetry = {
      otlpEnabled: body.otlpEnabled,
      otlpEndpoint: body.otlpEndpoint,
      serviceName: body.serviceName,
      ...(headers && Object.keys(headers).length ? { headers } : {}),
    }
  })
  return publicTelemetrySettings(preferences.read().telemetry)
})
const resourceRegistry = manageResourceRegistry({
  store: preferences,
  skillDiscovery,
  commands,
  mcp: pi.mcp,
  extensions: pi.extensions,
  profiles,
  teams,
})
registerControl(server, { workspaces, models, mcp: pi.mcp, memory: pi.memory, extensions: pi.extensions, externalAgents: pi.externalAgents, automations, profiles, teams, skillDiscovery, resourceRegistry })
registerEvals(server, {
  evals, governanceLog: pi.governanceLog, preferences, workspaces, profiles, teams, models,
  feedbackCandidates: pi.feedbackCandidates,
  extractCaseFromSession: pi.extractCaseFromSession,
})
server.get('/api/workspaces/:id/git', async (request, reply) => {
  const { id: workspaceId } = z.object({ id: z.string().min(1).max(128) }).parse(request.params)
  const workspace = workspaces.list().find(item => item.id === workspaceId)
  if (!workspace) return reply.code(404).send({ error: 'Workspace not found' })
  reply.header('Cache-Control', 'no-store')
  return pi.workspaceGit(workspace)
})
const WORKSPACE_FILE_SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', '.next', 'target', '.turbo', '.cache',
  'build', 'coverage', '.venv', '__pycache__', '.pi-harness',
])
async function listWorkspaceFiles(rootPath: string, query: string, limit: number): Promise<string[]> {
  let realRoot: string
  try { realRoot = await realpath(rootPath) }
  catch { return [] }
  const needle = query.trim().toLowerCase()
  const maxDepth = 6
  const maxScanned = 2_500
  const matches: Array<{ path: string; score: number }> = []
  const queue: Array<{ abs: string; rel: string; depth: number }> = [{ abs: realRoot, rel: '', depth: 0 }]
  let scanned = 0
  while (queue.length > 0 && scanned < maxScanned) {
    const current = queue.shift()!
    let entries
    try { entries = await readdir(current.abs, { withFileTypes: true }) }
    catch { continue }
    for (const entry of entries) {
      if (scanned >= maxScanned) break
      scanned += 1
      const name = entry.name
      if (entry.isDirectory()) {
        if (WORKSPACE_FILE_SKIP_DIRS.has(name) || current.depth >= maxDepth) continue
        queue.push({ abs: join(current.abs, name), rel: current.rel ? `${current.rel}/${name}` : name, depth: current.depth + 1 })
        continue
      }
      const absPath = join(current.abs, name)
      if (entry.isSymbolicLink()) {
        try {
          const target = await realpath(absPath)
          if (!target.startsWith(realRoot + sep) || !(await stat(target)).isFile()) continue
        } catch {
          continue
        }
      } else if (!entry.isFile()) {
        continue
      }
      const rel = current.rel ? `${current.rel}/${name}` : name
      if (!needle) {
        matches.push({ path: rel, score: 0 })
        if (matches.length >= limit * 4) break
        continue
      }
      const lowerRel = rel.toLowerCase()
      const lowerName = name.toLowerCase()
      let score = -1
      if (lowerName === needle || lowerRel === needle) score = 0
      else if (lowerName.startsWith(needle)) score = 1
      else if (lowerRel.startsWith(needle)) score = 2
      else if (lowerName.includes(needle)) score = 3
      else if (lowerRel.includes(needle)) score = 4
      if (score >= 0) matches.push({ path: rel, score })
    }
    if (!needle && matches.length >= limit * 4) break
  }
  matches.sort((a, b) => a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path))
  return matches.slice(0, limit).map(item => item.path)
}
const WORKSPACE_TREE_SKIP = new Set(['.git', 'node_modules', '.DS_Store'])
const WORKSPACE_TREE_MAX_ENTRIES = 200
const WORKSPACE_PREVIEW_MAX_BYTES = 128 * 1024
const WORKSPACE_BINARY_PROBE_BYTES = 8 * 1024

type WorkspacePathResolution =
  | { ok: true; realRoot: string; realTarget: string; relPath: string }
  | { ok: false; status: 400 | 404; error: string }

async function resolveWorkspaceBoundedPath(rootPath: string, rawPath: string): Promise<WorkspacePathResolution> {
  if (/[\0\\]/.test(rawPath) || rawPath.startsWith('/') || /(?:^|\/)\.\.(?:\/|$)/.test(rawPath)) {
    return { ok: false, status: 400, error: 'Invalid workspace path' }
  }
  const normalized = rawPath.replace(/^\/+|\/+$/g, '')
  let realRoot: string
  try { realRoot = await realpath(rootPath) }
  catch { return { ok: false, status: 404, error: 'Workspace directory not found' } }
  const candidate = normalized ? resolve(realRoot, normalized) : realRoot
  if (candidate !== realRoot && !candidate.startsWith(realRoot + sep)) {
    return { ok: false, status: 400, error: 'Path escapes workspace root' }
  }
  let realTarget: string
  try {
    realTarget = await realpath(candidate)
  } catch (cause) {
    const code = cause && typeof cause === 'object' && 'code' in cause ? (cause as { code?: string }).code : undefined
    if (code === 'ENOENT' || code === 'ENOTDIR') return { ok: false, status: 404, error: 'Path not found' }
    return { ok: false, status: 400, error: 'Invalid workspace path' }
  }
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + sep)) {
    return { ok: false, status: 400, error: 'Path escapes workspace root' }
  }
  return { ok: true, realRoot, realTarget, relPath: normalized }
}

function workspacePreviewFormat(fileName: string): WorkspaceFilePreviewFormat {
  const ext = extname(fileName).slice(1).toLowerCase()
  if (ext === 'md' || ext === 'markdown' || ext === 'mdx') return 'markdown'
  if (ext === 'html' || ext === 'htm') return 'html'
  if (ext === 'svg') return 'svg'
  return 'text'
}

server.get('/api/workspaces/:id/files', async (request, reply) => {
  const { id: workspaceId } = z.object({ id: z.string().min(1).max(128) }).parse(request.params)
  const { q = '', limit = 20 } = z.object({
    q: z.string().max(256).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  }).parse(request.query ?? {})
  if (/[\0\\]/.test(q) || q.startsWith('/') || /(?:^|\/)\.\.(?:\/|$)/.test(q)) {
    return reply.code(400).send({ error: 'Invalid file query' })
  }
  const workspace = workspaces.list().find(item => item.id === workspaceId)
  if (!workspace) return reply.code(404).send({ error: 'Workspace not found' })
  reply.header('Cache-Control', 'no-store')
  return { files: await listWorkspaceFiles(workspace.path, q, limit) }
})
server.get('/api/workspaces/:id/tree', async (request, reply): Promise<WorkspaceTreeResponse | FastifyReply> => {
  const { id: workspaceId } = z.object({ id: z.string().min(1).max(128) }).parse(request.params)
  const { path: rawPath = '' } = z.object({ path: z.string().max(1024).optional() }).parse(request.query ?? {})
  const workspace = workspaces.list().find(item => item.id === workspaceId)
  if (!workspace) return reply.code(404).send({ error: 'Workspace not found' })
  const resolved = await resolveWorkspaceBoundedPath(workspace.path, rawPath)
  if (!resolved.ok) return reply.code(resolved.status).send({ error: resolved.error })
  let targetStat
  try { targetStat = await stat(resolved.realTarget) }
  catch { return reply.code(404).send({ error: 'Directory not found' }) }
  if (!targetStat.isDirectory()) return reply.code(400).send({ error: 'Path is not a directory' })
  let dirEntries
  try { dirEntries = await readdir(resolved.realTarget, { withFileTypes: true }) }
  catch { return reply.code(400).send({ error: 'Could not read directory' }) }
  const entries: WorkspaceTreeEntry[] = []
  for (const entry of dirEntries) {
    if (WORKSPACE_TREE_SKIP.has(entry.name)) continue
    const absPath = join(resolved.realTarget, entry.name)
    const relPath = resolved.relPath ? `${resolved.relPath}/${entry.name}` : entry.name
    if (entry.isSymbolicLink()) {
      try {
        const realEntry = await realpath(absPath)
        if (realEntry !== resolved.realRoot && !realEntry.startsWith(resolved.realRoot + sep)) continue
        const info = await stat(realEntry)
        if (info.isDirectory()) entries.push({ name: entry.name, path: relPath, kind: 'dir' })
        else if (info.isFile()) entries.push({ name: entry.name, path: relPath, kind: 'file', size: info.size })
      } catch {
        continue
      }
      continue
    }
    if (entry.isDirectory()) {
      entries.push({ name: entry.name, path: relPath, kind: 'dir' })
    } else if (entry.isFile()) {
      try {
        const info = await stat(absPath)
        entries.push({ name: entry.name, path: relPath, kind: 'file', size: info.size })
      } catch {
        continue
      }
    }
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name)
  })
  reply.header('Cache-Control', 'no-store')
  return { path: resolved.relPath, entries: entries.slice(0, WORKSPACE_TREE_MAX_ENTRIES) }
})
server.get('/api/workspaces/:id/file-preview', async (request, reply): Promise<WorkspaceFilePreview | FastifyReply> => {
  const { id: workspaceId } = z.object({ id: z.string().min(1).max(128) }).parse(request.params)
  const { path: rawPath } = z.object({ path: z.string().min(1).max(1024) }).parse(request.query ?? {})
  const workspace = workspaces.list().find(item => item.id === workspaceId)
  if (!workspace) return reply.code(404).send({ error: 'Workspace not found' })
  const resolved = await resolveWorkspaceBoundedPath(workspace.path, rawPath)
  if (!resolved.ok) return reply.code(resolved.status).send({ error: resolved.error })
  let info
  try { info = await stat(resolved.realTarget) }
  catch { return reply.code(404).send({ error: 'File not found' }) }
  if (!info.isFile()) return reply.code(400).send({ error: 'Path is not a file' })
  const toRead = Math.min(info.size, WORKSPACE_PREVIEW_MAX_BYTES)
  const buffer = Buffer.alloc(toRead)
  let bytesRead = 0
  if (toRead > 0) {
    const handle = await open(resolved.realTarget, 'r')
    try {
      const readResult = await handle.read(buffer, 0, toRead, 0)
      bytesRead = readResult.bytesRead
    } finally {
      await handle.close()
    }
  }
  const sample = buffer.subarray(0, Math.min(bytesRead, WORKSPACE_BINARY_PROBE_BYTES))
  const binary = sample.includes(0)
  const name = basename(resolved.realTarget)
  const truncated = !binary && info.size > WORKSPACE_PREVIEW_MAX_BYTES
  reply.header('Cache-Control', 'no-store')
  if (binary) {
    return {
      path: resolved.relPath,
      name,
      size: info.size,
      binary: true,
      truncated: false,
      format: 'text',
    }
  }
  return {
    path: resolved.relPath,
    name,
    size: info.size,
    binary: false,
    truncated,
    content: buffer.subarray(0, bytesRead).toString('utf8'),
    format: workspacePreviewFormat(name),
  }
})
server.get('/api/workspaces/:id/location', async (request, reply) => {
  const { id: workspaceId } = z.object({ id: z.string().min(1).max(128) }).parse(request.params)
  const { path: rawPath } = z.object({ path: z.string().min(1).max(1024) }).parse(request.query ?? {})
  const workspace = workspaces.list().find(item => item.id === workspaceId)
  if (!workspace) return reply.code(404).send({ error: 'Workspace not found' })
  const resolved = await resolveWorkspaceBoundedPath(workspace.path, rawPath)
  if (!resolved.ok) return reply.code(resolved.status).send({ error: resolved.error })
  return { root: resolved.realRoot, path: resolved.realTarget }
})
server.get('/api/usage', async (request, reply) => {
  const query = z.object({
    range: z.enum(USAGE_RANGES).default('7d'),
    tzOffsetMinutes: z.coerce.number().int().min(-840).max(840).default(0),
    dimension: z.enum(USAGE_DIMENSIONS).optional(),
    filterId: z.string().trim().min(1).max(240).optional(),
  }).parse(request.query ?? {})
  const workspaceLabels = new Map(workspaces.list().map(item => [item.id, item.label]))
  const profileNames = new Map(profiles.list().map(item => [item.id, item.name]))
  const teamNames = new Map(teams.list().map(item => [item.id, item.name]))
  const report = await pi.usageReport({
    range: query.range,
    tzOffsetMinutes: query.tzOffsetMinutes,
    filterDimension: query.dimension,
    filterId: query.filterId,
    workspaceLabels,
    profileNames,
    teamNames,
  })
  reply.header('Cache-Control', 'no-store')
  return report
})
server.get('/api/workspaces/:id/cost-report', async (request, reply) => {
  const { id: workspaceId } = z.object({ id: z.string().min(1).max(128) }).parse(request.params)
  const query = z.object({
    scope: z.enum(['workspace', 'session', 'sessions']).optional(),
    sessionId: z.coerce.number().int().positive().optional(),
    sessionIds: z.string().max(1_000).optional(),
    persist: z.enum(['true', 'false']).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }).parse(request.query ?? {})
  const workspace = workspaces.list().find(item => item.id === workspaceId)
  if (!workspace) return reply.code(404).send({ error: 'Workspace not found' })
  const parsedSessionIds = query.sessionIds
    ? query.sessionIds.split(',').map(part => Number(part.trim())).filter(n => Number.isInteger(n) && n > 0)
    : undefined
  const report = await pi.projectCostReport(workspace.id, {
    scope: parsedSessionIds?.length ? 'sessions' : (query.scope ?? (query.sessionId !== undefined ? 'session' : 'workspace')),
    sessionId: query.sessionId,
    sessionIds: parsedSessionIds?.length ? parsedSessionIds : undefined,
    persist: query.persist !== 'false',
    limitSessions: query.limit,
  })
  if (!report) return reply.code(404).send({ error: 'Workspace not found' })
  reply.header('Cache-Control', 'no-store')
  return report
})
server.get('/api/desktop/activity', async (_request, reply): Promise<DesktopActivity> => {
  reply.header('Cache-Control', 'no-store')
  const runtime = await pi.desktopActivity()
  const activeAutomations = automations.activeRuns()
  const items = [
    ...runtime.items,
    ...activeAutomations.map(run => ({
      kind: 'automation' as const,
      label: run.name,
      ...(run.sessionId !== undefined ? { sessionId: run.sessionId } : {}),
    })),
  ]
  const runningAutomations = activeAutomations.length
  const total = runtime.runningSessions
    + runtime.queuedInputs
    + runtime.pendingApprovals
    + runtime.pendingQuestions
    + runningAutomations
    + runtime.runningDelegations
    + runtime.runningEvals
  return {
    busy: total > 0,
    runningSessions: runtime.runningSessions,
    queuedInputs: runtime.queuedInputs,
    pendingApprovals: runtime.pendingApprovals,
    pendingQuestions: runtime.pendingQuestions,
    runningAutomations,
    runningDelegations: runtime.runningDelegations,
    runningEvals: runtime.runningEvals,
    total,
    items,
  }
})
server.get('/api/sessions', async () => pi.list())
const modelChoice = z.object({ provider: z.string().min(1).max(64), modelId: z.string().min(1).max(240) })
const sessionModelChoice = modelChoice.extend({ thinkingLevel: z.enum(THINKING_LEVELS).optional() })
const sessionWorktreeInput = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('main') }),
  z.object({
    mode: z.literal('new'),
    branch: z.string().trim().min(1).max(120).optional(),
    baseBranch: z.string().trim().min(1).max(120).optional(),
  }),
  z.object({
    mode: z.literal('existing'),
    path: z.string().trim().min(1).max(4096),
  }),
]) satisfies z.ZodType<CreateSessionWorktreeInput>
server.post('/api/sessions', async (request, reply) => {
  const body = z.object({
    workspace: z.string().optional(),
    model: sessionModelChoice.optional(),
    profile: z.string().min(1).max(64).default(DEFAULT_PROFILE_ID),
    team: z.uuid().optional(),
    teamBudget: teamBudgetInput.nullable().optional(),
    worktree: sessionWorktreeInput.optional(),
    stageRouting: z.object({ enabled: z.boolean() }).optional(),
  }).parse(request.body)
  const workspace = body.workspace === undefined ? workspaces.currentDefault() : workspaces.list().find(item => item.id === body.workspace)
  if (!workspace) return reply.code(404).send({ error: 'Workspace not found' })
  if (body.model && !await models.available(body.model)) return reply.code(400).send({ error: 'This model is unavailable.' })
  if (body.teamBudget !== undefined && !body.team) {
    return reply.code(400).send({ error: 'Team budget is only available for team sessions.' })
  }
  if (body.team) {
    const team = teams.find(body.team)
    const resolved = team && teams.resolve(team)
    if (!team || !resolved) {
      return reply.code(400).send({ error: 'This team is unavailable.' })
    }
    const effectiveBudget = body.teamBudget === null ? undefined : (body.teamBudget ?? team.budget)
    return reply.code(201).send(await pi.create(workspace, resolved.leader, body.model, {
      id: team.id, name: team.name, mode: team.mode, workflow: team.workflow, leader: resolved.leader, members: resolved.members,
      ...(effectiveBudget ? { budget: effectiveBudget } : {}),
    }, undefined, body.worktree))
  }
  const profile = profiles.find(body.profile)
  if (!profile) {
    return reply.code(400).send({ error: 'This profile is unavailable.' })
  }
  if (body.stageRouting?.enabled) {
    const resolved = await models.resolveStageRouting(profile)
    if (!resolved.enabled) {
      return reply.code(400).send({ error: 'Choose planner and executor models in Settings → Models → Orchestration.' })
    }
  }
  return reply.code(201).send(await pi.create(workspace, profile, body.model, undefined, undefined, body.worktree, body.stageRouting))
})

const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const params = z.object({ id })
const input = z.object({ text: z.string().trim().min(1).max(64_000), requestId: z.uuid(), whenBusy: busyInput.optional() })
const upload = z.object({
  name: z.string().min(1).max(255).refine(name => !/[\\/\p{Cc}]/u.test(name) && name !== '.' && name !== '..', 'Invalid attachment name'),
  data: z.base64().max(Math.ceil(MAX_CHAT_FILE_BYTES / 3) * 4),
})
const attachments = z.object({ files: z.array(upload).max(MAX_CHAT_FILES).optional() }).superRefine(({ files }, ctx) => {
  if (files?.some(file => Buffer.from(file.data, 'base64').toString('base64') !== file.data)) {
    ctx.addIssue({ code: 'custom', message: 'Invalid attachment data' })
  }
  if (files && files.reduce((sum, file) => sum + Buffer.byteLength(file.data, 'base64'), 0) > MAX_CHAT_FILE_BYTES) {
    ctx.addIssue({ code: 'custom', message: 'Attachments can be up to 10 MiB total.' })
  }
})
const messageInput = attachments.safeExtend(input.shape)
const fileParams = params.extend({ file: z.string().regex(/^(?:input-[1-9]\d{0,15}-\d{1,6}|output-[1-9]\d{0,15})$/) })

function sendFileDownload(reply: FastifyReply, file: { name: string; body: unknown }) {
  return reply.type('application/octet-stream')
    .header('Content-Disposition', contentDisposition(file.name))
    .header('X-Content-Type-Options', 'nosniff')
    .header('Cache-Control', 'no-store')
    .send(file.body)
}

server.get('/api/artifacts', async () => pi.artifacts())
server.get('/api/artifacts/:id', async (request, reply) => {
  const artifact = await pi.artifact(params.parse(request.params).id)
  return artifact ?? reply.code(404).send({ error: 'Artifact not found' })
})
server.get('/api/artifacts/:id/image', async (request, reply) => {
  const image = await pi.artifactImage(params.parse(request.params).id)
  if (!image) return reply.code(404).send({ error: 'Image unavailable' })
  return reply.type(image.mime).header('X-Content-Type-Options', 'nosniff')
    .header('Cache-Control', 'no-store').send(image.bytes)
})
server.get('/api/artifacts/:id/download', async (request, reply) => {
  const artifact = await pi.artifactDownload(params.parse(request.params).id)
  if (!artifact) return reply.code(404).send({ error: 'File is unavailable for download' })
  return sendFileDownload(reply, artifact)
})
server.get('/api/artifacts/:id/location', async (request, reply) => {
  const location = await pi.artifactLocation(params.parse(request.params).id)
  if (!location) return reply.code(404).send({ error: 'File is unavailable to open in Finder' })
  return reply.header('Cache-Control', 'no-store').send(location)
})
server.get('/api/sessions/:id/files', async (request, reply) => {
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Chat not found' })
  return reply.header('Cache-Control', 'no-store').send(await pi.chatFiles(conversation.id))
})
server.get('/api/sessions/:id/files/:file', async (request, reply) => {
  const { id: sessionId, file } = fileParams.parse(request.params)
  const [, entry, index] = file.split('-')
  const conversation = await pi.find(sessionId)
  const preview = conversation && Number.isSafeInteger(Number(entry)) &&
    await pi.chatFile(conversation.id, Number(entry), index === undefined ? undefined : Number(index))
  if (!preview) return reply.code(404).send({ error: 'File record not found' })
  return reply.header('Cache-Control', 'no-store').send(preview)
})
server.get('/api/sessions/:id/files/:file/download', async (request, reply) => {
  const { id: sessionId, file } = fileParams.parse(request.params)
  const [, entry, index] = file.split('-')
  const conversation = await pi.find(sessionId)
  const download = conversation && Number.isSafeInteger(Number(entry)) &&
    await pi.chatFileDownload(conversation.id, Number(entry), index === undefined ? undefined : Number(index))
  if (!download) return reply.code(404).send({ error: 'File is unavailable for download' })
  return sendFileDownload(reply, download)
})
server.get('/api/sessions/:id/files/:file/location', async (request, reply) => {
  const { id: sessionId, file } = fileParams.parse(request.params)
  const [, entry, index] = file.split('-')
  const conversation = await pi.find(sessionId)
  const location = conversation && Number.isSafeInteger(Number(entry)) &&
    await pi.chatFileLocation(conversation.id, Number(entry), index === undefined ? undefined : Number(index))
  if (!location) return reply.code(404).send({ error: 'File is unavailable to open in Finder' })
  return reply.header('Cache-Control', 'no-store').send(location)
})
server.get('/api/sessions/:id/git', async (request, reply) => {
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  reply.header('Cache-Control', 'no-store')
  return pi.sessionGit(conversation)
})
server.post('/api/sessions/:id/git/push', async (request, reply) => {
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  const body = z.object({ allowMain: z.boolean().optional() }).parse(request.body ?? {})
  return pi.pushSessionGit(conversation, body)
})
server.post('/api/sessions/:id/worktree/remove', async (request, reply) => {
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  const body = z.object({ force: z.boolean().optional() }).parse(request.body ?? {})
  return pi.removeSessionWorktree(conversation, body)
})
server.post('/api/sessions/:id/delete', async (request, reply) => {
  const sessionId = params.parse(request.params).id
  const conversation = await pi.find(sessionId)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  const body = z.object({
    removeWorktree: z.boolean().optional(),
    forceRemoveWorktree: z.boolean().optional(),
  }).parse(request.body ?? {})
  const outcome = await pi.remove(conversation, body)
  for (const [close, watched] of streams) if (watched === sessionId) close()
  await pi.stop(conversation).catch(error => request.log.error(error))
  return outcome
})

server.post('/api/sessions/:id/pin', async (request, reply) => {
  const body: SessionPinUpdate = z.object({ pinned: z.boolean() }).parse(request.body)
  const conversation = await pi.find(params.parse(request.params).id)
  const result = conversation && await pi.setPinned(conversation, body.pinned)
  return result ?? reply.code(404).send({ error: 'Session not found' })
})

server.post('/api/sessions/:id/rename', async (request, reply) => {
  const body: SessionRename = z.object({ title: z.string().trim().min(1).max(120) }).parse(request.body)
  const conversation = await pi.find(params.parse(request.params).id)
  const result = conversation && await pi.renameSession(conversation, body.title)
  return result ?? reply.code(404).send({ error: 'Session not found' })
})

server.post('/api/sessions/:id/fork', async (request, reply) => {
  const body: SessionForkInput = z.object({ messageId: z.string().regex(/^[1-9]\d*:(?:0|[1-9]\d*)$/) }).parse(request.body)
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  return reply.code(201).send(await pi.fork(conversation, body.messageId))
})

server.post('/api/sessions/:id/branch-send', async (request, reply) => {
  const body: SessionBranchSendInput = z.object({
    beforeMessageId: z.string().regex(/^[1-9]\d*:(?:0|[1-9]\d*)$/),
    text: z.string().trim().min(1).max(64_000),
    requestId: z.uuid(),
    preserveFiles: z.boolean().optional(),
  }).parse(request.body)
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  return reply.code(201).send(await pi.branchAndSend(conversation, body))
})

const userQuestionAnswerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('single_select'),
    optionId: z.string().max(120).optional(),
    label: z.string().max(400).optional(),
    customText: z.string().max(4000).optional(),
  }),
  z.object({
    kind: z.literal('multi_select'),
    optionIds: z.array(z.string().max(120)).max(20),
    labels: z.array(z.string().max(400)).max(20),
    customText: z.string().max(4000).optional(),
  }),
  z.object({
    kind: z.literal('text'),
    text: z.string().max(8000),
  }),
  z.object({
    kind: z.literal('confirm'),
    confirmed: z.boolean(),
    reason: z.string().max(2000).optional(),
  }),
])
const userQuestionReplySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('submit'),
    answers: z.record(z.string().min(1).max(120), userQuestionAnswerSchema),
    note: z.string().max(2000).optional(),
  }),
  z.object({
    action: z.literal('cancel'),
    reason: z.string().max(2000).optional(),
  }),
])
server.post('/api/sessions/:id/questions/:questionId/reply', async (request, reply) => {
  const { id, questionId } = params.extend({ questionId: z.string().min(1).max(200) }).parse(request.params)
  const body = userQuestionReplySchema.parse(request.body)
  const conversation = await pi.find(id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  return pi.answerUserQuestion(conversation, questionId, body)
})

const toolApprovalDecisionSchema = z.object({
  action: z.enum(['approve', 'deny']),
  note: z.string().max(1000).optional(),
})
server.post('/api/sessions/:id/approvals/:approvalId', async (request, reply) => {
  const { id, approvalId } = params.extend({ approvalId: z.string().min(1).max(200) }).parse(request.params)
  const body = toolApprovalDecisionSchema.parse(request.body)
  const conversation = await pi.find(id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  return pi.decideToolApproval(conversation, approvalId, body)
})

const feedbackVote = z.object({ vote: z.enum(['up', 'down']).nullable() })
server.route({
  method: ['GET', 'POST'], url: '/api/sessions/:id/messages/:messageId/feedback',
  async handler(request, reply) {
    const { id: sessionId, messageId } = params.extend({ messageId: z.string().regex(/^[1-9]\d*:(?:0|[1-9]\d*)$/) }).parse(request.params)
    const [entryId, index] = messageId.split(':').map(Number)
    if (!Number.isSafeInteger(entryId) || !Number.isSafeInteger(index)) return reply.code(404).send({ error: 'Reply not found' })
    const body: ReplyFeedbackUpdate | undefined = request.method === 'POST' ? feedbackVote.parse(request.body) : undefined
    const conversation = await pi.find(sessionId)
    const result = conversation && await pi.feedback(conversation, entryId, index, body?.vote)
    reply.header('Cache-Control', 'no-store')
    return result ?? reply.code(404).send({ error: 'Reply not found' })
  },
})

server.post('/api/sessions/:id/model', async (request, reply) => {
  const choice = sessionModelChoice.parse(request.body)
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  if (!await models.available(choice)) return reply.code(400).send({ error: 'This model is unavailable.' })
  const session = await pi.setModel(conversation, choice)
  return session ?? reply.code(409).send({ error: 'Wait for the current response to finish before changing models.' })
})
server.post('/api/sessions/:id/stage-routing', async (request, reply) => {
  const { enabled } = z.object({ enabled: z.boolean() }).parse(request.body)
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  const result = await pi.setStageRouting(conversation, enabled)
  if (!result) return reply.code(404).send({ error: 'Session not found' })
  if (result === 'unsupported') return reply.code(400).send({ error: 'Stage routing is unavailable for teams.' })
  if (result === 'busy') return reply.code(409).send({ error: 'Wait for the current response to finish before changing models.' })
  if (result === 'not-ready') return reply.code(400).send({ error: 'Choose planner and executor models in Settings → Models → Orchestration.' })
  return result
})
server.post('/api/sessions/:id/team-budget', async (request, reply) => {
  const { budget } = z.object({ budget: teamBudgetInput.nullable() }).parse(request.body)
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  const result = await pi.setTeamBudget(conversation, budget === null ? undefined : budget)
  if (!result) return reply.code(404).send({ error: 'Session not found' })
  if (result === 'unsupported') return reply.code(400).send({ error: 'Team budget is only available for team sessions.' })
  if (result === 'busy') return reply.code(409).send({ error: 'Wait for the current team run to finish before changing the budget.' })
  return result
})
server.get('/api/commands', async (request, reply) => {
  const { workspace } = z.object({ workspace: z.string() }).parse(request.query)
  const target = workspaces.list().find(item => item.id === workspace)
  if (!target) return reply.code(404).send({ error: 'Workspace not found' })
  return commands.list(target.path)
})
server.get('/api/sessions/:id/commands', async (request, reply) => {
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  const workspace = await pi.sessionWorkspace(conversation)
  if (!workspace) return reply.code(404).send({ error: 'Workspace not found' })
  return commands.list(workspace.path)
})
server.get('/api/commands/catalog', async (request, reply) => {
  const { workspace } = z.object({ workspace: z.string() }).parse(request.query)
  const target = workspaces.list().find(item => item.id === workspace)
  if (!target) return reply.code(404).send({ error: 'Workspace not found' })
  return commands.catalog(target.path)
})
server.post('/api/commands/save', async (request, reply) => {
  const { command, previous, workspace } = z.object({
    command: customCommand, previous: commandName.optional(), workspace: z.string(),
  }).parse(request.body)
  const target = workspaces.list().find(item => item.id === workspace)
  if (!target) return reply.code(404).send({ error: 'Workspace not found' })
  if (command.source === 'skill') {
    const original = commands.custom().find(item => item.name === previous)
    const sameSkill = original?.source === 'skill' && original.skillId === command.skillId
    if (!sameSkill && !(await skillDiscovery.list(target.path)).some(skill => skill.id === command.skillId)) {
      return reply.code(400).send({ error: 'Select a skill available in this workspace.' })
    }
  }
  const result = await commands.save(command, previous)
  if (result === 'missing') return reply.code(404).send({ error: 'Command not found' })
  if (result === 'conflict') return reply.code(409).send({ error: 'This command name is already in use.' })
  return command
})
server.post('/api/commands/delete', async (request, reply) => {
  const { name } = z.object({ name: commandName }).parse(request.body)
  if (!await commands.remove(name)) return reply.code(404).send({ error: 'Custom command not found' })
  return { deleted: true }
})
server.post('/api/commands/run', { bodyLimit: 16 * 1024 * 1024 }, async (request, reply) => {
  const { name, args, requestId, sessionId, whenBusy, files } = attachments.safeExtend({
    name: z.string().regex(/^(skill:)?[a-z0-9][a-z0-9_-]{0,63}$/), args: z.string().max(64_000),
    requestId: z.uuid(), sessionId: z.number().int().positive(), whenBusy: busyInput.optional(),
  }).parse(request.body)
  const conversation = await pi.find(sessionId)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  const workspace = await pi.sessionWorkspace(conversation)
  const command = await commands.resolve(name, workspace?.path)
  if (!command) return reply.code(404).send({ error: 'Unknown command: /' + name })
  const run = { name, args, outcome: 'accepted' as const }
  let prompt: string
  let handled = false
  try {
    if (command.execute) {
      const outcome = await command.execute(args, workspace?.path)
      prompt = outcome.prompt.trim()
      handled = Boolean(outcome.handled)
    } else {
      prompt = (await command.expand(args, workspace?.path)).trim()
    }
  } catch {
    return reply.code(400).send({ error: 'This command could not prepare a prompt in the current workspace.' })
  }
  if (!prompt && handled) {
    return reply.code(202).send({ accepted: true, handled: true })
  }
  if (!prompt || prompt.length > 64_000) return reply.code(400).send({ error: 'The expanded prompt must contain 1–64,000 characters.' })
  const result = await pi.send(conversation, prompt, requestId, 'chat', run, whenBusy, files)
  if (result === 'missing') return reply.code(404).send({ error: 'Session not found' })
  if (result === 'busy') return reply.code(409).send({ error: 'The team is already working on a request.' })
  return reply.code(202).send({ accepted: true })
})
server.post('/api/sessions/:id/messages', { bodyLimit: 16 * 1024 * 1024 }, async (request, reply) => {
  const body = messageInput.parse(request.body)
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  const result = await pi.send(conversation, body.text, body.requestId, 'chat', undefined, body.whenBusy, body.files)
  if (result === 'missing') return reply.code(404).send({ error: 'Session not found' })
  if (result === 'busy') return reply.code(409).send({ error: 'The team is already working on a request.' })
  return reply.code(202).send({ accepted: true })
})
server.get('/api/sessions/:id/inbox', async (request, reply) => {
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  return reply.header('Cache-Control', 'no-store').send(await pi.queue(conversation))
})
const queueAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('edit'), text: input.shape.text }),
  z.object({ action: z.literal('remove') }),
  z.object({ action: z.literal('send') }),
])
server.post('/api/sessions/:id/inbox/:item', async (request, reply) => {
  const target = params.extend({ item: id }).parse(request.params)
  const update = queueAction.parse(request.body)
  const conversation = await pi.find(target.id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  if (!await pi.changeQueuedInput(conversation, target.item, update)) {
    return reply.code(409).send({ error: 'This message is no longer waiting in the queue.' })
  }
  return { updated: true }
})
server.post('/api/sessions/:id/stop', async (request, reply) => {
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  await pi.stop(conversation)
  return { stopped: true }
})
server.get('/api/sessions/:id/history', async (request, reply) => {
  const before = z.object({ before: id }).parse(request.query).before
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  return pi.history(conversation, before)
})
server.get('/api/sessions/:id/diagnostics', async (request, reply) => {
  const sessionId = params.parse(request.params).id
  const report = await pi.diagnoseSession(sessionId)
  if (!report) return reply.code(404).send({ error: 'Session not found' })
  reply.header('Cache-Control', 'no-store')
  return report
})
server.get('/api/evals/anomalies', async (request, reply) => {
  const query = z.object({
    workspace: z.string().min(1).max(128).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  }).parse(request.query ?? {})
  reply.header('Cache-Control', 'no-store')
  return pi.listAnomalySessions(query.workspace, query.limit ?? 20)
})
server.get('/api/sessions/:id/trace', async (request, reply) => {
  const runRef = z.string().regex(/^(?:[0-9a-f-]{36}|input-[0-9]+|team-[0-9]+)$/i)
  const { run, before } = z.object({ run: runRef.optional(), before: runRef.optional() }).parse(request.query)
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  reply.header('Cache-Control', 'no-store')
  return await pi.trace(conversation, run, before) ?? reply.code(404).send({ error: 'Session not found' })
})
server.get('/api/sessions/:id/trace/export', async (request, reply) => {
  const runRef = z.string().regex(/^(?:[0-9a-f-]{36}|input-[0-9]+|team-[0-9]+)$/i)
  const { run, format } = z.object({
    run: runRef.optional(),
    format: z.enum(['jsonl', 'json']).default('jsonl'),
  }).parse(request.query)
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  const exported = await pi.traceExport(conversation, run, format)
  if (!exported) return reply.code(404).send({ error: 'Trace run not found' })
  return reply.type(exported.mime)
    .header('Content-Disposition', contentDisposition(exported.name))
    .header('X-Content-Type-Options', 'nosniff')
    .header('Cache-Control', 'no-store')
    .send(exported.body)
})
async function serveSse(
  request: FastifyRequest,
  reply: FastifyReply,
  watchedSessionId: number | undefined,
  subscribe: (send: (payload: unknown) => void, end: () => void) => Promise<() => Promise<void>>,
) {
  if (reply.raw.destroyed) return
  reply.hijack()
  const response = reply.raw
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  })
  response.flushHeaders()

  let unwatch: (() => Promise<void>) | undefined
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    clearInterval(heartbeat)
    streams.delete(close)
    response.destroy()
    void unwatch?.().catch(error => request.log.error(error))
  }
  let blocked = false
  let pending: string | undefined
  response.on('drain', () => {
    blocked = false
    const next = pending
    pending = undefined
    if (next) write(next)
  })
  const write = (data: string) => {
    if (closed) return
    if (blocked) {
      if (data.startsWith('data:')) pending = data
      return
    }
    blocked = !response.write(data)
  }
  const heartbeat = setInterval(() => write(': heartbeat\n\n'), 15_000)
  streams.set(close, watchedSessionId)
  response.on('close', close)
  try {
    const unsubscribe = await subscribe(payload => write(`data: ${JSON.stringify(payload)}\n\n`), close)
    if (closed) await unsubscribe()
    else unwatch = unsubscribe
  } catch (error) {
    request.log.error(error)
    close()
  }
}

server.get('/api/sessions/events', async (request, reply) =>
  serveSse(request, reply, undefined, (send, close) => pi.watchActivity(send, close)))

server.get('/api/notifications/events', async (request, reply) =>
  serveSse(request, reply, undefined, async send => {
    const unsubscribe = notificationBroker.subscribe(send)
    return async () => { unsubscribe() }
  }))

server.get('/api/sessions/:id/events', async (request, reply) => {
  const sessionId = params.parse(request.params).id
  const conversation = await pi.find(sessionId)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  return serveSse(request, reply, sessionId, (send, close) => pi.watch(conversation, send, close))
})

  if (dev) {
    const vitePkg = 'vite'
    const { createServer } = await import(vitePkg) as typeof import('vite')
    const vite = await createServer({
      configFile: resolve(root, 'vite.config.ts'),
      server: {
        middlewareMode: true,
        hmr: { server: server.server },
        fs: { allow: [root], deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/*.sqlite*', '**/.pi-harness/**', '**/preferences.json*', '**/mcp.json', '**/auth.json', '**/models.json'] },
      },
    })
    server.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) return reply.code(404).send({ error: 'The local Host does not recognize this API route.' })
      reply.hijack()
      vite.middlewares(request.raw, reply.raw, () => {
        reply.raw.statusCode = 404
        reply.raw.end()
      })
    })
    // HMR WebSockets must close before Fastify waits for its HTTP server to drain.
    server.addHook('preClose', () => vite.close())
  } else if (options.embeddedWeb) {
    const assets = options.embeddedWeb
    const cache = new Map<string, Buffer>()
    server.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'The local Host does not recognize this API route.' })
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return reply.code(405).send({ error: 'Method not allowed' })
      }
      const rawPath = request.url.split('?', 1)[0] ?? '/'
      let pathname: string
      try {
        pathname = decodeURIComponent(rawPath)
      } catch {
        return reply.code(400).send({ error: 'Invalid path' })
      }
      const asset = assets.get(pathname === '/' ? '/index.html' : pathname)
      if (!asset) return reply.code(404).send('Not Found')
      reply.header('ETag', asset.etag)
      reply.header('Cache-Control', asset.immutable ? 'public, max-age=31536000, immutable' : 'no-cache')
      if (request.headers['if-none-match'] === asset.etag) {
        return reply.code(304).send()
      }
      let bytes = cache.get(asset.path)
      if (!bytes) {
        bytes = await readFile(asset.path)
        cache.set(asset.path, bytes)
      }
      reply.type(asset.mime)
      if (request.method === 'HEAD') {
        return reply.header('Content-Length', bytes.byteLength).send()
      }
      return reply.send(bytes)
    })
  } else {
    await server.register(serveStatic, { root: resolve(root, 'dist/web') })
  }

  server.addHook('onClose', async () => {
    await stopNotificationWatch()
    await automations.close()
    await pi.close()
  })
  let closing: Promise<void> | undefined
  close = () => {
    if (closing) return closing
    for (const closeStream of streams.keys()) closeStream()
    closing = server.close().finally(() => { dataDirLock.release() })
    return closing
  }
  if (options.installSignalHandlers ?? true) {
    const closeHost = close
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        void closeHost().then(() => process.exit(), error => {
          server.log.error(error)
          process.exit(1)
        })
      })
    }
  }
  await server.listen({ host, port })
  const address = server.server.address()
  const actualPort = typeof address === 'object' && address ? address.port : port
  dataDirLock.updatePort(actualPort)
  return {
    url: `http://${host}:${actualPort}`,
    host,
    port: actualPort,
    dataDir: data,
    close,
  }
  } catch (error) {
    if (close) {
      await close().catch(() => {})
    }
    dataDirLock.release()
    throw error
  }
}
