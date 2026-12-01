import { useState } from 'react'
import { ArrowLeft, Cpu, Palette } from 'lucide-react'
import { Appearance } from './Appearance.tsx'
import { AutomationsPage, PluginsPage, SkillsPage } from './LibraryPages.tsx'
import { McpPage } from './McpPage.tsx'
import { ModelsPage } from './ModelsPage.tsx'
import type { ControlProps } from './plugins.tsx'

const names = { settings: 'Settings', plugins: 'Plugins', skills: 'Skills', automations: 'Automations', mcp: 'MCP' }

export function ControlFrame(props: ControlProps) {
  return <section className="control-page">
    <header className="control-header"><button className="btn btn-ghost icon-button" aria-label="Back to conversation" onClick={props.close}><ArrowLeft size={18} /></button><h1>{names[props.page]}</h1></header>
    {props.page === 'settings' && <SettingsPage changed={props.changed} />}
    {props.page === 'plugins' && <PluginsPage />}
    {props.page === 'skills' && <SkillsPage workspace={props.workspace} useSkill={props.useSkill} />}
    {props.page === 'automations' && <AutomationsPage workspace={props.workspace} workspaces={props.workspaces}
      openSession={props.openSession} changed={props.changed} />}
    {props.page === 'mcp' && <McpPage />}
  </section>
}

function SettingsPage({ changed }: { changed: () => void }) {
  const [section, setSection] = useState<'models' | 'appearance'>('models')
  return <div className="settings-layout">
    <nav className="settings-nav" aria-label="Settings sections">
      <button className="btn btn-ghost session-item" aria-current={section === 'models' ? 'page' : undefined} onClick={() => setSection('models')}><Cpu size={16} /> Models</button>
      <button className="btn btn-ghost session-item" aria-current={section === 'appearance' ? 'page' : undefined} onClick={() => setSection('appearance')}><Palette size={16} /> Appearance</button>
    </nav>
    {section === 'models' ? <ModelsPage changed={changed} /> : <Appearance />}
  </div>
}
