import type { AgentProfile, BusyInputMode, GuardrailMode, GuardrailPolicy, RetryPolicy, SandboxPolicy, SandboxStatus, TelemetrySettings, TurnLimits, Workspace } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { CommandsPage } from './CommandsPage.tsx'
import { lazy, Suspense, useId, useState } from 'react'
import { ArrowLeft, BookOpen, Brain, Cpu, MessageSquare, Palette, Shield } from 'lucide-react'
import { Appearance } from './Appearance.tsx'
import { ModelsPage } from './ModelsPage.tsx'
import { errorText, Overlay, useLoad } from './control-ui.tsx'
import { controls } from './control-api.ts'
import { useWorkspaceFolderPicker, WorkspaceFolderField } from './WorkspaceFolderField.tsx'
import { setUiPlugin, Slot, useUiPlugins } from './plugins.tsx'
import type { ControlProps } from './plugins.tsx'

const SkillDiscoverySettings = lazy(() => import('./SkillDiscoverySettings.tsx')
  .then(module => ({ default: module.SkillDiscoverySettings })))
const ExtensionsPage = lazy(() => import('./ExtensionsPage.tsx')
  .then(module => ({ default: module.ExtensionsPage })))
const MemorySettingsSection = lazy(() => import('./MemoryPanel.tsx')
  .then(module => ({ default: module.MemorySettingsSection })))
const SandboxSettingsSection = lazy(() => import('./SandboxSettings.tsx')
  .then(module => ({ default: module.SandboxSettingsSection })))

const names = { profiles: 'Profiles', teams: 'Teams', evaluations: 'Evaluations', library: 'Library', plugins: 'Plugins', automations: 'Automations' }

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
  busyEnter: BusyInputMode
  busyEnterChanged: (mode: BusyInputMode) => void
  canChooseWorkspaceFolder: boolean
}

export function SettingsDialog({ close, ...props }: SettingsProps & { close: () => void }) {
  return <Overlay title="Settings" close={close} className="settings-dialog">
    <SettingsPage {...props} />
  </Overlay>
}

export function ControlFrame(props: ControlProps) {
  return <section className="control-page">
    <header className="control-header">
      <button className="btn btn-ghost icon-button" type="button" aria-label="Back to chat" title="Back to chat"
        onClick={props.close}><ArrowLeft size={18} aria-hidden="true" /></button>
      <h1>{names[props.page]}</h1>
    </header>
    {props.page === 'plugins' ? <PluginPanels {...props} /> :
      <Suspense fallback={<p className="control-list control-muted" role="status">Loading…</p>}>
        <Slot name="control.section" props={props} />
      </Suspense>}
  </section>
}

const pluginTabs = [
  { id: 'extensions', label: 'Extensions' },
  { id: 'skills', label: 'Skills' },
  { id: 'integrations', label: 'MCP servers' },
  { id: 'commands', label: 'Commands' },
] as const

function PluginPanels({ workspace, skillDiscoveryRevision, useSkill, pluginTab, choosePluginTab }: ControlProps) {
  const plugins = useUiPlugins()
  const id = useId()
  const tabs = pluginTabs.filter(tab => tab.id === 'extensions' || tab.id === 'commands' || plugins.some(plugin => plugin.id === tab.id && plugin.installed))
  const active = tabs.some(tab => tab.id === pluginTab) ? pluginTab : 'extensions'

  return <>
    <div className="app-tabs plugins-tabs" role="tablist" aria-label="Plugin sections"
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const index = tabs.findIndex(tab => tab.id === active)
        const step = event.key === 'ArrowRight' ? 1 : -1
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + step + tabs.length) % tabs.length
        choosePluginTab(tabs[next].id)
        event.currentTarget.querySelectorAll('button')[next]?.focus()
      }}>
      {tabs.map(({ id: tab, label }) => <button type="button" role="tab" key={tab} id={`${id}-${tab}-tab`}
        aria-controls={`${id}-${tab}-panel`} aria-selected={active === tab} tabIndex={active === tab ? 0 : -1}
        onClick={() => choosePluginTab(tab)}>{label}</button>)}
    </div>
    {tabs.map(({ id: tab }) => <div role="tabpanel" key={tab} id={`${id}-${tab}-panel`}
      aria-labelledby={`${id}-${tab}-tab`} hidden={tab !== active} tabIndex={0}>
      {tab === active && (tab === 'extensions' ? <Suspense fallback={<p className="control-list control-muted" role="status">Loading extensions…</p>}>
          <ExtensionsPage workspace={workspace} />
        </Suspense>
        : tab === 'commands' ? <CommandsPage workspace={workspace} />
        : <Slot name="plugins.section" props={{ tab, workspace, skillDiscoveryRevision, useSkill }} />)}
    </div>)}
  </>
}

function SettingsPage({ changed, skillDiscoveryChanged, profiles, workspaces, busyEnter, busyEnterChanged, canChooseWorkspaceFolder, turnLimits, retryPolicy, guardrailPolicy, sandboxPolicy, sandboxStatus, telemetry }: SettingsProps) {
  const [section, setSection] = useState<'models' | 'general' | 'conversation' | 'sandbox' | 'skills' | 'memory'>('models')
  return <div className="settings-layout">
    <nav className="settings-nav" aria-label="Settings sections">
      <button className="btn btn-ghost session-item" aria-current={section === 'general' ? 'page' : undefined} onClick={() => setSection('general')}><Palette size={16} /> General</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'conversation' ? 'page' : undefined}
        onClick={() => setSection('conversation')}><MessageSquare size={16} /> Conversation</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'sandbox' ? 'page' : undefined}
        onClick={() => setSection('sandbox')}><Shield size={16} /> Sandbox</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'models' ? 'page' : undefined} onClick={() => setSection('models')}><Cpu size={16} /> Models</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'skills' ? 'page' : undefined} onClick={() => setSection('skills')}><BookOpen size={16} /> Skills</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'memory' ? 'page' : undefined} onClick={() => setSection('memory')}><Brain size={16} /> Memory</button>
    </nav>
    {section === 'models' ? <ModelsPage changed={changed} /> : <div className="settings-body">{section === 'skills' ? <Suspense fallback={<p className="control-muted" role="status">Loading directories…</p>}>
      <SkillDiscoverySettings saved={skillDiscoveryChanged} />
    </Suspense> : section === 'memory' ? <Suspense fallback={<p className="control-muted" role="status">Loading memory settings…</p>}>
      <MemorySettingsSection profiles={profiles} />
    </Suspense> : section === 'sandbox' ? <Suspense fallback={<p className="control-muted" role="status">Loading sandbox settings…</p>}>
      <SandboxSettingsSection policy={sandboxPolicy} status={sandboxStatus} workspaces={workspaces} profiles={profiles} changed={changed} />
    </Suspense> : section === 'conversation' ? <section className="conversation-settings" aria-label="Conversation">
      <BusyEnterPreference mode={busyEnter} changed={busyEnterChanged} />
      <TurnLimitPreference limits={turnLimits} changed={changed} />
      <RetryPolicyPreference policy={retryPolicy} changed={changed} />
      <GuardrailPolicyPreference policy={guardrailPolicy} changed={changed} />
    </section> : <div className="general-settings">
      <Appearance />
      <div className="settings-section-divider" aria-hidden="true" />
      <WorkspaceSettings changed={changed} canChooseFolder={canChooseWorkspaceFolder} />
      <div className="settings-section-divider" aria-hidden="true" />
      <DeveloperToolsSettings />
      <div className="settings-section-divider" aria-hidden="true" />
      <TelemetrySettingsSection telemetry={telemetry} changed={changed} />
    </div>}</div>}
  </div>
}

function WorkspaceSettings({ changed, canChooseFolder }: { changed: () => void; canChooseFolder: boolean }) {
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
      changed()
    } catch (cause) { setError(errorText(cause)) }
    finally { setBusy(false) }
  }

  return <form className="control-form" onSubmit={event => { event.preventDefault(); void save() }}>
    <h3>Default workspace</h3>
    <p className="control-muted">New chats use this folder unless you select a project workspace.</p>
    <WorkspaceFolderField path={path} picker={canChooseFolder ? picker : undefined} disabled={busy}
      changePath={path => { setDraft({ path }); setSaved(false) }} />
    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <span role="status">{saved ? 'Saved' : ''}</span>
      <button className="btn btn-primary" type="submit" disabled={!canSave}>
        {busy ? 'Saving…' : 'Save workspace'}
      </button>
    </div>
  </form>
}

function DeveloperToolsSettings() {
  const enabled = useUiPlugins().some(plugin => plugin.id === 'developer-tools' && plugin.installed)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const headingId = useId()
  const hintId = useId()

  async function toggle(next: boolean) {
    setBusy(true)
    setError('')
    try { await setUiPlugin('developer-tools', next) }
    catch (cause) { setError(errorText(cause)) }
    finally { setBusy(false) }
  }

  return <section className="control-form" aria-labelledby={headingId}>
    <h3 id={headingId}>Developer tools</h3>
    <p className="control-muted" id={hintId}>
      Show the Trace tab in chats and View trace links in automation history to inspect model requests, tools, and team handoffs.
    </p>
    <label className="aux-toggle-label settings-toggle-row">
      <input className="toggle toggle-sm" type="checkbox" role="switch"
        aria-describedby={hintId} checked={enabled} disabled={busy}
        onChange={event => void toggle(event.target.checked)} />
      <span>Show chat Trace</span>
    </label>
    {error && <p role="alert">{error}</p>}
  </section>
}

function BusyEnterPreference({ mode, changed }: { mode: BusyInputMode; changed: (mode: BusyInputMode) => void }) {
  const headingId = useId()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function update(next: BusyInputMode) {
    setSaving(true)
    setError('')
    try { changed((await api.setBusyEnter(next)).mode) }
    catch (cause) { setError(errorText(cause)) }
    finally { setSaving(false) }
  }

  return <section className="conversation-settings-group" aria-labelledby={headingId}>
    <h2 id={headingId}>Message delivery</h2>
    <div className="control-form">
      <label>Enter while Pi is running<select className="select" value={mode} disabled={saving}
        onChange={event => void update(event.target.value === 'steer' ? 'steer' : 'followUp')}>
        <option value="followUp">Queue for the next run</option>
        <option value="steer">Steer the current run</option>
      </select></label>
      {error && <p role="alert">{error}</p>}
    </div>
  </section>
}

function TurnLimitPreference({ limits, changed }: { limits: TurnLimits; changed: () => void }) {
  const [values, setValues] = useState({
    chat: String(limits?.chat ?? ''), team: String(limits?.team ?? ''),
  })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const hint = useId()
  const headingId = useId()

  async function save() {
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      await api.setTurnLimits({ chat: values.chat ? Number(values.chat) : null, team: values.team ? Number(values.team) : null })
      setSaved(true)
      changed()
    } catch (cause) { setError(errorText(cause)) }
    finally { setSaving(false) }
  }

  return <form className="control-form conversation-settings-group" aria-labelledby={headingId}
    onSubmit={event => { event.preventDefault(); void save() }}>
    <h2 id={headingId}>Tool round limits</h2>
    <p className="control-muted" id={hint}>A round is one batch of tool calls. Leave blank for no limit. The Team setting applies to each member and leader.</p>
    <div className="turn-limit-fields">
      {([['chat', 'Chat maximum tool rounds'], ['team', 'Team maximum tool rounds']] as const).map(([key, label]) =>
        <label key={key}>{label}
          <input className="input" type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1}
            aria-describedby={hint} placeholder="Unlimited" value={values[key]} disabled={saving}
            onChange={event => {
              setValues({ ...values, [key]: event.target.value })
              setSaved(false)
            }} />
        </label>)}
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <span role="status">{saved ? 'Saved' : ''}</span>
      <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save limits'}</button>
    </div>
  </form>
}

function secondsText(ms: number | null) {
  if (ms === null) return ''
  return String(Number((ms / 1000).toFixed(2)))
}

function formatDelaySeconds(ms: number) {
  const seconds = ms / 1000
  return Number.isInteger(seconds) ? `${seconds}s` : `${Number(seconds.toFixed(1))}s`
}

function backoffSummary(enabled: boolean, maxRetries: number, baseDelayMs: number, maxDelayMs: number) {
  if (!enabled || maxRetries <= 0) return 'Automatic retries are disabled.'
  if (!Number.isFinite(baseDelayMs) || !Number.isFinite(maxDelayMs) || baseDelayMs <= 0 || maxDelayMs < baseDelayMs) return ''
  const shown = Math.min(maxRetries, 6)
  const steps = Array.from({ length: shown }, (_, index) =>
    formatDelaySeconds(Math.min(baseDelayMs * (2 ** index), maxDelayMs)))
  return `Exponential backoff: ${steps.join(' → ')}${maxRetries > shown ? ' → …' : ''} (${maxRetries} ${maxRetries === 1 ? 'retry' : 'retries'} max)`
}

function RetryPolicyPreference({ policy, changed }: { policy: RetryPolicy; changed: () => void }) {
  const [enabled, setEnabled] = useState(policy.enabled)
  const [values, setValues] = useState({
    maxRetries: String(policy.maxRetries),
    baseSeconds: secondsText(policy.baseDelayMs),
    maxSeconds: secondsText(policy.maxDelayMs),
    timeoutSeconds: secondsText(policy.requestTimeoutMs),
  })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const hint = useId()
  const headingId = useId()

  const maxRetries = Number(values.maxRetries)
  const baseDelayMs = Math.round(Number(values.baseSeconds) * 1000)
  const maxDelayMs = Math.round(Number(values.maxSeconds) * 1000)
  const schedule = backoffSummary(enabled, maxRetries, baseDelayMs, maxDelayMs)

  async function save() {
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const requestTimeoutMs = values.timeoutSeconds.trim() ? Math.round(Number(values.timeoutSeconds) * 1000) : null
      const next = await api.setRetryPolicy({ enabled, maxRetries, baseDelayMs, maxDelayMs, requestTimeoutMs })
      setEnabled(next.enabled)
      setValues({
        maxRetries: String(next.maxRetries),
        baseSeconds: secondsText(next.baseDelayMs),
        maxSeconds: secondsText(next.maxDelayMs),
        timeoutSeconds: secondsText(next.requestTimeoutMs),
      })
      setSaved(true)
      changed()
    } catch (cause) { setError(errorText(cause)) }
    finally { setSaving(false) }
  }

  return <form className="control-form conversation-settings-group" aria-labelledby={headingId}
    onSubmit={event => { event.preventDefault(); void save() }}>
    <h2 id={headingId}>Model retries</h2>
    <p className="control-muted" id={hint}>Retry transient provider errors (rate limits, 5xx, timeouts, dropped streams) with exponential backoff. Quota, billing, and auth errors fail immediately.</p>
    <label className="check-field">
      <input className="checkbox checkbox-sm" type="checkbox" checked={enabled} disabled={saving}
        onChange={event => { setEnabled(event.target.checked); setSaved(false) }} />
      <span>Automatically retry transient model errors</span>
    </label>
    <div className="turn-limit-fields">
      <label>Max retries
        <input className="input" type="number" min={0} max={20} step={1} required aria-describedby={hint}
          value={values.maxRetries} disabled={saving || !enabled}
          onChange={event => { setValues({ ...values, maxRetries: event.target.value }); setSaved(false) }} />
      </label>
      <label>Initial backoff (seconds)
        <input className="input" type="number" min={0.1} max={60} step={0.1} required aria-describedby={hint}
          value={values.baseSeconds} disabled={saving || !enabled}
          onChange={event => { setValues({ ...values, baseSeconds: event.target.value }); setSaved(false) }} />
      </label>
      <label>Maximum backoff (seconds)
        <input className="input" type="number" min={0.1} max={300} step={0.1} required aria-describedby={hint}
          value={values.maxSeconds} disabled={saving || !enabled}
          onChange={event => { setValues({ ...values, maxSeconds: event.target.value }); setSaved(false) }} />
      </label>
      <label>Request timeout (seconds)
        <input className="input" type="number" min={1} max={600} step={1} aria-describedby={hint}
          placeholder="Provider default" value={values.timeoutSeconds} disabled={saving}
          onChange={event => { setValues({ ...values, timeoutSeconds: event.target.value }); setSaved(false) }} />
      </label>
    </div>
    {schedule && <p className="control-muted">{schedule}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <span role="status">{saved ? 'Saved' : ''}</span>
      <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save retry policy'}</button>
    </div>
  </form>
}

function GuardrailPolicyPreference({ policy, changed }: { policy: GuardrailPolicy; changed: () => void }) {
  const [mode, setMode] = useState<GuardrailMode>(policy.mode)
  const [steerThreshold, setSteerThreshold] = useState(String(policy.doomLoopSteerThreshold))
  const [terminateThreshold, setTerminateThreshold] = useState(String(policy.doomLoopTerminateThreshold))
  const [selfHeals, setSelfHeals] = useState(String(policy.maxOutputSelfHeals))
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const headingId = useId()
  const hint = useId()

  async function save() {
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const next = await api.setGuardrailPolicy({
        mode,
        doomLoopSteerThreshold: Number(steerThreshold),
        doomLoopTerminateThreshold: Number(terminateThreshold),
        maxOutputSelfHeals: Number(selfHeals),
        disabledRules: policy.disabledRules,
      })
      setMode(next.mode)
      setSteerThreshold(String(next.doomLoopSteerThreshold))
      setTerminateThreshold(String(next.doomLoopTerminateThreshold))
      setSelfHeals(String(next.maxOutputSelfHeals))
      setSaved(true)
      changed()
    } catch (cause) { setError(errorText(cause)) }
    finally { setSaving(false) }
  }

  return <form className="control-form conversation-settings-group" aria-labelledby={headingId}
    onSubmit={event => { event.preventDefault(); void save() }}>
    <h2 id={headingId}>Guardrails</h2>
    <p className="control-muted" id={hint}>
      Autonomous guardrails protect against catastrophic host commands, credential leaks, and doom loops without frequent approval prompts. Every trigger is recorded in Trace.
    </p>
    <label>Guardrail mode
      <select className="select" value={mode} disabled={saving} aria-describedby={hint}
        onChange={event => { setMode(event.target.value as GuardrailMode); setSaved(false) }}>
        <option value="autonomous">Autonomous (recommended — redact secrets, steer loops, block host destruction)</option>
        <option value="audit">Audit only (log events to Trace without blocking or steering)</option>
        <option value="strict">Strict (block external secret exfiltration and host risks)</option>
      </select>
    </label>
    <div className="turn-limit-fields">
      <label>Doom-loop steer after (failures)
        <input className="input" type="number" min={1} max={20} step={1} required value={steerThreshold} disabled={saving}
          onChange={event => { setSteerThreshold(event.target.value); setSaved(false) }} />
      </label>
      <label>Tripwire stop after (failures)
        <input className="input" type="number" min={2} max={30} step={1} required value={terminateThreshold} disabled={saving}
          onChange={event => { setTerminateThreshold(event.target.value); setSaved(false) }} />
      </label>
      <label>Max output self-heals
        <input className="input" type="number" min={0} max={5} step={1} required value={selfHeals} disabled={saving}
          onChange={event => { setSelfHeals(event.target.value); setSaved(false) }} />
      </label>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <span role="status">{saved ? 'Saved' : ''}</span>
      <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save guardrails'}</button>
    </div>
  </form>
}

function TelemetrySettingsSection({ telemetry, changed }: { telemetry: TelemetrySettings; changed: () => void }) {
  const [otlpEnabled, setOtlpEnabled] = useState(telemetry.otlpEnabled)
  const [otlpEndpoint, setOtlpEndpoint] = useState(telemetry.otlpEndpoint)
  const [serviceName, setServiceName] = useState(telemetry.serviceName)
  const [authHeader, setAuthHeader] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const headingId = useId()
  const hint = useId()

  async function save() {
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
      changed()
    } catch (cause) { setError(errorText(cause)) }
    finally { setSaving(false) }
  }

  return <form className="control-form" aria-labelledby={headingId}
    onSubmit={event => { event.preventDefault(); void save() }}>
    <h3 id={headingId}>OpenTelemetry (OTLP) export</h3>
    <p className="control-muted" id={hint}>
      Stream redacted Pi Durable spans to an OTLP/HTTP collector (e.g. Langfuse, Arize Phoenix, Jaeger). Disabled by default; export errors never block chats.
    </p>
    <label className="aux-toggle-label settings-toggle-row">
      <input className="toggle toggle-sm" type="checkbox" role="switch" aria-describedby={hint}
        checked={otlpEnabled} disabled={saving}
        onChange={event => { setOtlpEnabled(event.target.checked); setSaved(false) }} />
      <span>Enable OTLP/HTTP trace export</span>
    </label>
    <div className="turn-limit-fields">
      <label>OTLP endpoint URL
        <input className="input" type="url" placeholder="http://localhost:4318/v1/traces"
          value={otlpEndpoint} disabled={saving}
          onChange={event => { setOtlpEndpoint(event.target.value); setSaved(false) }} />
      </label>
      <label>Service name
        <input className="input" type="text" required value={serviceName} disabled={saving}
          onChange={event => { setServiceName(event.target.value); setSaved(false) }} />
      </label>
    </div>
    <label>Authorization header (optional, write-only)
      <input className="input" type="password" autoComplete="off"
        placeholder={telemetry.hasHeaders ? 'Configured (leave blank to keep)' : 'Bearer ...'}
        value={authHeader} disabled={saving}
        onChange={event => { setAuthHeader(event.target.value); setSaved(false) }} />
    </label>
    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <span role="status">{saved ? 'Saved' : ''}</span>
      <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save telemetry'}</button>
    </div>
  </form>
}
