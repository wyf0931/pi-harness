import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { Credential } from '@earendil-works/pi-ai'
import { DEFAULT_AGENT_PROFILE, DEFAULT_PROFILE_ID, DEFAULT_PROFILE_MEMORY, DEFAULT_PROFILE_TOOLS } from '../protocol/index.ts'
import type { AgentAuditRecord, AuxiliaryModelInput, AuxiliaryModelKind, AgentProfile, AgentTeam, BusyInputMode, Automation, AutomationRun, CustomCommand, CustomProviderInput, DefaultProfileInput, ExternalAgentsSettings, GuardrailPolicy, InstalledRegistryRecord, McpConfig, MemoryBackendId, ModelChoice, PiExtensionDiscoveryPolicy, RegistryInstallScope, RegistryResourceKind, RegistrySource, RetryPolicy, SandboxPolicy, SkillDiscoveryPolicy, StageModelDefaults, TurnLimits, WorkspaceDetails } from '../protocol/index.ts'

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

export async function openPreferences(path: string) {
  let value: Preferences = { credentials: {}, workspaces: [], mcp: {}, mcpEnabled: [], automations: [] }
  let needsLegacyCleanup = false
  try {
    value = { ...value, ...JSON.parse(await readFile(path, 'utf8')) }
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
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const writeAtomic = async (draft: Preferences) => {
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(draft, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
      await rename(temporary, path)
    } finally {
      await rm(temporary, { force: true })
    }
  }
  if (needsLegacyCleanup) {
    await writeAtomic(value)
  }
  let tail: Promise<unknown> = Promise.resolve()
  const store = {
    read: () => value,
    update<T>(change: (draft: Preferences) => T | Promise<T>): Promise<T> {
      const operation = tail.then(async () => {
        const draft = structuredClone(value)
        const result = await change(draft)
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
