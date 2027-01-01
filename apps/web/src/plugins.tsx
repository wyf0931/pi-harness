import type { BusyInputMode, GuardrailPolicy, KeepAwakeSettings, NotificationSettings, RetryPolicy, SandboxPolicy, SandboxStatus, TelemetrySettings, TurnLimits } from '../../../packages/protocol/index.ts'
import type { ModelPickerProps } from './ModelPicker.tsx'
import type { GitPanelProps, TopbarGitBadgeProps, WorktreePickerProps } from './GitPanel.tsx'
import { Context } from '@deepseek-ai/cordis'
import { useSyncExternalStore } from 'react'
import type { ComponentType } from 'react'
import type { AgentProfile, AgentTeam, AssistantMessage, ContextUsage, ModelChoice, RegistryResourceKind, ReplyUsage, Session, SessionStats, ToolMessage, Workspace } from '../../../packages/protocol/index.ts'

export type ControlPage = 'library' | 'teams' | 'profiles' | 'evaluations' | 'settings' | 'plugins' | 'automations'
export type PluginTab = 'extensions' | 'skills' | 'integrations' | 'commands' | 'discover'
export type ContentPage = Exclude<ControlPage, 'settings'>
export type SettingsSection = 'general' | 'notifications' | 'conversation' | 'sandbox' | 'models' | 'skills' | 'memory' | 'usage' | 'shortcuts' | 'lab'
export type ControlProps = {
  page: ContentPage
  pluginTab: PluginTab
  discoverKind?: RegistryResourceKind
  choosePluginTab: (tab: PluginTab, kind?: RegistryResourceKind) => void
  openDiscover: (kind?: RegistryResourceKind) => void
  openControlPage: (page: ContentPage, tab?: PluginTab) => void
  workspace: string
  workspaces: Workspace[]
  profiles: AgentProfile[]
  skillDiscoveryRevision: number
  teams: AgentTeam[]
  teamAdded: (team: AgentTeam) => void
  teamRemoved: (id: string) => void
  profileAdded: (profile: AgentProfile) => void
  close: () => void
  changed: () => void
  openSession: (id: number, trace?: string) => void
  diagnoseSession?: (sessionId: number, runId?: string, workspaceId?: string) => void
  useSkill: (content: string) => void
  useProfile: (selection: string) => void
  startChat?: () => void
}
export type WorkspaceSidebarProps = {
  workspace: string
  workspaces: Workspace[]
  defaultWorkspace?: string
  canChooseWorkspaceFolder?: boolean
  selected: number | null
  sessions: Session[]
  runningSessions: ReadonlySet<number>
  waitingSessions?: ReadonlySet<number>
  completedSessions: ReadonlySet<number>
  selectWorkspace: (id: string) => void
  newChat: (workspace: string) => void
  selectSession: (session: Session) => void
  pinSession: (id: number, pinned: boolean) => Promise<void>
  renameSession: (id: number, title: string) => Promise<void>
  deleteSession: (id: number, options?: { removeWorktree?: boolean; forceRemoveWorktree?: boolean }) => Promise<void>
  added: (id: string) => void
  workspaceChanged: (removed?: string) => Promise<void>
}
type SidebarLinks = { page: ControlPage | null; open: (page: ControlPage) => void; updateAvailable?: boolean }

type Slots = {
  'workspace.picker': { workspaces: Workspace[]; selected: string; onSelect: (id: string) => void }
  'composer.context': ModelPickerProps
  'sidebar.panels': SidebarLinks
  'sidebar.footer': SidebarLinks
  'sidebar.workspaces': WorkspaceSidebarProps
  'control.page': ControlProps
  'settings.dialog': { profiles: AgentProfile[]; workspaces: Workspace[]; turnLimits: TurnLimits; retryPolicy: RetryPolicy; guardrailPolicy: GuardrailPolicy; sandboxPolicy: SandboxPolicy; sandboxStatus: SandboxStatus; telemetry: TelemetrySettings; notifications: NotificationSettings; notificationsChanged: (next: NotificationSettings) => void; keepAwake: KeepAwakeSettings; keepAwakeChanged: (next: KeepAwakeSettings) => void; hostPlatform: string; busyEnter: BusyInputMode; busyEnterChanged: (mode: BusyInputMode) => void; canChooseWorkspaceFolder: boolean; initialSection?: SettingsSection; activeSessionsCount?: number; updateFocusNonce?: number; changed: () => void; skillDiscoveryChanged: () => void; close: () => void }
  'control.section': ControlProps
  'plugins.section': Pick<ControlProps, 'workspace' | 'skillDiscoveryRevision' | 'useSkill' | 'openDiscover'> & { tab: Exclude<PluginTab, 'extensions' | 'commands' | 'discover'> }
  'transcript.tool': { message: ToolMessage }
  'transcript.reply-actions': {
    sessionId: number
    message: AssistantMessage
    forkDisabledReason?: string
    onForked?: (session: Session) => void
    onRegenerate?: () => Promise<void>
    variant?: 'latest' | 'earlier'
  }
  'composer.stats': { usage?: ReplyUsage; contextUsage?: ContextUsage; stats?: SessionStats; choice?: ModelChoice; catalogRevision?: object }
  'conversation.trace': { sessionId: number; target?: string; choose: (id: string) => void; onDiagnose?: (sessionId: number, runId?: string) => void }
  'workspace.worktree-picker': WorktreePickerProps
  'conversation.git-badge': TopbarGitBadgeProps
  'conversation.git-panel': GitPanelProps
}
type SlotName = keyof Slots
type Cell<T> = { value: T }
type Contribution<K extends SlotName> = { id: string; component: ComponentType<Slots[K]> }

class UiSlots {
  private readonly entries: { [K in SlotName]: Cell<Contribution<K>[]> } = {
    'sidebar.panels': { value: [] }, 'sidebar.footer': { value: [] }, 'sidebar.workspaces': { value: [] },
    'control.page': { value: [] }, 'control.section': { value: [] }, 'settings.dialog': { value: [] },
    'workspace.picker': { value: [] }, 'composer.context': { value: [] }, 'transcript.tool': { value: [] },
    'transcript.reply-actions': { value: [] }, 'composer.stats': { value: [] }, 'conversation.trace': { value: [] }, 'plugins.section': { value: [] },
    'workspace.worktree-picker': { value: [] }, 'conversation.git-badge': { value: [] }, 'conversation.git-panel': { value: [] },
  }
  private readonly listeners = new Set<() => void>()

  register<K extends SlotName>(slot: K, id: string, component: ComponentType<Slots[K]>) {
    const cell: Cell<Contribution<K>[]> = this.entries[slot]
    if (cell.value.some(entry => entry.id === id)) throw new Error(`Duplicate UI contribution: ${id}`)
    const entry = { id, component }
    cell.value = [...cell.value, entry]
    for (const listener of this.listeners) listener()
    return () => {
      cell.value = cell.value.filter(item => item !== entry)
      for (const listener of this.listeners) listener()
    }
  }

  get<K extends SlotName>(slot: K): Contribution<K>[] {
    return this.entries[slot].value
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    uiSlots: UiSlots
  }
}

export const browserContext = new Context()
browserContext.provide('uiSlots', new UiSlots())

export type UiPluginDefinition = {
  id: string; name: string; description: string; optional?: boolean; defaultInstalled?: boolean; apply: (context: Context) => void
}
type PluginCard = Omit<UiPluginDefinition, 'apply'> & { installed: boolean }
const storageKey = 'ohmyagent.removed-ui-plugins'
const enabledStorageKey = 'ohmyagent.enabled-ui-plugins'
const definitions = new Map<string, UiPluginDefinition>()
const fibers = new Map<string, ReturnType<Context['plugin']>>()
const listeners = new Set<() => void>()
let catalog: PluginCard[] = []
const subscribePlugins = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function refreshCatalog() {
  catalog = [...definitions.values()].map(({ apply: _apply, ...plugin }) => ({ ...plugin, installed: fibers.has(plugin.id) }))
  for (const listener of listeners) listener()
}
export function useUiPlugins() {
  return useSyncExternalStore(subscribePlugins, () => catalog)
}
export function useHarnessLab() {
  return useUiPlugins().some(plugin => plugin.id === 'developer-tools' && plugin.installed)
}
function mountPlugin(definition: UiPluginDefinition) {
  const fiber = browserContext.plugin({ inject: ['uiSlots'], apply: definition.apply })
  fibers.set(definition.id, fiber)
  return fiber
}
export function startUiPlugins(plugins: UiPluginDefinition[]) {
  let removedRaw: string | null = null
  let enabledRaw: string | null = null
  try {
    removedRaw = localStorage.getItem(storageKey)
    enabledRaw = localStorage.getItem(enabledStorageKey)
  } catch {
    // Storage can be blocked by the browser. Start with the default plugin set.
  }
  const removed = removedRaw ? removedRaw.split(',').filter(Boolean) : []
  const enabled = enabledRaw ? enabledRaw.split(',').filter(Boolean) : []
  for (const plugin of plugins) {
    definitions.set(plugin.id, plugin)
    const shouldMount = !plugin.optional
      ? true
      : plugin.defaultInstalled === false
        ? enabled.includes(plugin.id) || (removedRaw !== null && !removed.includes(plugin.id))
        : !removed.includes(plugin.id)
    if (shouldMount) mountPlugin(plugin)
  }
  refreshCatalog()
  return () => {
    const mounted = [...fibers.values()]
    fibers.clear()
    definitions.clear()
    refreshCatalog()
    void Promise.all(mounted.map(fiber => fiber.dispose()))
  }
}
export async function setUiPlugin(id: string, installed: boolean) {
  const definition = definitions.get(id)
  if (!definition?.optional || installed === fibers.has(id)) return
  if (installed) {
    const fiber = mountPlugin(definition)
    try { await fiber } catch (error) { fibers.delete(id); await fiber.dispose(); throw error }
  } else {
    await fibers.get(id)?.dispose()
    fibers.delete(id)
  }
  refreshCatalog()
  try {
    localStorage.setItem(storageKey, catalog.filter(item => item.optional && !item.installed).map(item => item.id).join(','))
    localStorage.setItem(enabledStorageKey, catalog.filter(item => item.optional && item.defaultInstalled === false && item.installed).map(item => item.id).join(','))
  } catch {
    // Ignore storage write failures in restricted browsing modes.
  }
}

export function Slot<K extends SlotName>({ name, props }: { name: K; props: Slots[K] }) {
  const registry = browserContext.uiSlots
  const entries = useSyncExternalStore(registry.subscribe, () => registry.get(name))
  return entries.map(({ id, component: Component }) => <Component key={id} {...props} />)
}
