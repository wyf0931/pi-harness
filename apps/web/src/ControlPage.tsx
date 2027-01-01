import { DEFAULT_TOOL_APPROVAL_MODE } from '../../../packages/protocol/index.ts'
import type { AgentProfile, BusyInputMode, GuardrailMode, GuardrailPolicy, KeepAwakeSettings, NotificationSettings, RetryPolicy, SandboxPolicy, SandboxStatus, TelemetrySettings, ToolApprovalMode, TurnLimits, Workspace } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { CommandsPage } from './CommandsPage.tsx'
import { lazy, Suspense, useEffect, useId, useMemo, useState } from 'react'
import { ArrowLeft, BarChart3, Bell, BookOpen, Brain, ChevronDown, Cpu, FlaskConical, Keyboard, MessageSquare, Palette, Shield } from 'lucide-react'
import { Appearance, LanguagePreference } from './Appearance.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { ModelsPage } from './ModelsPage.tsx'
import { ShortcutsSettings } from './ShortcutsSettings.tsx'
import { SandboxSettingsSection } from './SandboxSettings.tsx'
import { NotificationsSettingsSection } from './NotificationsSettings.tsx'
import { KeepAwakeSettingsSection } from './KeepAwakeSettings.tsx'
import { SoftwareUpdateSettings } from './SoftwareUpdateSettings.tsx'
import { errorText, FieldHelp, Overlay, useLoad } from './control-ui.tsx'
import { Select } from './SelectMenu.tsx'
import { SkeletonList } from './Skeleton.tsx'
import { useToast } from './Toast.tsx'
import { useOptimisticSetting } from './useOptimisticSetting.ts'
import { controls } from './control-api.ts'
import { useWorkspaceFolderPicker, WorkspaceFolderField } from './WorkspaceFolderField.tsx'
import { setUiPlugin, Slot, useHarnessLab, useUiPlugins } from './plugins.tsx'
import type { ControlPage, ControlProps, PluginTab, SettingsSection } from './plugins.tsx'

const DiscoverCatalogPage = lazy(() => import('./DiscoverCatalogPage.tsx')
  .then(module => ({ default: module.DiscoverCatalogPage })))

const SkillDiscoverySettings = lazy(() => import('./SkillDiscoverySettings.tsx')
  .then(module => ({ default: module.SkillDiscoverySettings })))
const ExtensionsPage = lazy(() => import('./ExtensionsPage.tsx')
  .then(module => ({ default: module.ExtensionsPage })))
const MemorySettingsSection = lazy(() => import('./MemoryPanel.tsx')
  .then(module => ({ default: module.MemorySettingsSection })))
const UsageSettingsSection = lazy(() => import('./UsageSettings.tsx')
  .then(module => ({ default: module.UsageSettingsSection })))

const pageNameKeys: Record<Exclude<ControlPage, 'settings'>, MessageKey> = {
  profiles: 'nav.profiles',
  teams: 'nav.teams',
  evaluations: 'nav.evaluations',
  library: 'nav.library',
  plugins: 'nav.plugins',
  automations: 'nav.automations',
}

type SettingsProps = {
  changed: () => void
  skillDiscoveryChanged: () => void
  profiles: AgentProfile[]
  workspaces: Workspace[]
  turnLimits: TurnLimits
  retryPolicy: RetryPolicy
  guardrailPolicy: GuardrailPolicy
  sandboxPolicy: SandboxPolicy
  sandboxStatus: SandboxStatus
  telemetry: TelemetrySettings
  notifications: NotificationSettings
  notificationsChanged: (next: NotificationSettings) => void
  keepAwake: KeepAwakeSettings
  keepAwakeChanged: (next: KeepAwakeSettings) => void
  hostPlatform: string
  busyEnter: BusyInputMode
  busyEnterChanged: (mode: BusyInputMode) => void
  canChooseWorkspaceFolder: boolean
  initialSection?: SettingsSection
  activeSessionsCount?: number
  updateFocusNonce?: number
}

export function SettingsDialog({ close, ...props }: SettingsProps & { close: () => void }) {
  const { t } = useI18n()
  return <Overlay title={t('nav.settings')} close={close} className="settings-dialog">
    <SettingsPage {...props} />
  </Overlay>
}

export function ControlFrame(props: ControlProps) {
  const { t } = useI18n()
  return <section className="control-page">
    <header className="control-header">
      <button className="btn btn-ghost icon-button" type="button" aria-label={t('nav.backToChat')} title={t('nav.backToChat')}
        onClick={props.close}><ArrowLeft size={18} aria-hidden="true" /></button>
      <h1>{t(pageNameKeys[props.page])}</h1>
    </header>
    {props.page === 'plugins' ? <PluginPanels {...props} /> :
      <Suspense fallback={<div className="control-list"><SkeletonList count={4} label={t('common.loading')} /></div>}>
        <Slot name="control.section" props={props} />
      </Suspense>}
  </section>
}

const pluginTabs: readonly { id: PluginTab; labelKey: MessageKey }[] = [
  { id: 'extensions', labelKey: 'plugins.tabExtensions' },
  { id: 'skills', labelKey: 'plugins.tabSkills' },
  { id: 'integrations', labelKey: 'plugins.tabMcp' },
  { id: 'commands', labelKey: 'plugins.tabCommands' },
  { id: 'discover', labelKey: 'plugins.tabDiscover' },
] as const

function PluginPanels({ workspace, skillDiscoveryRevision, useSkill, pluginTab, discoverKind, choosePluginTab, openDiscover, openControlPage, changed }: ControlProps) {
  const { t } = useI18n()
  const plugins = useUiPlugins()
  const id = useId()
  const tabs = pluginTabs.filter(tab => tab.id === 'extensions' || tab.id === 'commands' || tab.id === 'discover' || plugins.some(plugin => plugin.id === tab.id && plugin.installed))
  const active = tabs.some(tab => tab.id === pluginTab) ? pluginTab : 'extensions'

  return <>
    <div className="app-tabs plugins-tabs" role="tablist" aria-label={t('plugins.sections')}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const index = tabs.findIndex(tab => tab.id === active)
        const step = event.key === 'ArrowRight' ? 1 : -1
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + step + tabs.length) % tabs.length
        choosePluginTab(tabs[next].id)
        event.currentTarget.querySelectorAll('button')[next]?.focus()
      }}>
      {tabs.map(({ id: tab, labelKey }) => <button type="button" role="tab" key={tab} id={`${id}-${tab}-tab`}
        aria-controls={`${id}-${tab}-panel`} aria-selected={active === tab} tabIndex={active === tab ? 0 : -1}
        onClick={() => choosePluginTab(tab)}>{t(labelKey)}</button>)}
    </div>
    {tabs.map(({ id: tab }) => <div role="tabpanel" key={tab} id={`${id}-${tab}-panel`}
      aria-labelledby={`${id}-${tab}-tab`} hidden={tab !== active} tabIndex={0}>
      {tab === active && (tab === 'extensions' ? <Suspense fallback={<div className="control-list"><SkeletonList count={4} label={t('plugins.loadingExtensions')} /></div>}>
          <ExtensionsPage workspace={workspace} openDiscover={() => openDiscover('extension')} />
        </Suspense>
        : tab === 'commands' ? <CommandsPage workspace={workspace} openDiscover={() => openDiscover('command')} />
        : tab === 'discover' ? <Suspense fallback={<div className="control-list"><SkeletonList count={4} label={t('discover.loading')} /></div>}>
          <DiscoverCatalogPage
            workspace={workspace}
            initialKind={discoverKind}
            revision={skillDiscoveryRevision}
            onSelectKind={kind => choosePluginTab('discover', kind === 'all' ? undefined : kind)}
            onOpenManage={kind => {
              if (kind === 'agent') openControlPage('profiles')
              else if (kind === 'team') openControlPage('teams')
              else if (kind === 'mcp') openControlPage('plugins', 'integrations')
              else if (kind === 'skill') openControlPage('plugins', 'skills')
              else if (kind === 'extension') openControlPage('plugins', 'extensions')
              else openControlPage('plugins', 'commands')
            }}
            onChanged={changed}
          />
        </Suspense>
        : <Slot name="plugins.section" props={{ tab, workspace, skillDiscoveryRevision, useSkill, openDiscover }} />)}
    </div>)}
  </>
}

function SettingsPage({ changed, skillDiscoveryChanged, profiles, workspaces, busyEnter, busyEnterChanged, canChooseWorkspaceFolder, turnLimits, retryPolicy, guardrailPolicy, sandboxPolicy, sandboxStatus, telemetry, notifications, notificationsChanged, keepAwake, keepAwakeChanged, hostPlatform, initialSection, activeSessionsCount, updateFocusNonce }: SettingsProps) {
  const { t } = useI18n()
  const developerTools = useHarnessLab()
  const [section, setSection] = useState<SettingsSection>(initialSection ?? 'models')
  useEffect(() => { if (initialSection) setSection(initialSection) }, [initialSection])
  useEffect(() => {
    if (section === 'lab' && !developerTools) setSection('general')
  }, [developerTools, section])
  return <div className="settings-layout">
    <nav className="settings-nav" aria-label={t('settings.sections')}>
      <button className="btn btn-ghost session-item" aria-current={section === 'general' ? 'page' : undefined} onClick={() => setSection('general')}><Palette size={16} /> {t('settings.general')}</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'notifications' ? 'page' : undefined} onClick={() => setSection('notifications')}><Bell size={16} /> {t('settings.notifications')}</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'conversation' ? 'page' : undefined}
        onClick={() => setSection('conversation')}><MessageSquare size={16} /> {t('settings.conversation')}</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'sandbox' ? 'page' : undefined}
        onClick={() => setSection('sandbox')}><Shield size={16} /> {t('settings.sandbox')}</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'models' ? 'page' : undefined} onClick={() => setSection('models')}><Cpu size={16} /> {t('settings.models')}</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'skills' ? 'page' : undefined} onClick={() => setSection('skills')}><BookOpen size={16} /> {t('settings.skills')}</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'memory' ? 'page' : undefined} onClick={() => setSection('memory')}><Brain size={16} /> {t('settings.memory')}</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'usage' ? 'page' : undefined} onClick={() => setSection('usage')}><BarChart3 size={16} /> {t('settings.usage')}</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'shortcuts' ? 'page' : undefined} onClick={() => setSection('shortcuts')}><Keyboard size={16} /> {t('settings.shortcuts')}</button>
      {developerTools && <button className="btn btn-ghost session-item" aria-current={section === 'lab' ? 'page' : undefined} onClick={() => setSection('lab')}><FlaskConical size={16} /> {t('settings.harnessLab')}</button>}
    </nav>
    {section === 'models' ? <ModelsPage changed={changed} /> : <div className="settings-body">{section === 'notifications' ? <NotificationsSettingsSection settings={notifications} onChange={notificationsChanged} /> : section === 'skills' ? <Suspense fallback={<SkeletonList count={3} layout="rows" label={t('settings.loadingDirectories')} />}>
      <SkillDiscoverySettings saved={skillDiscoveryChanged} />
    </Suspense> : section === 'memory' ? <Suspense fallback={<SkeletonList count={3} layout="rows" label={t('settings.loadingMemory')} />}>
      <MemorySettingsSection profiles={profiles} />
    </Suspense> : section === 'usage' ? <Suspense fallback={<SkeletonList count={3} layout="grid" label={t('common.loading')} />}>
      <UsageSettingsSection />
    </Suspense> : section === 'sandbox' ? <SandboxSettingsSection policy={sandboxPolicy} status={sandboxStatus} workspaces={workspaces} profiles={profiles} changed={changed} />
      : section === 'shortcuts' ? <ShortcutsSettings />
      : section === 'lab' && developerTools ? <section className="general-settings lab-settings" aria-label={t('settings.harnessLab')}>
        <div className="control-form">
          <h2>{t('settings.harnessLab')}</h2>
          <p className="control-muted">{t('settings.harnessLabDescription')}</p>
        </div>
        <div className="settings-section-divider" aria-hidden="true" />
        <TelemetrySettingsSection telemetry={telemetry} changed={changed} />
      </section>
      : section === 'conversation' ? <ConversationSettingsSection
        busyEnter={busyEnter}
        busyEnterChanged={busyEnterChanged}
        turnLimits={turnLimits}
        retryPolicy={retryPolicy}
        guardrailPolicy={guardrailPolicy}
        developerTools={developerTools}
        changed={changed}
      /> : <div className="general-settings">
      <SoftwareUpdateSettings activeSessionsCount={activeSessionsCount} focusNonce={updateFocusNonce} />
      <div className="settings-section-divider software-update-divider" aria-hidden="true" />
      <LanguagePreference />
      <div className="settings-section-divider" aria-hidden="true" />
      <Appearance />
      <div className="settings-section-divider" aria-hidden="true" />
      <WorkspaceSettings changed={changed} canChooseFolder={canChooseWorkspaceFolder} />
      {hostPlatform === 'darwin' && <>
        <div className="settings-section-divider" aria-hidden="true" />
        <KeepAwakeSettingsSection settings={keepAwake} hostPlatform={hostPlatform} onChange={keepAwakeChanged} />
      </>}
      <div className="settings-section-divider" aria-hidden="true" />
      <DeveloperToolsSettings onOpenLab={() => setSection('lab')} />
    </div>}</div>}
  </div>
}

function WorkspaceSettings({ changed, canChooseFolder }: { changed: () => void; canChooseFolder: boolean }) {
  const { t } = useI18n()
  const toast = useToast()
  const { data, setData, error, setError } = useLoad(controls.defaultWorkspace)
  const [draft, setDraft] = useState<{ path: string; picked?: boolean }>()
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const path = draft?.path ?? data?.path ?? ''
  const pathToSave = draft?.picked ? path : path.trim()
  const picker = useWorkspaceFolderPicker(selection => {
    setDraft({ path: selection.path, picked: true })
    setSaved(false)
  }, setError)
  const canSave = !busy && !picker.picking && Boolean(draft && pathToSave && pathToSave !== data?.path)

  async function save() {
    if (!canSave) return
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      setData(await controls.setDefaultWorkspace(pathToSave))
      setDraft(undefined)
      setSaved(true)
      toast.success(t('toast.workspaceSaved'))
      changed()
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    }
    finally { setBusy(false) }
  }

  return <form className="control-form" onSubmit={event => { event.preventDefault(); void save() }}>
    <h3>{t('settings.defaultWorkspace')}</h3>
    <p className="control-muted">{t('settings.defaultWorkspaceHint')}</p>
    <WorkspaceFolderField path={path} picker={canChooseFolder ? picker : undefined} disabled={busy}
      changePath={path => { setDraft({ path }); setSaved(false) }} />
    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <span role="status">{saved ? t('common.saved') : ''}</span>
      <button className="btn btn-primary" type="submit" disabled={!canSave}>
        {busy ? t('common.saving') : t('settings.saveWorkspace')}
      </button>
    </div>
  </form>
}

function DeveloperToolsSettings({ onOpenLab }: { onOpenLab?: () => void }) {
  const { t } = useI18n()
  const enabled = useHarnessLab()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const headingId = useId()

  async function toggle(next: boolean) {
    setBusy(true)
    setError('')
    try { await setUiPlugin('developer-tools', next) }
    catch (cause) { setError(errorText(cause)) }
    finally { setBusy(false) }
  }

  return <section className="control-form" aria-labelledby={headingId}>
    <div className="field-label-with-help">
      <h3 id={headingId}>{t('settings.developerTools')}</h3>
      <FieldHelp label={t('settings.developerToolsHelpAria')}>
        <span className="field-help-tooltip-desc">{t('settings.developerToolsHint')}</span>
      </FieldHelp>
    </div>
    <div className="settings-lab-toggle-bar">
      <label className="aux-toggle-label settings-toggle-row">
        <input className="toggle toggle-sm" type="checkbox" role="switch"
          checked={enabled} disabled={busy}
          onChange={event => void toggle(event.target.checked)} />
        <span>{t('settings.showChatTrace')}</span>
      </label>
      {enabled && onOpenLab && (
        <button type="button" className="btn btn-ghost btn-xs" onClick={onOpenLab}>
          {t('settings.openHarnessLab')}
        </button>
      )}
    </div>
    {error && <p role="alert">{error}</p>}
  </section>
}

const GUARDRAIL_MODE_HELP_KEYS: Record<GuardrailMode, MessageKey> = {
  autonomous: 'settings.guardrailAutonomousHelp',
  audit: 'settings.guardrailAuditHelp',
  strict: 'settings.guardrailStrictHelp',
}

const TOOL_APPROVAL_HELP_KEYS: Record<ToolApprovalMode, MessageKey> = {
  off: 'settings.toolApprovalOffHelp',
  destructive: 'settings.toolApprovalDestructiveHelp',
  'side-effects': 'settings.toolApprovalSideEffectsHelp',
}

function ConversationSettingsSection({
  busyEnter,
  busyEnterChanged,
  turnLimits,
  retryPolicy,
  guardrailPolicy,
  developerTools,
  changed,
}: {
  busyEnter: BusyInputMode
  busyEnterChanged: (mode: BusyInputMode) => void
  turnLimits: TurnLimits
  retryPolicy: RetryPolicy
  guardrailPolicy: GuardrailPolicy
  developerTools: boolean
  changed: () => void
}) {
  const { t } = useI18n()
  const [advancedOpen, setAdvancedOpen] = useState(developerTools)
  const guardrailHeadingId = useId()

  useEffect(() => {
    setAdvancedOpen(developerTools)
  }, [developerTools])

  const primaryGuardrailValue = useMemo(() => ({
    mode: guardrailPolicy.mode,
    toolApprovalMode: guardrailPolicy.toolApprovalMode ?? DEFAULT_TOOL_APPROVAL_MODE,
  }), [guardrailPolicy.mode, guardrailPolicy.toolApprovalMode])

  const primaryGuardrails = useOptimisticSetting({
    value: primaryGuardrailValue,
    persist: async next => {
      const saved = await api.setGuardrailPolicy({
        mode: next.mode,
        toolApprovalMode: next.toolApprovalMode,
        doomLoopSteerThreshold: guardrailPolicy.doomLoopSteerThreshold,
        doomLoopTerminateThreshold: guardrailPolicy.doomLoopTerminateThreshold,
        maxOutputSelfHeals: guardrailPolicy.maxOutputSelfHeals,
        disabledRules: guardrailPolicy.disabledRules,
      })
      return {
        mode: saved.mode,
        toolApprovalMode: saved.toolApprovalMode ?? DEFAULT_TOOL_APPROVAL_MODE,
      }
    },
    onSaved: changed,
  })

  return <section className="conversation-settings" aria-label={t('settings.conversation')}>
    <BusyEnterPreference mode={busyEnter} changed={busyEnterChanged} />
    <section className="control-form conversation-settings-group" aria-labelledby={guardrailHeadingId}>
      <div className="field-label-with-help">
        <h2 id={guardrailHeadingId}>{t('settings.guardrails')}</h2>
        <FieldHelp label={t('settings.guardrailsHelpAria')}>
          <span className="field-help-tooltip-desc">{t('settings.guardrailsHint')}</span>
        </FieldHelp>
      </div>
      <div className="control-form-field">
        <span className="control-form-label field-label-with-help">
          {t('settings.guardrailMode')}
          <FieldHelp label={t('settings.guardrailModeHelpAria')}>
            <span className="field-help-tooltip-item"><strong>{t('settings.guardrailAutonomous')}</strong><span>{t('settings.guardrailAutonomousHelp')}</span></span>
            <span className="field-help-tooltip-item"><strong>{t('settings.guardrailAudit')}</strong><span>{t('settings.guardrailAuditHelp')}</span></span>
            <span className="field-help-tooltip-item"><strong>{t('settings.guardrailStrict')}</strong><span>{t('settings.guardrailStrictHelp')}</span></span>
          </FieldHelp>
        </span>
        <Select ariaLabel={t('settings.guardrailMode')} value={primaryGuardrails.draft.mode} disabled={primaryGuardrails.saving}
          onChange={value => void primaryGuardrails.update({ ...primaryGuardrails.draft, mode: value as GuardrailMode })}>
          <option value="autonomous">{t('settings.guardrailAutonomous')}</option>
          <option value="audit">{t('settings.guardrailAudit')}</option>
          <option value="strict">{t('settings.guardrailStrict')}</option>
        </Select>
        <p className="control-muted keep-awake-hint">{t(GUARDRAIL_MODE_HELP_KEYS[primaryGuardrails.draft.mode])}</p>
      </div>
      <div className="control-form-field">
        <span className="control-form-label field-label-with-help">
          {t('settings.toolApprovalMode')}
          <FieldHelp label={t('settings.toolApprovalModeHelpAria')}>
            <span className="field-help-tooltip-item"><strong>{t('settings.toolApprovalOff')}</strong><span>{t('settings.toolApprovalOffHelp')}</span></span>
            <span className="field-help-tooltip-item"><strong>{t('settings.toolApprovalDestructive')}</strong><span>{t('settings.toolApprovalDestructiveHelp')}</span></span>
            <span className="field-help-tooltip-item"><strong>{t('settings.toolApprovalSideEffects')}</strong><span>{t('settings.toolApprovalSideEffectsHelp')}</span></span>
          </FieldHelp>
        </span>
        <Select ariaLabel={t('settings.toolApprovalMode')} value={primaryGuardrails.draft.toolApprovalMode} disabled={primaryGuardrails.saving}
          onChange={value => void primaryGuardrails.update({ ...primaryGuardrails.draft, toolApprovalMode: value as ToolApprovalMode })}>
          <option value="off">{t('settings.toolApprovalOff')}</option>
          <option value="destructive">{t('settings.toolApprovalDestructive')}</option>
          <option value="side-effects">{t('settings.toolApprovalSideEffects')}</option>
        </Select>
        <p className="control-muted keep-awake-hint">{t(TOOL_APPROVAL_HELP_KEYS[primaryGuardrails.draft.toolApprovalMode])}</p>
      </div>
      {primaryGuardrails.savedNotice && <span className="control-muted" role="status">{t('common.saved')}</span>}
      {primaryGuardrails.error && <p role="alert">{primaryGuardrails.error}</p>}
    </section>

    <details
      className="surface-disclosure conversation-advanced-disclosure"
      open={advancedOpen}
      onToggle={event => setAdvancedOpen(event.currentTarget.open)}
    >
      <summary className="surface-disclosure-summary">
        <div className="surface-disclosure-heading">
          <span>{t('settings.advancedTuning')}</span>
          <span className="control-muted">{t('settings.advancedTuningHint')}</span>
        </div>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <div className="surface-disclosure-body">
        <AdvancedTuningForm limits={turnLimits} policy={retryPolicy} guardrailPolicy={guardrailPolicy} changed={changed} />
      </div>
    </details>
  </section>
}

function BusyEnterPreference({ mode, changed }: { mode: BusyInputMode; changed: (mode: BusyInputMode) => void }) {
  const { t } = useI18n()
  const headingId = useId()
  const setting = useOptimisticSetting<BusyInputMode>({
    value: mode,
    persist: async next => (await api.setBusyEnter(next)).mode,
    onSaved: changed,
  })

  return <section className="conversation-settings-group" aria-labelledby={headingId}>
    <h2 id={headingId}>{t('settings.messageDelivery')}</h2>
    <div className="control-form">
      <div className="control-form-field">
        <span className="control-form-label">{t('settings.enterWhileRunning')}</span>
        <Select ariaLabel={t('settings.enterWhileRunning')} value={setting.draft} disabled={setting.saving}
          onChange={value => void setting.update(value === 'steer' ? 'steer' : 'followUp')}>
          <option value="followUp">{t('settings.queueNextRun')}</option>
          <option value="steer">{t('settings.steerCurrentRun')}</option>
        </Select>
      </div>
      {setting.error && <p role="alert">{setting.error}</p>}
    </div>
  </section>
}

function secondsText(ms: number | null) {
  if (ms === null) return ''
  return String(Number((ms / 1000).toFixed(2)))
}

function formatDelaySeconds(ms: number) {
  const seconds = ms / 1000
  return Number.isInteger(seconds) ? `${seconds}s` : `${Number(seconds.toFixed(1))}s`
}

function AdvancedTuningForm({
  limits,
  policy,
  guardrailPolicy,
  changed,
}: {
  limits: TurnLimits
  policy: RetryPolicy
  guardrailPolicy: GuardrailPolicy
  changed: () => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const limitsHeadingId = useId()
  const retryHeadingId = useId()
  const thresholdsHeadingId = useId()

  const [limitValues, setLimitValues] = useState({
    chat: String(limits?.chat ?? ''),
    team: String(limits?.team ?? ''),
  })
  const [retryEnabled, setRetryEnabled] = useState(policy.enabled)
  const [retryValues, setRetryValues] = useState({
    maxRetries: String(policy.maxRetries),
    baseSeconds: secondsText(policy.baseDelayMs),
    maxSeconds: secondsText(policy.maxDelayMs),
    timeoutSeconds: secondsText(policy.requestTimeoutMs),
  })
  const [steerThreshold, setSteerThreshold] = useState(String(guardrailPolicy.doomLoopSteerThreshold))
  const [terminateThreshold, setTerminateThreshold] = useState(String(guardrailPolicy.doomLoopTerminateThreshold))
  const [selfHeals, setSelfHeals] = useState(String(guardrailPolicy.maxOutputSelfHeals))
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setLimitValues({ chat: String(limits?.chat ?? ''), team: String(limits?.team ?? '') })
  }, [limits?.chat, limits?.team])

  useEffect(() => {
    setRetryEnabled(policy.enabled)
    setRetryValues({
      maxRetries: String(policy.maxRetries),
      baseSeconds: secondsText(policy.baseDelayMs),
      maxSeconds: secondsText(policy.maxDelayMs),
      timeoutSeconds: secondsText(policy.requestTimeoutMs),
    })
  }, [policy.enabled, policy.maxRetries, policy.baseDelayMs, policy.maxDelayMs, policy.requestTimeoutMs])

  useEffect(() => {
    setSteerThreshold(String(guardrailPolicy.doomLoopSteerThreshold))
    setTerminateThreshold(String(guardrailPolicy.doomLoopTerminateThreshold))
    setSelfHeals(String(guardrailPolicy.maxOutputSelfHeals))
  }, [guardrailPolicy.doomLoopSteerThreshold, guardrailPolicy.doomLoopTerminateThreshold, guardrailPolicy.maxOutputSelfHeals])

  const limitsDirty = limitValues.chat.trim() !== String(limits?.chat ?? '')
    || limitValues.team.trim() !== String(limits?.team ?? '')
  const retryDirty = retryEnabled !== policy.enabled
    || retryValues.maxRetries.trim() !== String(policy.maxRetries)
    || retryValues.baseSeconds.trim() !== secondsText(policy.baseDelayMs)
    || retryValues.maxSeconds.trim() !== secondsText(policy.maxDelayMs)
    || retryValues.timeoutSeconds.trim() !== secondsText(policy.requestTimeoutMs)
  const thresholdsDirty = steerThreshold.trim() !== String(guardrailPolicy.doomLoopSteerThreshold)
    || terminateThreshold.trim() !== String(guardrailPolicy.doomLoopTerminateThreshold)
    || selfHeals.trim() !== String(guardrailPolicy.maxOutputSelfHeals)
  const anyDirty = limitsDirty || retryDirty || thresholdsDirty

  const maxRetries = Number(retryValues.maxRetries)
  const baseDelayMs = Math.round(Number(retryValues.baseSeconds) * 1000)
  const maxDelayMs = Math.round(Number(retryValues.maxSeconds) * 1000)
  let schedule = ''
  if (!retryEnabled || maxRetries <= 0) {
    schedule = t('settings.retriesDisabled')
  } else if (Number.isFinite(baseDelayMs) && Number.isFinite(maxDelayMs) && baseDelayMs > 0 && maxDelayMs >= baseDelayMs) {
    const shown = Math.min(maxRetries, 6)
    const steps = Array.from({ length: shown }, (_, index) =>
      formatDelaySeconds(Math.min(baseDelayMs * (2 ** index), maxDelayMs)))
    schedule = t('settings.exponentialBackoff', {
      steps: `${steps.join(' → ')}${maxRetries > shown ? ' → …' : ''}`,
      count: maxRetries,
    })
  }

  async function save() {
    if (!anyDirty) return
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const updates: Promise<unknown>[] = []
      if (limitsDirty) {
        updates.push(api.setTurnLimits({
          chat: limitValues.chat.trim() ? Number(limitValues.chat) : null,
          team: limitValues.team.trim() ? Number(limitValues.team) : null,
        }))
      }
      if (retryDirty) {
        const requestTimeoutMs = retryValues.timeoutSeconds.trim() ? Math.round(Number(retryValues.timeoutSeconds) * 1000) : null
        updates.push(api.setRetryPolicy({ enabled: retryEnabled, maxRetries, baseDelayMs, maxDelayMs, requestTimeoutMs }).then(next => {
          setRetryEnabled(next.enabled)
          setRetryValues({
            maxRetries: String(next.maxRetries),
            baseSeconds: secondsText(next.baseDelayMs),
            maxSeconds: secondsText(next.maxDelayMs),
            timeoutSeconds: secondsText(next.requestTimeoutMs),
          })
        }))
      }
      if (thresholdsDirty) {
        updates.push(api.setGuardrailPolicy({
          mode: guardrailPolicy.mode,
          toolApprovalMode: guardrailPolicy.toolApprovalMode ?? DEFAULT_TOOL_APPROVAL_MODE,
          doomLoopSteerThreshold: Number(steerThreshold),
          doomLoopTerminateThreshold: Number(terminateThreshold),
          maxOutputSelfHeals: Number(selfHeals),
          disabledRules: guardrailPolicy.disabledRules,
        }).then(next => {
          setSteerThreshold(String(next.doomLoopSteerThreshold))
          setTerminateThreshold(String(next.doomLoopTerminateThreshold))
          setSelfHeals(String(next.maxOutputSelfHeals))
        }))
      }
      await Promise.all(updates)
      setSaved(true)
      toast.success(t('toast.settingsSaved'))
      changed()
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setSaving(false)
    }
  }

  return <form className="control-form" onSubmit={event => { event.preventDefault(); void save() }}>
    <section className="conversation-settings-group" aria-labelledby={limitsHeadingId}>
      <div className="field-label-with-help">
        <h2 id={limitsHeadingId}>{t('settings.toolRoundLimits')}</h2>
        <FieldHelp label={t('settings.toolRoundLimitsHelpAria')}>
          <span className="field-help-tooltip-desc">{t('settings.toolRoundLimitsHint')}</span>
        </FieldHelp>
      </div>
      <div className="turn-limit-fields">
        {([['chat', 'settings.chatMaxToolRounds'], ['team', 'settings.teamMaxToolRounds']] as const).map(([key, labelKey]) =>
          <label key={key}>{t(labelKey)}
            <input className="input" type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1}
              placeholder={t('settings.unlimited')} value={limitValues[key]} disabled={saving}
              onChange={event => {
                setLimitValues({ ...limitValues, [key]: event.target.value })
                setSaved(false)
              }} />
          </label>)}
      </div>
    </section>

    <section className="conversation-settings-group" aria-labelledby={retryHeadingId}>
      <div className="field-label-with-help">
        <h2 id={retryHeadingId}>{t('settings.modelRetries')}</h2>
        <FieldHelp label={t('settings.modelRetriesHelpAria')}>
          <span className="field-help-tooltip-desc">{t('settings.modelRetriesHint')}</span>
        </FieldHelp>
      </div>
      <label className="check-field">
        <input className="checkbox checkbox-sm" type="checkbox" checked={retryEnabled} disabled={saving}
          onChange={event => { setRetryEnabled(event.target.checked); setSaved(false) }} />
        <span>{t('settings.autoRetryTransient')}</span>
      </label>
      <div className="turn-limit-fields">
        <label>{t('settings.maxRetries')}
          <input className="input" type="number" min={0} max={20} step={1} required
            value={retryValues.maxRetries} disabled={saving || !retryEnabled}
            onChange={event => { setRetryValues({ ...retryValues, maxRetries: event.target.value }); setSaved(false) }} />
        </label>
        <label>{t('settings.initialBackoff')}
          <input className="input" type="number" min={0.1} max={60} step={0.1} required
            value={retryValues.baseSeconds} disabled={saving || !retryEnabled}
            onChange={event => { setRetryValues({ ...retryValues, baseSeconds: event.target.value }); setSaved(false) }} />
        </label>
        <label>{t('settings.maxBackoff')}
          <input className="input" type="number" min={0.1} max={300} step={0.1} required
            value={retryValues.maxSeconds} disabled={saving || !retryEnabled}
            onChange={event => { setRetryValues({ ...retryValues, maxSeconds: event.target.value }); setSaved(false) }} />
        </label>
        <label>{t('settings.requestTimeout')}
          <input className="input" type="number" min={1} max={600} step={1}
            placeholder={t('settings.providerDefault')} value={retryValues.timeoutSeconds} disabled={saving}
            onChange={event => { setRetryValues({ ...retryValues, timeoutSeconds: event.target.value }); setSaved(false) }} />
        </label>
      </div>
      {schedule && <p className="control-muted">{schedule}</p>}
    </section>

    <section className="conversation-settings-group" aria-labelledby={thresholdsHeadingId}>
      <h3 id={thresholdsHeadingId}>{t('settings.guardrailThresholds')}</h3>
      <div className="turn-limit-fields">
        <label>{t('settings.doomLoopSteer')}
          <input className="input" type="number" min={1} max={20} step={1} required value={steerThreshold} disabled={saving}
            onChange={event => { setSteerThreshold(event.target.value); setSaved(false) }} />
        </label>
        <label>{t('settings.tripwireStop')}
          <input className="input" type="number" min={2} max={30} step={1} required value={terminateThreshold} disabled={saving}
            onChange={event => { setTerminateThreshold(event.target.value); setSaved(false) }} />
        </label>
        <label>{t('settings.maxOutputSelfHeals')}
          <input className="input" type="number" min={0} max={5} step={1} required value={selfHeals} disabled={saving}
            onChange={event => { setSelfHeals(event.target.value); setSaved(false) }} />
        </label>
      </div>
    </section>

    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <span role="status">{saved ? t('common.saved') : ''}</span>
      <button className="btn btn-primary" type="submit" disabled={saving || !anyDirty}>{saving ? t('common.saving') : t('settings.saveTuning')}</button>
    </div>
  </form>
}



function TelemetrySettingsSection({ telemetry, changed }: { telemetry: TelemetrySettings; changed: () => void }) {
  const { t } = useI18n()
  const toast = useToast()
  const [otlpEnabled, setOtlpEnabled] = useState(telemetry.otlpEnabled)
  const [otlpEndpoint, setOtlpEndpoint] = useState(telemetry.otlpEndpoint)
  const [serviceName, setServiceName] = useState(telemetry.serviceName)
  const [authHeader, setAuthHeader] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const headingId = useId()
  const authHeaderId = useId()
  const dirty = otlpEnabled !== telemetry.otlpEnabled
    || otlpEndpoint.trim() !== telemetry.otlpEndpoint
    || (serviceName.trim() || 'ohmyagent') !== telemetry.serviceName
    || authHeader.trim().length > 0

  async function save() {
    if (!dirty) return
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const headers = authHeader.trim() ? { Authorization: authHeader.trim() } : undefined
      const next = await api.setTelemetry({
        otlpEnabled,
        otlpEndpoint: otlpEndpoint.trim(),
        serviceName: serviceName.trim() || 'ohmyagent',
        ...(headers ? { headers } : {}),
      })
      setOtlpEnabled(next.otlpEnabled)
      setOtlpEndpoint(next.otlpEndpoint)
      setServiceName(next.serviceName)
      setAuthHeader('')
      setSaved(true)
      toast.success(t('toast.settingsSaved'))
      changed()
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    }
    finally { setSaving(false) }
  }

  return <form className="control-form" aria-labelledby={headingId}
    onSubmit={event => { event.preventDefault(); void save() }}>
    <div className="field-label-with-help">
      <h3 id={headingId}>{t('settings.otlpTitle')}</h3>
      <FieldHelp label={t('settings.otlpHelpAria')}>
        <span className="field-help-tooltip-desc">{t('settings.otlpHint')}</span>
      </FieldHelp>
    </div>
    <label className="aux-toggle-label settings-toggle-row">
      <input className="toggle toggle-sm" type="checkbox" role="switch"
        checked={otlpEnabled} disabled={saving}
        onChange={event => { setOtlpEnabled(event.target.checked); setSaved(false) }} />
      <span>{t('settings.otlpEnable')}</span>
    </label>
    <div className="turn-limit-fields">
      <label>{t('settings.otlpEndpoint')}
        <input className="input" type="url" placeholder="http://localhost:4318/v1/traces"
          value={otlpEndpoint} disabled={saving}
          onChange={event => { setOtlpEndpoint(event.target.value); setSaved(false) }} />
      </label>
      <label>{t('settings.otlpServiceName')}
        <input className="input" type="text" required value={serviceName} disabled={saving}
          onChange={event => { setServiceName(event.target.value); setSaved(false) }} />
      </label>
    </div>
    <div className="control-form-field">
      <span className="control-form-label field-label-with-help">
        <label htmlFor={authHeaderId}>{t('settings.otlpAuthHeader')}</label>
        <FieldHelp label={t('settings.otlpAuthHeaderHelpAria')}>
          <span className="field-help-tooltip-desc">{t('settings.otlpAuthHeaderHelp')}</span>
        </FieldHelp>
      </span>
      <input id={authHeaderId} className="input" type="password" autoComplete="off"
        placeholder={telemetry.hasHeaders ? t('settings.otlpConfiguredPlaceholder') : 'Bearer ...'}
        value={authHeader} disabled={saving}
        onChange={event => { setAuthHeader(event.target.value); setSaved(false) }} />
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <span role="status">{saved ? t('common.saved') : ''}</span>
      <button className="btn btn-primary" type="submit" disabled={saving || !dirty}>{saving ? t('common.saving') : t('settings.saveTelemetry')}</button>
    </div>
  </form>
}
