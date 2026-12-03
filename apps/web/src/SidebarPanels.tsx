import { useEffect, useId, useRef, useState } from 'react'
import { Blocks, CalendarClock, ChevronDown, ChevronRight, Ellipsis, Folder, FolderOpen, LibraryBig, Pencil, Pin, Plus, Search, Settings2, Trash2, UserRound, UsersRound } from 'lucide-react'
import { useUiPlugins } from './plugins.tsx'
import type { ControlPage, WorkspaceSidebarProps } from './plugins.tsx'
import type { Session, Workspace, WorkspaceFolderSelection } from '../../../packages/protocol/index.ts'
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

export function WorkspaceSidebar({ workspaces, defaultWorkspace, canChooseWorkspaceFolder, sessions, workspace, selected, selectWorkspace, newChat, selectSession, deleteSession, pinSession, added, workspaceChanged }: WorkspaceSidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Session>()
  const [editing, setEditing] = useState<{ item: Workspace; action: 'rename' | 'remove' }>()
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
          <WorkspaceActions label={item.label} removable={item.id !== defaultWorkspace}
            edit={action => setEditing({ item, action })} newChat={() => {
              newChat(item.id)
              setOverrides(current => ({ ...current, [item.id]: true }))
            }} />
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
    {adding && <WorkspaceDialog canChooseFolder={canChooseWorkspaceFolder} close={() => setAdding(false)} saved={id => { setAdding(false); added(id) }} />}
    {editing?.action === 'rename' && <RenameWorkspaceDialog workspace={editing.item} close={() => setEditing(undefined)}
      renamed={() => workspaceChanged()} />}
    {editing?.action === 'remove' && <DeleteDialog title="Remove workspace?" action="Remove"
      description={<>Remove <strong>{editing.item.label}</strong> from the workspace list? The folder and chats will be kept.
        Its chats will appear under <strong>{workspaces.find(item => item.id === defaultWorkspace)?.label ?? 'the default workspace'}</strong> and keep their original working folder.</>}
      close={() => setEditing(undefined)} remove={async () => {
        const { defaultWorkspace: fallback } = await controls.removeWorkspace(editing.item.id)
        await workspaceChanged(editing.item.id)
        setOverrides(current => ({ ...current, [fallback.id]: true }))
      }} />}
  </nav>
}

function WorkspaceActions({ label, removable, newChat, edit }: {
  label: string; removable: boolean; newChat: () => void; edit: (action: 'rename' | 'remove') => void
}) {
  const id = useId()
  const menu = useRef<HTMLUListElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  function choose(action: 'rename' | 'remove') {
    menu.current?.hidePopover()
    trigger.current?.focus()
    edit(action)
  }

  return <div className="workspace-actions">
    <button className="btn btn-ghost icon-button" type="button" ref={trigger} popoverTarget={id}
      aria-label={`Workspace actions for ${label}`} title="Workspace actions"><Ellipsis size={16} aria-hidden="true" /></button>
    <ul className="dropdown menu workspace-menu" aria-label={`Workspace actions for ${label}`} id={id} popover="auto" ref={menu}>
      <li><button type="button" onClick={() => choose('rename')}><Pencil size={14} aria-hidden="true" />Rename</button></li>
      {removable && <li><button className="text-error" type="button" onClick={() => choose('remove')}>
        <Trash2 size={14} aria-hidden="true" />Delete workspace</button></li>}
    </ul>
    <button className="btn btn-ghost icon-button" type="button" aria-label={`New chat in ${label}`} title="New chat"
      onClick={newChat}><Plus size={17} aria-hidden="true" /></button>
  </div>
}

function RenameWorkspaceDialog({ workspace, close, renamed }: { workspace: Workspace; close: () => void; renamed: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Overlay title="Rename workspace" close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      setBusy(true)
      setError('')
      try {
        await controls.renameWorkspace(workspace.id, { label: fieldValue(form, 'label') })
        await renamed()
        close()
      } catch (cause) { setError(errorText(cause)); setBusy(false) }
    }}>
      <label>Name<input className="input" name="label" defaultValue={workspace.label} maxLength={96} required autoFocus /></label>
      {error && <p role="alert">{error}</p>}
      <DialogActions action="Save" close={close} busy={busy} />
    </form>
  </Overlay>
}

function WorkspaceDialog({ canChooseFolder, close, saved }: { canChooseFolder?: boolean; close: () => void; saved: (id: string) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const [folder, setFolder] = useState<WorkspaceFolderSelection>({ path: '', label: '' })
  const [name, setName] = useState<string>()
  const [create, setCreate] = useState(false)
  const pathId = useId()
  const nameInput = useRef<HTMLInputElement>(null)
  const picker = useRef<AbortController>(null)
  useEffect(() => () => picker.current?.abort(), [])

  async function chooseFolder() {
    if (picker.current) return
    const request = new AbortController()
    picker.current = request
    setPicking(true)
    setError('')
    try {
      const { selection } = await controls.chooseWorkspaceFolder(request.signal)
      if (!selection || request.signal.aborted) return
      setFolder(selection)
      setName(current => current?.trim() ? current : undefined)
      setCreate(false)
      nameInput.current?.focus()
    } catch (cause) {
      if (!request.signal.aborted) setError(errorText(cause))
    } finally {
      picker.current = null
      if (!request.signal.aborted) setPicking(false)
    }
  }

  return <Overlay title="Add workspace" close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      event.preventDefault()
      if (picking) return
      setBusy(true)
      setError('')
      const path = folder.label ? folder.path : folder.path.trim()
      try { saved((await controls.addWorkspace(path, name ?? '', create)).id) }
      catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <div className="workspace-folder-field">
        <label htmlFor={pathId}>Folder path</label>
        <div className="workspace-folder-controls">
          <input className="input" id={pathId} placeholder="/path/to/project" value={folder.path} required autoFocus={!canChooseFolder}
            onChange={event => setFolder({ path: event.target.value, label: '' })} />
          {canChooseFolder && <button className="btn btn-outline" type="button" autoFocus disabled={busy} aria-disabled={picking}
            onClick={() => void chooseFolder()}><FolderOpen size={15} aria-hidden="true" />{picking ? 'Opening…' : 'Choose folder…'}</button>}
        </div>
      </div>
      <label>Name<input className="input" placeholder="Uses the folder name" maxLength={96} value={name ?? folder.label} ref={nameInput}
        onChange={event => setName(event.target.value)} /></label>
      <label className="check-field"><input type="checkbox" className="checkbox checkbox-sm" checked={create}
        onChange={event => setCreate(event.target.checked)} />Create a new folder</label>
      {error && <p role="alert">{error}</p>}
      <DialogActions action="Add" close={close} busy={busy} disabled={picking || !folder.path.trim()} />
    </form>
  </Overlay>
}
