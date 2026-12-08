import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { Credential } from '@earendil-works/pi-ai'
import type { AuxiliaryModelInput, AuxiliaryModelKind, AgentProfile, AgentTeam, BusyInputMode, Automation, AutomationRun, CustomCommand, CustomProviderInput, DefaultProfileInput, McpConfig, ModelChoice, SkillDiscoveryPolicy, TurnLimits, WorkspaceDetails } from '../protocol/index.ts'

export type Preferences = {
  commands?: CustomCommand[]
  skillDiscovery?: SkillDiscoveryPolicy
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
  mcp: Record<string, McpConfig>
  mcpEnabled: string[]
  automations: Automation[]
  automationRuns?: AutomationRun[]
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

export async function migratePreferences(store: { read: () => Preferences; update: <T>(change: (draft: Preferences) => T | Promise<T>) => Promise<T> }) {
  const current = store.read()
  const hasScopedProfile = current.profiles?.some(profile => 'workspace' in (profile as LegacyScoped))
  const hasScopedTeam = current.teams?.some(team => 'workspace' in (team as LegacyScoped))
  if (!hasScopedProfile && !hasScopedTeam) return false
  return store.update(draft => {
    let changed = false
    for (const profile of draft.profiles ?? []) {
      if ('workspace' in (profile as LegacyScoped)) {
        delete (profile as LegacyScoped).workspace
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
