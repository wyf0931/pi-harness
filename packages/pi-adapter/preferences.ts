import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { Credential } from '@earendil-works/pi-ai'
import type { AuxiliaryModelInput, AuxiliaryModelKind, AgentProfile, AgentTeam, BusyInputMode, Automation, AutomationRun, CustomCommand, CustomProviderInput, DefaultProfileInput, GuardrailPolicy, InstalledRegistryRecord, McpConfig, MemoryBackendId, ModelChoice, PiExtensionDiscoveryPolicy, RegistryInstallScope, RegistryResourceKind, RegistrySource, RetryPolicy, SandboxPolicy, SkillDiscoveryPolicy, StageModelDefaults, TurnLimits, WorkspaceDetails } from '../protocol/index.ts'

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
}

export async function openPreferences(path: string) {
  let value: Preferences = { credentials: {}, workspaces: [], mcp: {}, mcpEnabled: [], automations: [] }
  let needsLegacyMemoryCleanup = false
  try {
    value = { ...value, ...JSON.parse(await readFile(path, 'utf8')) }
    const rawMemory = value.memory as Record<string, unknown> | undefined
    if (rawMemory && typeof rawMemory === 'object') {
      const keys = Object.keys(rawMemory)
      if (rawMemory.backend !== 'local' || keys.some(key => key !== 'backend')) {
        value.memory = { backend: 'local' }
        needsLegacyMemoryCleanup = true
      }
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
  if (needsLegacyMemoryCleanup) {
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
