import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { Credential } from '@earendil-works/pi-ai'
import type { AuxiliaryModelInput, AuxiliaryModelKind, AgentProfile, AgentTeam, BusyInputMode, Automation, AutomationRun, CustomCommand, CustomProviderInput, DefaultProfileInput, GuardrailPolicy, McpConfig, MemoryBackendId, ModelChoice, PiExtensionDiscoveryPolicy, ProfileTool, RetryPolicy, SkillDiscoveryPolicy, TurnLimits, WorkspaceDetails } from '../protocol/index.ts'

export type StoredTelemetrySettings = {
  otlpEnabled: boolean
  otlpEndpoint: string
  serviceName: string
  headers?: Record<string, string>
}

export type StoredMemorySettings = {
  backend: MemoryBackendId
  mem0BaseUrl?: string
  mem0UserId?: string
  mem0TimeoutMs?: number
  mem0ApiKey?: string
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
  managedProviders?: string[]
  customProviders?: Record<string, Omit<CustomProviderInput, 'key'>>
  credentials: Record<string, Credential>
  workspaces: WorkspaceDetails[]
  removedWorkspaces?: WorkspaceDetails[]
  defaultWorkspace?: string
  busyEnter?: BusyInputMode
  turnLimits?: TurnLimits
  retryPolicy?: RetryPolicy
  guardrailPolicy?: GuardrailPolicy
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
}

export async function openPreferences(path: string) {
  let value: Preferences = { credentials: {}, workspaces: [], mcp: {}, mcpEnabled: [], automations: [] }
  try {
    value = { ...value, ...JSON.parse(await readFile(path, 'utf8')) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  let tail: Promise<unknown> = Promise.resolve()
  const store = {
    read: () => value,
    update<T>(change: (draft: Preferences) => T | Promise<T>): Promise<T> {
      const operation = tail.then(async () => {
        const draft = structuredClone(value)
        const result = await change(draft)
        const temporary = `${path}.${randomUUID()}.tmp`
        try {
          await writeFile(temporary, JSON.stringify(draft, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
          await rename(temporary, path)
        } finally {
          await rm(temporary, { force: true })
        }
        value = draft
        return result
      })
      tail = operation.catch(() => {})
      return operation
    },
  }
  await migratePreferences(store)
  return store
}

type LegacyScoped = { workspace?: unknown }

const legacyToolNames: Record<string, ProfileTool> = {
  tool_search: 'search_tools',
  classify: 'classify_text',
}

function migrateTools(tools: readonly string[] | undefined): ProfileTool[] | undefined {
  if (!tools) return undefined
  return [...new Set(tools.map(tool => (Object.hasOwn(legacyToolNames, tool) ? legacyToolNames[tool] : tool) as ProfileTool))]
}

function hasLegacyTools(tools: readonly string[] | undefined) {
  return Boolean(tools?.some(tool => Object.hasOwn(legacyToolNames, tool)))
}

export async function migratePreferences(store: { read: () => Preferences; update: <T>(change: (draft: Preferences) => T | Promise<T>) => Promise<T> }) {
  const current = store.read()
  const hasScopedProfile = current.profiles?.some(profile => 'workspace' in (profile as LegacyScoped))
  const hasScopedTeam = current.teams?.some(team => 'workspace' in (team as LegacyScoped))
  const hasLegacyProfileTools = hasLegacyTools(current.defaultProfile?.tools) || current.profiles?.some(profile => hasLegacyTools(profile.tools))
  if (!hasScopedProfile && !hasScopedTeam && !hasLegacyProfileTools) return false
  return store.update(draft => {
    let changed = false
    if (draft.defaultProfile?.tools && hasLegacyTools(draft.defaultProfile.tools)) {
      draft.defaultProfile.tools = migrateTools(draft.defaultProfile.tools)
      changed = true
    }
    for (const profile of draft.profiles ?? []) {
      if ('workspace' in (profile as LegacyScoped)) {
        delete (profile as LegacyScoped).workspace
        changed = true
      }
      if (profile.tools && hasLegacyTools(profile.tools)) {
        profile.tools = migrateTools(profile.tools)
        changed = true
      }
    }
    for (const team of draft.teams ?? []) {
      if ('workspace' in (team as LegacyScoped)) {
        delete (team as LegacyScoped).workspace
        changed = true
      }
    }
    return changed
  })
}
export type PreferenceStore = Awaited<ReturnType<typeof openPreferences>>
