import { useState } from 'react'
import { Blocks, CalendarClock, ChevronDown, ChevronRight, Folder, LibraryBig, Pin, Plus, Search, Settings2, Trash2, UserRound, UsersRound } from 'lucide-react'
import { useUiPlugins } from './plugins.tsx'
import type { ControlPage, WorkspaceSidebarProps } from './plugins.tsx'
import type { Session } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DeleteDialog, DialogActions, errorText, fieldValue, Overlay } from './control-ui.tsx'

export const navigationItems = [
  { page: 'profiles', label: 'Profiles', icon: UserRound },
  { page: 'teams', label: 'Teams', icon: UsersRound },
  { page: 'library', label: 'Library', icon: LibraryBig },
  { page: 'plugins', label: 'Plugins', icon: Blocks },
  { page: 'automations', label: 'Automations', icon: CalendarClock },
] as const

export function PanelLinks({ page, open }: { page: ControlPage | null; open: (page: ControlPage) => void }) {
  const plugins = useUiPlugins()
  const available = navigationItems.filter(item => (item.page === 'plugins' || item.page === 'profiles') || plugins.some(plugin => plugin.id === item.page && plugin.installed))
  return <nav className="sidebar-panels" aria-label="Panels">
    {available.map(({ page: target, label, icon: Icon }) => <button className="btn btn-ghost session-item" type="button" key={target}
      aria-current={page === target ? 'page' : undefined} onClick={() => open(target)}><Icon size={16} />{label}</button>)}
  </nav>
}

export function FooterLinks({ page, open }: { page: ControlPage | null; open: (page: ControlPage) => void }) {
  return <div className="sidebar-footer">
    <button className="btn btn-ghost session-item" type="button" aria-current={page === 'settings' ? 'page' : undefined}
      onClick={() => open('settings')}><Settings2 size={16} />Settings</button>
  </div>
}

export function WorkspaceSidebar({ workspaces, sessions, workspace, selected, selectWorkspace, selectSession, deleteSession, pinSession, added }: WorkspaceSidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Session>()
  const [pinning, setPinning] = useState<ReadonlySet<number>>(new Set())
  const search = query.trim().toLowerCase()

  async function togglePin(session: Session) {
    setPinning(current => new Set(current).add(session.id))
    try { await pinSession(session.id, session.pinnedAt === undefined) }
    finally {
      setPinning(current => {
        const next = new Set(current)
        next.delete(session.id)
        return next
      })
    }
  }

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
        .sort((left, right) => (right.pinnedAt ?? 0) - (left.pinnedAt ?? 0))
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
          {rows.map(session => <div className="session-record" key={session.id}>
            <button className={'btn btn-ghost session-item' + (selected === session.id ? ' active' : '')}
              aria-current={selected === session.id ? 'page' : undefined} title={session.title} onClick={() => selectSession(session)}>
              <span>{session.title}</span>
            </button>
            <button className="btn btn-ghost icon-button session-pin" type="button"
              aria-label={`Pin chat: ${session.title}`} title={session.pinnedAt ? 'Unpin chat' : 'Pin chat'}
              aria-pressed={session.pinnedAt !== undefined} aria-disabled={pinning.has(session.id)}
              onClick={() => { if (!pinning.has(session.id)) void togglePin(session) }}>
              <Pin size={15} fill={session.pinnedAt ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>
            <button className="btn btn-ghost icon-button destructive-trigger session-delete" type="button" aria-label={`Delete chat: ${session.title}`}
              title="Delete chat" onClick={() => setDeleting(session)}><Trash2 size={15} aria-hidden="true" /></button>
          </div>)}
        </div>}
      </div>
    })}
    {deleting && <DeleteDialog title="Delete chat?" description={<>Remove <strong>{deleting.title}</strong> from this workspace?</>}
      close={() => setDeleting(undefined)} remove={() => deleteSession(deleting.id)} />}
    {adding && <WorkspaceDialog close={() => setAdding(false)} saved={id => { setAdding(false); added(id) }} />}
  </nav>
}

function WorkspaceDialog({ close, saved }: { close: () => void; saved: (id: string) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Overlay title="Add workspace" close={close} busy={busy}>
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
      <DialogActions action="Add" close={close} busy={busy} />
    </form>
  </Overlay>
}
