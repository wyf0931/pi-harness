import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Credential } from '@earendil-works/pi-ai'
import { DEFAULT_AGENT_PROFILE, DEFAULT_KEEP_AWAKE_SETTINGS, DEFAULT_PROFILE_ID, DEFAULT_PROFILE_MEMORY, DEFAULT_PROFILE_TOOLS } from '../protocol/index.ts'
import type { AgentAuditRecord, AuxiliaryModelInput, AuxiliaryModelKind, AgentProfile, AgentTeam, BusyInputMode, Automation, AutomationRun, CustomCommand, CustomProviderInput, DefaultProfileInput, ExternalAgentsSettings, GuardrailPolicy, InstalledRegistryRecord, KeepAwakeSettings, McpConfig, MemoryBackendId, ModelChoice, NotificationSettings, PiExtensionDiscoveryPolicy, RegistryInstallScope, RegistryResourceKind, RegistrySource, RetryPolicy, SandboxPolicy, SkillDiscoveryPolicy, StageModelDefaults, TurnLimits, WorkspaceDetails } from '../protocol/index.ts'
import {
  SECRETS_SCHEMA_VERSION,
  hasAnySecrets,
  isSensitiveHeaderKey,
  readSecretsFile,
  secretsPathFor,
  writeSecretsFile,
} from './secrets.ts'
import type { StoredSecrets } from './secrets.ts'

export const PREFERENCES_SCHEMA_VERSION = 2

export function normalizeKeepAwakeSettings(input?: Partial<KeepAwakeSettings> | null): KeepAwakeSettings {
  return {
    enabled: typeof input?.enabled === 'boolean' ? input.enabled : DEFAULT_KEEP_AWAKE_SETTINGS.enabled,
  }
}

const LEGACY_DEFAULT_DESCRIPTIONS = new Set([
  'General coding assistant with workspace skills and selected MCP servers.',
  'General coding assistant with workspace skills and connected integrations.',
])
const LEGACY_DEFAULT_INSTRUCTIONS = new Set([
  'You are a coding assistant. Use the active workspace to ground your answers and explain your changes.',
  'You are a general assistant. Use the active workspace to ground your answers and explain your changes.',
])
const LEGACY_CHAT_DESCRIPTIONS = new Set([
  'simple chat',
  'chat',
])
const LEGACY_CHAT_INSTRUCTIONS = new Set([
  'you are a helpful assistant.',
])

function uniqueStrings(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).filter(item => typeof item === 'string' && item.trim().length > 0))]
}

/**
 * Idempotently migrates legacy built-in Default placeholder text and merges any
 * duplicate custom "Chat" profile into the reserved `default` slot (now named "Chat").
 * Preserves user-configured models, stage routing, MCP servers, skills, extensions,
 * tools, memory settings, and worktree defaults, and rewrites automation/team refs.
 */
function migrateLegacyDefaultProfile(value: Preferences): boolean {
  let changed = false
  const profiles = value.profiles ?? []
  const legacyChats = profiles.filter(item => item.id !== DEFAULT_PROFILE_ID && item.name.trim().toLowerCase() === DEFAULT_AGENT_PROFILE.name.toLowerCase())

  if (legacyChats.length > 0) {
    const current = value.defaultProfile
    const mergedSkillIds = uniqueStrings([
      ...(current?.skillIds ?? []),
      ...legacyChats.flatMap(item => item.skillIds),
    ])
    const mergedExtensionIds = uniqueStrings([
      ...(current?.extensionIds ?? []),
      ...legacyChats.flatMap(item => item.extensionIds ?? []),
    ])
    const mergedMcpServers = uniqueStrings([
      ...(current?.mcpServers ?? []),
      ...legacyChats.flatMap(item => item.mcpServers),
    ])
    const legacyToolUnion = uniqueStrings(legacyChats.flatMap(item => item.tools ?? []))
    const mergedTools = current?.tools
      ? uniqueStrings([...current.tools, ...legacyToolUnion]) as AgentProfile['tools']
      : legacyToolUnion.length > 0
        ? uniqueStrings([...DEFAULT_PROFILE_TOOLS, ...legacyToolUnion]) as AgentProfile['tools']
        : undefined
    const richChatDesc = legacyChats.find(item => item.description.trim() && !LEGACY_CHAT_DESCRIPTIONS.has(item.description.trim().toLowerCase()))?.description.trim()
    const richChatInstructions = legacyChats.find(item => item.instructions.trim() && !LEGACY_CHAT_INSTRUCTIONS.has(item.instructions.trim().toLowerCase()))?.instructions.trim()
    const description = current?.description && !LEGACY_DEFAULT_DESCRIPTIONS.has(current.description.trim())
      ? current.description
      : (richChatDesc ?? DEFAULT_AGENT_PROFILE.description)
    const instructions = current?.instructions && !LEGACY_DEFAULT_INSTRUCTIONS.has(current.instructions.trim())
      ? current.instructions
      : (richChatInstructions ?? DEFAULT_AGENT_PROFILE.instructions)
    const legacyMemoryEnabled = legacyChats.find(item => item.memory?.enabled)?.memory
    const memory = current?.memory?.enabled
      ? current.memory
      : (legacyMemoryEnabled ?? current?.memory ?? { ...DEFAULT_PROFILE_MEMORY })
    const worktreeDefault = current?.worktreeDefault ?? legacyChats.find(item => item.worktreeDefault)?.worktreeDefault
    const defaultModel = current?.defaultModel ?? legacyChats.find(item => item.defaultModel)?.defaultModel
    const stageRouting = current?.stageRouting?.enabled
      ? current.stageRouting
      : (legacyChats.find(item => item.stageRouting?.enabled)?.stageRouting ?? current?.stageRouting ?? { enabled: false })
    const inheritSkills = current?.inheritSkills === false || legacyChats.some(item => item.skillIds.length > 0)
      ? false
      : (current?.inheritSkills ?? true)
    const inheritExtensions = current?.inheritExtensions === false || legacyChats.some(item => (item.extensionIds ?? []).length > 0)
      ? false
      : (current?.inheritExtensions ?? true)

    value.defaultProfile = {
      description,
      instructions,
      skillIds: inheritSkills ? [] : mergedSkillIds,
      extensionIds: inheritExtensions ? [] : mergedExtensionIds,
      mcpServers: mergedMcpServers,
      inheritSkills,
      inheritExtensions,
      inheritMcp: false,
      ...(mergedTools ? { tools: mergedTools } : {}),
      memory,
      ...(worktreeDefault ? { worktreeDefault } : {}),
      ...(defaultModel ? { defaultModel } : {}),
      ...(stageRouting ? { stageRouting } : {}),
    }

    const mergedIds = new Set(legacyChats.map(item => item.id))
    value.profiles = profiles.filter(item => !mergedIds.has(item.id))
    if (value.automations) {
      for (const item of value.automations) {
        if (item.profileId && mergedIds.has(item.profileId)) {
          item.profileId = DEFAULT_PROFILE_ID
        }
      }
    }
    if (value.teams) {
      for (const team of value.teams) {
        if (mergedIds.has(team.leaderProfileId)) team.leaderProfileId = DEFAULT_PROFILE_ID
        for (const member of team.members) {
          if (mergedIds.has(member.profileId)) member.profileId = DEFAULT_PROFILE_ID
        }
      }
    }
    changed = true
  } else if (value.defaultProfile) {
    const current = value.defaultProfile
    if (current.description && LEGACY_DEFAULT_DESCRIPTIONS.has(current.description.trim())) {
      current.description = DEFAULT_AGENT_PROFILE.description
      changed = true
    }
    if (current.instructions && LEGACY_DEFAULT_INSTRUCTIONS.has(current.instructions.trim())) {
      current.instructions = DEFAULT_AGENT_PROFILE.instructions
      changed = true
    }
  }
  return changed
}

export type StoredTelemetrySettings = {
  otlpEnabled: boolean
  otlpEndpoint: string
  serviceName: string
  headers?: Record<string, string>
}

export type StoredMemorySettings = {
  backend: MemoryBackendId
}

export type Preferences = {
  schemaVersion?: number
  commands?: CustomCommand[]
  skillDiscovery?: SkillDiscoveryPolicy
  extensionDiscovery?: PiExtensionDiscoveryPolicy
  hiddenSkillIds?: string[]
  hiddenExtensionIds?: string[]
  profiles?: AgentProfile[]
  teams?: AgentTeam[]
  defaultProfile?: DefaultProfileInput
  defaultModel?: ModelChoice
  auxiliaryModels?: Partial<Record<AuxiliaryModelKind, AuxiliaryModelInput>>
  stageRouting?: StageModelDefaults
  managedProviders?: string[]
  removedProviders?: string[]
  customProviders?: Record<string, Omit<CustomProviderInput, 'key'>>
  credentials: Record<string, Credential>
  workspaces: WorkspaceDetails[]
  removedWorkspaces?: WorkspaceDetails[]
  defaultWorkspace?: string
  busyEnter?: BusyInputMode
  turnLimits?: TurnLimits
  retryPolicy?: RetryPolicy
  guardrailPolicy?: GuardrailPolicy
  sandboxPolicy?: SandboxPolicy
  externalAgents?: ExternalAgentsSettings
  telemetry?: StoredTelemetrySettings
  notifications?: NotificationSettings
  keepAwake?: KeepAwakeSettings
  memory?: StoredMemorySettings
  mcp: Record<string, McpConfig>
  mcpEnabled: string[]
  automations: Automation[]
  automationRuns?: AutomationRun[]
  evalSettings?: {
    defaultJudgeModel?: ModelChoice
    hfToken?: string
  }
  registrySources?: Partial<Record<RegistryResourceKind, RegistrySource[]>>
  registryInstalls?: Record<string, InstalledRegistryRecord>
  extensionInstallScope?: RegistryInstallScope
  agentAuditLog?: AgentAuditRecord[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function splitForDisk(draft: Preferences): { diskPrefs: Record<string, unknown>; diskSecrets: StoredSecrets } {
  const diskPrefs = structuredClone(draft) as Record<string, unknown>
  diskPrefs.schemaVersion = PREFERENCES_SCHEMA_VERSION

  const credentials: Record<string, Credential> = structuredClone(draft.credentials ?? {})
  delete diskPrefs.credentials

  if (isPlainObject(diskPrefs.customProviders)) {
    for (const [id, provider] of Object.entries(diskPrefs.customProviders)) {
      if (isPlainObject(provider) && typeof provider.key === 'string') {
        const key = provider.key.trim()
        if (key && !Object.hasOwn(credentials, id)) {
          credentials[id] = { type: 'api_key', key }
        }
        delete provider.key
      }
    }
  }

  let hfToken: string | undefined
  if (isPlainObject(diskPrefs.evalSettings) && typeof diskPrefs.evalSettings.hfToken === 'string') {
    const trimmed = diskPrefs.evalSettings.hfToken.trim()
    if (trimmed) hfToken = trimmed
    delete diskPrefs.evalSettings.hfToken
    if (Object.keys(diskPrefs.evalSettings).length === 0) {
      delete diskPrefs.evalSettings
    }
  }

  const secretHeaders: Record<string, string> = {}
  if (isPlainObject(diskPrefs.telemetry) && isPlainObject(diskPrefs.telemetry.headers)) {
    const publicHeaders: Record<string, string> = {}
    for (const [key, val] of Object.entries(diskPrefs.telemetry.headers)) {
      if (typeof val !== 'string' || !val) continue
      if (isSensitiveHeaderKey(key)) secretHeaders[key] = val
      else publicHeaders[key] = val
    }
    if (Object.keys(publicHeaders).length > 0) {
      diskPrefs.telemetry.headers = publicHeaders
    } else {
      delete diskPrefs.telemetry.headers
    }
  }

  const diskSecrets: StoredSecrets = {
    schemaVersion: SECRETS_SCHEMA_VERSION,
    credentials,
    ...(Object.keys(secretHeaders).length > 0 ? { telemetryHeaders: secretHeaders } : {}),
    ...(hfToken ? { hfToken } : {}),
  }

  return { diskPrefs, diskSecrets }
}

const LEGACY_TEAM_RENAMES = new Map<string, string>([
  ['agent & rag delivery studio', 'Product Delivery Studio'],
  ['engineering & rag squad', 'Engineering Squad'],
])

/**
 * Idempotently renames legacy RAG-bound official team names to their generalized names
 * (#211) without altering team IDs, members, workflows, budgets, or session references.
 * Also re-keys matching `registryInstalls` entries so Discover shows installed/upgrade status.
 */
function migrateLegacyTeamNames(value: Preferences): boolean {
  let changed = false
  const existingNames = new Set((value.teams ?? []).map(team => team.name.trim().toLowerCase()))
  for (const team of value.teams ?? []) {
    const legacyKey = team.name.trim().toLowerCase()
    const nextName = LEGACY_TEAM_RENAMES.get(legacyKey)
    if (!nextName) continue
    const nextKey = nextName.toLowerCase()
    if (existingNames.has(nextKey)) continue
    team.name = nextName
    existingNames.delete(legacyKey)
    existingNames.add(nextKey)
    changed = true
  }

  if (isPlainObject(value.registryInstalls)) {
    const nextInstalls: Record<string, InstalledRegistryRecord> = { ...value.registryInstalls }
    for (const [key, rec] of Object.entries(value.registryInstalls)) {
      if (!rec || rec.kind !== 'team') continue
      const nextName = LEGACY_TEAM_RENAMES.get(rec.name.trim().toLowerCase())
      if (!nextName) continue
      const targetKey = `team:${rec.scope}:${nextName.toLowerCase()}`
      if (!Object.hasOwn(nextInstalls, targetKey)) {
        nextInstalls[targetKey] = { ...rec, name: nextName }
      }
      if (targetKey !== key) {
        delete nextInstalls[key]
      }
      changed = true
    }
    value.registryInstalls = nextInstalls
  }

  return changed
}

function pruneSandboxProfileOverrides(preferences: Preferences): boolean {
  const overrides = preferences.sandboxPolicy?.profileOverrides
  if (!isPlainObject(overrides)) return false

  const profileIds = new Set([DEFAULT_PROFILE_ID, ...(preferences.profiles ?? []).map(profile => profile.id)])
  let changed = false
  for (const id of Object.keys(overrides)) {
    if (profileIds.has(id)) continue
    delete overrides[id]
    changed = true
  }
  return changed
}

export async function openPreferences(path: string) {
  const secretsPath = secretsPathFor(path)
  let value: Preferences = { schemaVersion: PREFERENCES_SCHEMA_VERSION, credentials: {}, workspaces: [], mcp: {}, mcpEnabled: [], automations: [] }
  let rawPrefs: Record<string, unknown> | undefined
  let prefsExisted = false
  let needsLegacyCleanup = false

  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    prefsExisted = true
    if (isPlainObject(parsed)) {
      rawPrefs = parsed
      value = { ...value, ...(parsed as Partial<Preferences>) }
    }
    const rawMemory = value.memory as Record<string, unknown> | undefined
    if (rawMemory && typeof rawMemory === 'object') {
      const keys = Object.keys(rawMemory)
      if (rawMemory.backend !== 'local' || keys.some(key => key !== 'backend')) {
        value.memory = { backend: 'local' }
        needsLegacyCleanup = true
      }
    }
    if (migrateLegacyDefaultProfile(value)) {
      needsLegacyCleanup = true
    }
    if (migrateLegacyTeamNames(value)) {
      needsLegacyCleanup = true
    }
    if (pruneSandboxProfileOverrides(value)) {
      needsLegacyCleanup = true
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }

  const loadedSecrets = await readSecretsFile(secretsPath)
  let secretsExisted = loadedSecrets.exists
  const storedSecrets = loadedSecrets.secrets

  // Detect any plaintext secrets present in preferences.json (legacy v1 or externally seeded).
  const rawCreds: Record<string, Credential> = {}
  if (rawPrefs && isPlainObject(rawPrefs.credentials)) {
    for (const [id, cred] of Object.entries(rawPrefs.credentials)) {
      if (isPlainObject(cred) && typeof cred.type === 'string') {
        rawCreds[id] = structuredClone(cred) as Credential
      }
    }
  }
  const rawCustomKeys: Record<string, Credential> = {}
  if (rawPrefs && isPlainObject(rawPrefs.customProviders)) {
    for (const [id, provider] of Object.entries(rawPrefs.customProviders)) {
      if (isPlainObject(provider) && typeof provider.key === 'string' && provider.key.trim()) {
        rawCustomKeys[id] = { type: 'api_key', key: provider.key.trim() }
        if (value.customProviders && isPlainObject(value.customProviders[id])) {
          delete (value.customProviders[id] as Record<string, unknown>).key
        }
      }
    }
  }
  const rawHfToken = rawPrefs && isPlainObject(rawPrefs.evalSettings) && typeof rawPrefs.evalSettings.hfToken === 'string' && rawPrefs.evalSettings.hfToken.trim()
    ? rawPrefs.evalSettings.hfToken.trim()
    : undefined

  const rawPublicHeaders: Record<string, string> = {}
  const rawSecretHeaders: Record<string, string> = {}
  if (rawPrefs && isPlainObject(rawPrefs.telemetry) && isPlainObject(rawPrefs.telemetry.headers)) {
    for (const [key, val] of Object.entries(rawPrefs.telemetry.headers)) {
      if (typeof val !== 'string' || !val) continue
      if (isSensitiveHeaderKey(key)) rawSecretHeaders[key] = val
      else rawPublicHeaders[key] = val
    }
  }

  const hasPlaintextSecretsInPrefs = Object.keys(rawCreds).length > 0
    || Object.keys(rawCustomKeys).length > 0
    || Boolean(rawHfToken)
    || Object.keys(rawSecretHeaders).length > 0
    || (rawPrefs !== undefined && Object.hasOwn(rawPrefs, 'credentials'))

  const isLegacySchema = typeof rawPrefs?.schemaVersion !== 'number' || rawPrefs.schemaVersion < PREFERENCES_SCHEMA_VERSION
  const inlineCreds: Record<string, Credential> = { ...rawCustomKeys, ...rawCreds }

  if (isLegacySchema && secretsExisted) {
    value.credentials = { ...inlineCreds, ...storedSecrets.credentials }
  } else {
    value.credentials = { ...storedSecrets.credentials, ...inlineCreds }
  }

  const resolvedHfToken = isLegacySchema && secretsExisted
    ? (storedSecrets.hfToken ?? rawHfToken)
    : (rawHfToken ?? storedSecrets.hfToken)
  if (resolvedHfToken) {
    value.evalSettings = { ...value.evalSettings, hfToken: resolvedHfToken }
  }

  const resolvedSecretHeaders = isLegacySchema && secretsExisted
    ? { ...rawSecretHeaders, ...storedSecrets.telemetryHeaders }
    : { ...storedSecrets.telemetryHeaders, ...rawSecretHeaders }
  const mergedTelemetryHeaders = { ...rawPublicHeaders, ...resolvedSecretHeaders }
  if (Object.keys(mergedTelemetryHeaders).length > 0) {
    if (value.telemetry) {
      value.telemetry = { ...value.telemetry, headers: mergedTelemetryHeaders }
    } else {
      value.telemetry = { otlpEnabled: false, otlpEndpoint: '', serviceName: '', headers: mergedTelemetryHeaders }
    }
  }

  value.schemaVersion = PREFERENCES_SCHEMA_VERSION

  const writeAtomic = async (draft: Preferences) => {
    const { diskPrefs, diskSecrets } = splitForDisk(draft)
    if (hasAnySecrets(diskSecrets) || secretsExisted) {
      await writeSecretsFile(secretsPath, diskSecrets)
      secretsExisted = true
    }
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(diskPrefs, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
      await chmod(temporary, 0o600)
      await rename(temporary, path)
    } finally {
      await rm(temporary, { force: true })
    }
  }

  const needsMigrationPersist = needsLegacyCleanup
    || hasPlaintextSecretsInPrefs
    || (prefsExisted && rawPrefs?.schemaVersion !== PREFERENCES_SCHEMA_VERSION)
  if (needsMigrationPersist) {
    await writeAtomic(value)
  }

  let tail: Promise<unknown> = Promise.resolve()
  const store = {
    read: () => value,
    update<T>(change: (draft: Preferences) => T | Promise<T>): Promise<T> {
      const operation = tail.then(async () => {
        const draft = structuredClone(value)
        const result = await change(draft)
        pruneSandboxProfileOverrides(draft)
        draft.schemaVersion = PREFERENCES_SCHEMA_VERSION
        await writeAtomic(draft)
        value = draft
        return result
      })
      tail = operation.catch(() => {})
      return operation
    },
  }
  return store
}
export type PreferenceStore = Awaited<ReturnType<typeof openPreferences>>
