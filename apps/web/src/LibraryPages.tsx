import { useCallback, useState } from 'react'
import { BookOpen, CalendarClock, Play, Plus, Search } from 'lucide-react'
import type { Workspace } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, errorText, fieldValue, Overlay, useLoad } from './control-ui.tsx'
import { browserContext } from './plugins.tsx'

export function PluginsPage() {
  const plugins = browserContext.uiSlots.plugins()
  return <div className="control-list">
    <div className="control-heading"><h2>Installed plugins</h2></div>
    {plugins.map(plugin => <div className="control-card control-row" key={plugin}>
      <h3 className="grow">{plugin}</h3><span className="control-muted">Built-in</span>
    </div>)}
  </div>
}

export function SkillsPage({ workspace, useSkill }: { workspace: string; useSkill: (content: string) => void }) {
  const load = useCallback(() => controls.skills(workspace), [workspace])
  const { data, error, setError } = useLoad(load)
  const [query, setQuery] = useState('')
  const [opened, setOpened] = useState<Awaited<ReturnType<typeof controls.skill>>>()
  const items = data?.filter(item => (item.name + ' ' + item.description).toLowerCase().includes(query.trim().toLowerCase()))
  return <div className="control-list">
    <div className="control-heading"><h2>Available skills</h2>
      <label className="control-search"><Search size={15} /><input aria-label="Search skills" placeholder="Search skills" value={query} onChange={event => setQuery(event.target.value)} /></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {items?.length === 0 && <p className="control-empty">No matching skills</p>}
    {items?.map(skill => <button className="control-card control-row skill-row" key={skill.id} onClick={async () => {
      try { setOpened(await controls.skill(skill.id, workspace)) } catch (cause) { setError(errorText(cause)) }
    }}><BookOpen size={17} /><div className="grow"><h3>{skill.name}</h3>{skill.description && <p className="control-muted">{skill.description}</p>}</div><span className="control-muted">{skill.source}</span></button>)}
    {opened && <Overlay title={opened.name} close={() => setOpened(undefined)}>
      <pre className="skill-preview">{opened.content}</pre>
      <div className="control-actions"><button className="btn btn-primary" onClick={() => useSkill(opened.content)}>Use in new session</button></div>
    </Overlay>}
  </div>
}

export function AutomationsPage({ workspace, workspaces, openSession, changed }: {
  workspace: string; workspaces: Workspace[]; openSession: (id: number) => void; changed: () => void
}) {
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState('')
  const { data, setData, error, setError } = useLoad(controls.automations, busy || adding ? 0 : 5000)
  return <div className="control-list">
    <div className="control-heading"><h2>Scheduled tasks</h2><button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={15} /> New automation</button></div>
    {error && <p role="alert">{error}</p>}
    {data?.length === 0 && <p className="control-empty">No automations yet</p>}
    {data?.map(item => <div className="control-card" key={item.id}>
      <div className="control-row"><CalendarClock size={18} /><div className="grow"><h3>{item.name}</h3>
        <p className="control-muted">{workspaces.find(workspace => workspace.id === item.workspace)?.label ?? 'Unavailable workspace'} · Every {item.intervalMinutes} min</p>
      </div><button className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => void update(item.id, { action: 'run' })}>
        <Play size={14} /> Run now</button>
        <button className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => void update(item.id, { action: 'enable', enabled: !item.enabled })}>{item.enabled ? 'Pause' : 'Resume'}</button></div>
      <div className="automation-meta">
        <span>{item.enabled ? `Next run ${new Date(item.nextAt).toLocaleString()}` : 'Paused'}</span>
        {item.lastSession && <button className="btn btn-ghost" onClick={() => openSession(item.lastSession!)}>Open last run</button>}
      </div>
      {item.lastError && <p role="alert">{item.lastError}</p>}
    </div>)}
    {adding && <AutomationDialog workspace={workspace} workspaces={workspaces} close={() => setAdding(false)}
      saved={item => { setData(current => [...(current ?? []), item]); setAdding(false) }} />}
  </div>

  async function update(id: string, command: Parameters<typeof controls.automation>[1]) {
    setBusy(id); setError('')
    try { setData(await controls.automation(id, command)); changed() }
    catch (cause) { setError(errorText(cause)) }
    finally { setBusy('') }
  }
}

function AutomationDialog({ workspace, workspaces, close, saved }: {
  workspace: string; workspaces: Workspace[]; close: () => void; saved: (item: Awaited<ReturnType<typeof controls.addAutomation>>) => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Overlay title="New automation" close={close}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      setBusy(true); setError('')
      try {
        saved(await controls.addAutomation({ name: fieldValue(form, 'name'), workspace: fieldValue(form, 'workspace'),
          intervalMinutes: Number(form.get('interval')), prompt: fieldValue(form, 'prompt') }))
      } catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <label>Name<input className="input" name="name" required /></label>
      <label>Workspace<select className="select" name="workspace" defaultValue={workspace} required>
        {workspaces.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <label>Repeat every (minutes)<input className="input" type="number" name="interval" min="1" max="43200" defaultValue="60" required /></label>
      <label>Prompt<textarea className="textarea" name="prompt" rows={4} required /></label>
      <p className="control-muted">Runs while the local Host is open. Each run starts a new session.</p>
      {error && <p role="alert">{error}</p>}
      <div className="control-actions"><button type="button" className="btn btn-ghost" onClick={close}>Cancel</button><button className="btn btn-primary" disabled={busy}>Create automation</button></div>
    </form>
  </Overlay>
}
