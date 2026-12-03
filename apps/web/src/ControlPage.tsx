import type { BusyInputMode, TurnLimits } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { CommandsPage } from './CommandsPage.tsx'
import { lazy, Suspense, useId, useState } from 'react'
import { ArrowLeft, BookOpen, Cpu, Folder, MessageSquare, Palette } from 'lucide-react'
import { Appearance } from './Appearance.tsx'
import { PluginsPage } from './LibraryPages.tsx'
import { ModelsPage } from './ModelsPage.tsx'
import { errorText, Overlay, useLoad } from './control-ui.tsx'
import { controls } from './control-api.ts'
import { useWorkspaceFolderPicker, WorkspaceFolderField } from './WorkspaceFolderField.tsx'
import { Slot, useUiPlugins } from './plugins.tsx'
import type { ControlProps } from './plugins.tsx'

const SkillDiscoverySettings = lazy(() => import('./SkillDiscoverySettings.tsx')
  .then(module => ({ default: module.SkillDiscoverySettings })))

const names = { profiles: 'Profiles', teams: 'Teams', library: 'Library', plugins: 'Plugins', automations: 'Automations' }

type SettingsProps = {
  changed: () => void
  skillDiscoveryChanged: () => void
  turnLimits: TurnLimits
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
  { id: 'plugins', label: 'Plugins' },
  { id: 'skills', label: 'Skills' },
  { id: 'integrations', label: 'MCP servers' },
  { id: 'commands', label: 'Commands' },
] as const

function PluginPanels({ workspace, skillDiscoveryRevision, useSkill, pluginTab, choosePluginTab }: ControlProps) {
  const plugins = useUiPlugins()
  const id = useId()
  const tabs = pluginTabs.filter(tab => tab.id === 'plugins' || tab.id === 'commands' || plugins.some(plugin => plugin.id === tab.id && plugin.installed))
  const active = tabs.some(tab => tab.id === pluginTab) ? pluginTab : 'plugins'

  return <>
    <div className="tabs tabs-box plugins-tabs" role="tablist" aria-label="Plugin sections"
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
        className={active === tab ? 'tab tab-active' : 'tab'} onClick={() => choosePluginTab(tab)}>{label}</button>)}
    </div>
    {tabs.map(({ id: tab }) => <div role="tabpanel" key={tab} id={`${id}-${tab}-panel`}
      aria-labelledby={`${id}-${tab}-tab`} hidden={tab !== active} tabIndex={0}>
      {tab === active && (tab === 'plugins' ? <PluginsPage /> : tab === 'commands' ? <CommandsPage workspace={workspace} /> :
        <Slot name="plugins.section" props={{ tab, workspace, skillDiscoveryRevision, useSkill }} />)}
    </div>)}
  </>
}

function SettingsPage({ changed, skillDiscoveryChanged, busyEnter, busyEnterChanged, canChooseWorkspaceFolder, turnLimits }: SettingsProps) {
  const [section, setSection] = useState<'models' | 'general' | 'conversation' | 'skills' | 'workspaces'>('models')
  return <div className="settings-layout">
    <nav className="settings-nav" aria-label="Settings sections">
      <button className="btn btn-ghost session-item" aria-current={section === 'general' ? 'page' : undefined} onClick={() => setSection('general')}><Palette size={16} /> General</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'conversation' ? 'page' : undefined}
        onClick={() => setSection('conversation')}><MessageSquare size={16} /> Conversation</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'models' ? 'page' : undefined} onClick={() => setSection('models')}><Cpu size={16} /> Models</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'skills' ? 'page' : undefined} onClick={() => setSection('skills')}><BookOpen size={16} /> Skills</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'workspaces' ? 'page' : undefined}
        onClick={() => setSection('workspaces')}><Folder size={16} /> Workspaces</button>
    </nav>
    {section === 'models' ? <ModelsPage changed={changed} /> : <div className="settings-body">{section === 'skills' ? <Suspense fallback={<p className="control-muted" role="status">Loading directories…</p>}>
      <SkillDiscoverySettings saved={skillDiscoveryChanged} />
    </Suspense> : section === 'workspaces' ? <WorkspaceSettings changed={changed} canChooseFolder={canChooseWorkspaceFolder} />
      : section === 'conversation' ? <section className="conversation-settings" aria-label="Conversation">
        <BusyEnterPreference mode={busyEnter} changed={busyEnterChanged} />
        <TurnLimitPreference limits={turnLimits} changed={changed} />
      </section> : <Appearance />}</div>}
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
        {busy ? 'Saving…' : 'Save'}
      </button>
    </div>
  </form>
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
