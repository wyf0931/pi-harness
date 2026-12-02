import { CommandsPage } from './CommandsPage.tsx'
import { lazy, Suspense, useId, useState } from 'react'
import { ArrowLeft, BookOpen, Cpu, Palette } from 'lucide-react'
import { Appearance } from './Appearance.tsx'
import { PluginsPage } from './LibraryPages.tsx'
import { ModelsPage } from './ModelsPage.tsx'
import { Overlay } from './control-ui.tsx'
import { Slot, useUiPlugins } from './plugins.tsx'
import type { ControlProps, PluginTab } from './plugins.tsx'

const SkillDiscoverySettings = lazy(() => import('./SkillDiscoverySettings.tsx')
  .then(module => ({ default: module.SkillDiscoverySettings })))

const names = { profiles: 'Profiles', teams: 'Teams', library: 'Library', plugins: 'Plugins', automations: 'Automations' }

export function SettingsDialog({ changed, skillDiscoveryChanged, close }: { changed: () => void; skillDiscoveryChanged: () => void; close: () => void }) {
  return <Overlay title="Settings" close={close} className="settings-dialog">
    <SettingsPage changed={changed} skillDiscoveryChanged={skillDiscoveryChanged} />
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

function PluginPanels({ workspace, skillDiscoveryRevision, useSkill }: ControlProps) {
  const plugins = useUiPlugins()
  const [selected, setSelected] = useState<PluginTab>('plugins')
  const id = useId()
  const tabs = pluginTabs.filter(tab => tab.id === 'plugins' || tab.id === 'commands' || plugins.some(plugin => plugin.id === tab.id && plugin.installed))
  const active = tabs.some(tab => tab.id === selected) ? selected : 'plugins'

  return <>
    <div className="tabs tabs-box plugins-tabs" role="tablist" aria-label="Plugin sections"
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const index = tabs.findIndex(tab => tab.id === active)
        const step = event.key === 'ArrowRight' ? 1 : -1
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + step + tabs.length) % tabs.length
        setSelected(tabs[next].id)
        event.currentTarget.querySelectorAll('button')[next]?.focus()
      }}>
      {tabs.map(({ id: tab, label }) => <button type="button" role="tab" key={tab} id={`${id}-${tab}-tab`}
        aria-controls={`${id}-${tab}-panel`} aria-selected={active === tab} tabIndex={active === tab ? 0 : -1}
        className={active === tab ? 'tab tab-active' : 'tab'} onClick={() => setSelected(tab)}>{label}</button>)}
    </div>
    {tabs.map(({ id: tab }) => <div role="tabpanel" key={tab} id={`${id}-${tab}-panel`}
      aria-labelledby={`${id}-${tab}-tab`} hidden={tab !== active} tabIndex={0}>
      {tab === active && (tab === 'plugins' ? <PluginsPage /> : tab === 'commands' ? <CommandsPage workspace={workspace} /> :
        <Slot name="plugins.section" props={{ tab, workspace, skillDiscoveryRevision, useSkill }} />)}
    </div>)}
  </>
}

function SettingsPage({ changed, skillDiscoveryChanged }: { changed: () => void; skillDiscoveryChanged: () => void }) {
  const [section, setSection] = useState<'models' | 'general' | 'skills'>('models')
  return <div className="settings-layout">
    <nav className="settings-nav" aria-label="Settings sections">
      <button className="btn btn-ghost session-item" aria-current={section === 'general' ? 'page' : undefined} onClick={() => setSection('general')}><Palette size={16} /> General</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'models' ? 'page' : undefined} onClick={() => setSection('models')}><Cpu size={16} /> Models</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'skills' ? 'page' : undefined} onClick={() => setSection('skills')}><BookOpen size={16} /> Skills</button>
    </nav>
    {section === 'models' ? <ModelsPage changed={changed} /> : <div className="settings-body">{section === 'skills' ? <Suspense fallback={<p className="control-muted" role="status">Loading directories…</p>}>
      <SkillDiscoverySettings saved={skillDiscoveryChanged} />
    </Suspense> : <Appearance />}</div>}
  </div>
}
