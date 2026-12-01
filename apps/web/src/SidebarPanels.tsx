import { useState } from 'react'
import { Blocks, BookOpen, CalendarClock, ChevronDown, ChevronRight, Folder, MessageSquare, Plug, Plus, Search, Settings2 } from 'lucide-react'
import type { ControlPage, WorkspaceSidebarProps } from './plugins.tsx'
import { controls } from './control-api.ts'
import { capture, errorText, fieldValue, Overlay } from './control-ui.tsx'

export const navigationItems = [
  { page: 'plugins', label: 'Plugins', icon: Blocks },
  { page: 'skills', label: 'Skills', icon: BookOpen },
  { page: 'automations', label: 'Automations', icon: CalendarClock },
] as const

export function PanelLinks({ page, open }: { page: ControlPage | null; open: (page: ControlPage) => void }) {
  return <nav className="sidebar-panels" aria-label="Panels">
    {navigationItems.map(({ page: target, label, icon: Icon }) => <button className="btn btn-ghost session-item" type="button" key={target}
      aria-current={page === target ? 'page' : undefined} onClick={() => open(target)}><Icon size={16} />{label}</button>)}
  </nav>
}

export function FooterLinks({ page, open }: { page: ControlPage | null; open: (page: ControlPage) => void }) {
  return <div className="sidebar-footer">
    <button className="btn btn-ghost session-item" type="button" aria-current={page === 'mcp' ? 'page' : undefined}
      onClick={() => open('mcp')}><Plug size={16} />MCP</button>
    <button className="btn btn-ghost session-item" type="button" aria-current={page === 'settings' ? 'page' : undefined}
      onClick={() => open('settings')}><Settings2 size={16} />Settings</button>
  </div>
}

export function WorkspaceSidebar({ workspaces, sessions, workspace, selected, selectWorkspace, selectSession, added }: WorkspaceSidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const [adding, setAdding] = useState(false)
  const search = query.trim().toLowerCase()

  return <nav aria-label="Sessions" className="sessions workspaces">
    <div className="workspace-section">
      <h2>Workspaces</h2>
      <button className="btn btn-ghost icon-button" aria-label="Search workspaces and sessions" title="Search" type="button"
        aria-expanded={searchOpen} onClick={() => { setSearchOpen(!searchOpen); setQuery('') }}><Search size={15} /></button>
      <button className="btn btn-ghost icon-button" aria-label="Add workspace" title="Add workspace" type="button" onClick={() => setAdding(true)}><Plus size={17} /></button>
    </div>
    {searchOpen && <label className="control-search workspace-search"><Search size={14} /><input aria-label="Find workspaces or sessions" placeholder="Search" autoFocus
      value={query} onChange={event => setQuery(event.target.value)} /></label>}
    {workspaces.filter(item => !search || item.label.toLowerCase().includes(search) ||
      sessions.some(session => session.workspace === item.id && session.title.toLowerCase().includes(search))).map(item => {
      const rows = sessions.filter(session => session.workspace === item.id && (!search ||
        item.label.toLowerCase().includes(search) || session.title.toLowerCase().includes(search)))
      const expanded = Boolean(search) || (overrides[item.id] ?? item.id === workspace)
      return <div key={item.id} className="workspace-group">
        <div className="workspace-row">
          <button className="btn btn-ghost icon-button" type="button" aria-label={`${expanded ? 'Collapse' : 'Expand'} ${item.label}`} aria-expanded={expanded}
            onClick={() => setOverrides(current => ({ ...current, [item.id]: !expanded }))}>
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          <button className="btn btn-ghost session-item" type="button" title={item.label} onClick={() => {
            selectWorkspace(item.id)
            setOverrides(current => ({ ...current, [item.id]: true }))
          }}><Folder size={15} /><span>{item.label}</span></button>
        </div>
        {expanded && <div className="workspace-sessions">
          {!rows.length && <p className="none">No sessions yet</p>}
          {rows.map(session => <button key={session.id} className={'btn btn-ghost session-item' + (selected === session.id ? ' active' : '')}
            aria-current={selected === session.id ? 'page' : undefined} title={session.title} onClick={() => selectSession(session)}>
            <MessageSquare size={14} /><span>{session.title}</span>
          </button>)}
        </div>}
      </div>
    })}
    {adding && <WorkspaceDialog close={() => setAdding(false)} saved={id => { setAdding(false); added(id) }} />}
  </nav>
}

function WorkspaceDialog({ close, saved }: { close: () => void; saved: (id: string) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Overlay title="Add workspace" close={close}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      setBusy(true); setError('')
      try { saved((await controls.addWorkspace(fieldValue(form, 'path'), fieldValue(form, 'label'), form.has('create'))).id) }
      catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <label>Folder path<input className="input" name="path" placeholder="/path/to/project" required /></label>
      <label>Name <input className="input" name="label" placeholder="Optional" /></label>
      <label className="check-field"><input type="checkbox" name="create" className="checkbox checkbox-sm" />Create a new folder</label>
      {error && <p role="alert">{error}</p>}
      <div className="control-actions"><button type="button" className="btn btn-ghost" onClick={close}>Cancel</button><button className="btn btn-primary" disabled={busy}>Add workspace</button></div>
    </form>
  </Overlay>
}
