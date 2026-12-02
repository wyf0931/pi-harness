import { SkillDiscoverySettings } from './SkillDiscoverySettings.tsx'
import { Suspense, useState } from 'react'
import { ArrowLeft, BookOpen, Cpu, Palette } from 'lucide-react'
import { Appearance } from './Appearance.tsx'
import { PluginsPage } from './LibraryPages.tsx'
import { ModelsPage } from './ModelsPage.tsx'
import { Overlay } from './control-ui.tsx'
import { Slot } from './plugins.tsx'
import type { ControlProps } from './plugins.tsx'

const names = { profiles: 'Profiles', teams: 'Teams', library: 'Library', plugins: 'Plugins', skills: 'Skills', automations: 'Automations', integrations: 'Integrations' }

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
    {props.page === 'plugins' ? <PluginsPage /> :
      <Suspense fallback={<p className="control-list control-muted" role="status">Loading…</p>}>
        <Slot name="control.section" props={props} />
      </Suspense>}
  </section>
}

function SettingsPage({ changed, skillDiscoveryChanged }: { changed: () => void; skillDiscoveryChanged: () => void }) {
  const [section, setSection] = useState<'models' | 'general' | 'skills'>('models')
  return <div className="settings-layout">
    <nav className="settings-nav" aria-label="Settings sections">
      <button className="btn btn-ghost session-item" aria-current={section === 'general' ? 'page' : undefined} onClick={() => setSection('general')}><Palette size={16} /> General</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'models' ? 'page' : undefined} onClick={() => setSection('models')}><Cpu size={16} /> Models</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'skills' ? 'page' : undefined} onClick={() => setSection('skills')}><BookOpen size={16} /> Skills</button>
    </nav>
    {section === 'models' ? <ModelsPage changed={changed} /> : <div className="settings-body">{section === 'skills' ? <SkillDiscoverySettings saved={skillDiscoveryChanged} /> : <Appearance />}</div>}
  </div>
}
