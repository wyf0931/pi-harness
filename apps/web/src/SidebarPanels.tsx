import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Blocks, CalendarClock, ChevronDown, ChevronRight, Ellipsis, FlaskConical, Folder, LibraryBig, Pencil, Pin, Plus, RotateCcw, Search, Settings2, SlidersHorizontal, Trash2, UserRound, UsersRound } from 'lucide-react'
import { api } from './api.ts'
import { ColorModeQuickSwitch } from './Appearance.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { useHarnessLab, useUiPlugins } from './plugins.tsx'
import type { ControlPage, WorkspaceSidebarProps } from './plugins.tsx'
import type { SandboxSettingsResponse, Session, SessionGitStatus, Workspace, WorkspaceFolderSelection } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DeleteDialog, DialogActions, errorText, FieldHelp, fieldValue, Overlay } from './control-ui.tsx'
import { draftFromOverride, overrideFromDraft, SandboxBaselineBanner, SandboxScopeOverrideFields } from './SandboxSettings.tsx'
import type { ScopeOverrideDraft } from './SandboxSettings.tsx'
import { useWorkspaceFolderPicker, WorkspaceFolderField } from './WorkspaceFolderField.tsx'
import { SHORTCUT_ACTION_EVENT } from './shortcuts.ts'

export const navigationItems: readonly { page: ControlPage; labelKey: MessageKey; icon: typeof UserRound }[] = [
  { page: 'profiles', labelKey: 'nav.profiles', icon: UserRound },
  { page: 'teams', labelKey: 'nav.teams', icon: UsersRound },
  { page: 'evaluations', labelKey: 'nav.evaluations', icon: FlaskConical },
  { page: 'library', labelKey: 'nav.library', icon: LibraryBig },
  { page: 'plugins', labelKey: 'nav.plugins', icon: Blocks },
  { page: 'automations', labelKey: 'nav.automations', icon: CalendarClock },
] as const

export function PanelLinks({ page, open }: { page: ControlPage | null; open: (page: ControlPage) => void }) {
  const { t } = useI18n()
  const plugins = useUiPlugins()
  const developerTools = useHarnessLab()
  const available = navigationItems.filter(item => {
    if (item.page === 'evaluations' && !developerTools) return false
    return (item.page === 'plugins' || item.page === 'profiles') || plugins.some(plugin => plugin.id === item.page && plugin.installed)
  })
  return <nav className="sidebar-panels" aria-label={t('nav.panels')}>
    {available.map(({ page: target, labelKey, icon: Icon }) => <button className="btn btn-ghost session-item" type="button" key={target}
      aria-current={page === target ? 'page' : undefined} onClick={() => open(target)}><Icon size={16} />{t(labelKey)}</button>)}
  </nav>
}

export function FooterLinks({ page, open, updateAvailable }: { page: ControlPage | null; open: (page: ControlPage) => void; updateAvailable?: boolean }) {
  const { t } = useI18n()
  const label = updateAvailable ? t('nav.settingsUpdateAvailable') : t('nav.settings')
  return <div className="sidebar-footer">
    <button className="btn btn-ghost session-item sidebar-settings-link" type="button" aria-current={page === 'settings' ? 'page' : undefined}
      title={label} aria-label={label}
      onClick={() => open('settings')}><Settings2 size={16} /><span>{t('nav.settings')}</span>
      {updateAvailable && <span className="sidebar-update-dot" aria-hidden="true" />}</button>
    <ColorModeQuickSwitch />
  </div>
}

function RunningSpinner({ size = 14, className }: { size?: number; className?: string }) {
  const phase = useMemo(() => `-${Math.round(performance.now() % 1500)}ms`, [])
  const style = { '--spinner-size': `${size}px`, '--spinner-phase': phase } as CSSProperties
  return <span className={className ? `running-spinner ${className}` : 'running-spinner'} style={style} aria-hidden="true">
    <span className="running-spinner-track" />
    <span className="running-spinner-rotor">
      <span className="running-spinner-clip" data-side="left"><span className="running-spinner-arc" /></span>
      <span className="running-spinner-clip" data-side="right"><span className="running-spinner-arc" /></span>
    </span>
  </span>
}

export function WorkspaceSidebar({ workspaces, defaultWorkspace, canChooseWorkspaceFolder, sessions, runningSessions, waitingSessions, completedSessions, workspace, selected, selectWorkspace, newChat, selectSession, deleteSession, pinSession, renameSession, added, workspaceChanged }: WorkspaceSidebarProps) {
  const { t } = useI18n()
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Session>()
  const [renaming, setRenaming] = useState<Session>()
  const [editing, setEditing] = useState<{ item: Workspace; action: 'rename' | 'settings' | 'remove' }>()
  const [pinning, setPinning] = useState<ReadonlySet<number>>(new Set())
  const searchInput = useRef<HTMLInputElement>(null)
  const search = query.trim().toLowerCase()

  useEffect(() => {
    function onShortcut(event: Event) {
      const action = (event as CustomEvent<string>).detail
      if (action === 'session.search') {
        setSearchOpen(true)
        setQuery('')
        requestAnimationFrame(() => searchInput.current?.focus())
      } else if (action === 'workspace.add') {
        setAdding(true)
      } else if (action === 'session.rename') {
        const current = sessions.find(session => session.id === selected)
        if (current) setRenaming(current)
      }
    }
    window.addEventListener(SHORTCUT_ACTION_EVENT, onShortcut)
    return () => window.removeEventListener(SHORTCUT_ACTION_EVENT, onShortcut)
  }, [sessions, selected])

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

  return <nav aria-label={t('sidebar.sessions')} className="sessions workspaces">
    <div className="workspace-section">
      <h2>{t('sidebar.workspaces')}</h2>
      <button className="btn btn-ghost icon-button" aria-label={t('sidebar.searchWorkspacesAndSessions')} title={t('common.search')} type="button"
        aria-expanded={searchOpen} onClick={() => { setSearchOpen(!searchOpen); setQuery('') }}><Search size={15} /></button>
      <button className="btn btn-ghost icon-button" aria-label={t('sidebar.addWorkspace')} title={t('sidebar.addWorkspace')} type="button" onClick={() => setAdding(true)}><Plus size={17} /></button>
    </div>
    {searchOpen && <label className="control-search workspace-search"><Search size={14} /><input ref={searchInput} aria-label={t('sidebar.findWorkspacesOrSessions')} placeholder={t('common.search')} autoFocus
      value={query} onChange={event => setQuery(event.target.value)} /></label>}
    {workspaces.filter(item => !search || item.label.toLowerCase().includes(search) ||
      sessions.some(session => session.workspace === item.id && session.title.toLowerCase().includes(search))).map(item => {
      const workspaceSessions = sessions.filter(session => session.workspace === item.id)
      const rows = workspaceSessions.filter(session => !search ||
        item.label.toLowerCase().includes(search) || session.title.toLowerCase().includes(search))
        .sort((left, right) => (right.pinnedAt ?? 0) - (left.pinnedAt ?? 0))
      const expanded = Boolean(search) || (overrides[item.id] ?? item.id === workspace)
      const runningCount = workspaceSessions.reduce((count, session) => count + (runningSessions.has(session.id) ? 1 : 0), 0)
      const completedCount = workspaceSessions.reduce((count, session) => count + (!runningSessions.has(session.id) && completedSessions.has(session.id) ? 1 : 0), 0)
      const runningLabel = t('sidebar.chatsRunning', { count: runningCount })
      const completedLabel = t('sidebar.chatsCompleted', { count: completedCount })
      return <div key={item.id} className="workspace-group">
        <div className="workspace-row">
          <button className="btn btn-ghost icon-button" type="button"
            aria-label={expanded ? t('sidebar.collapseWorkspace', { label: item.label }) : t('sidebar.expandWorkspace', { label: item.label })}
            aria-expanded={expanded}
            onClick={() => setOverrides(current => ({ ...current, [item.id]: !expanded }))}>
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          <button className="btn btn-ghost session-item" type="button" title={item.label} onClick={() => {
            selectWorkspace(item.id)
            setOverrides(current => ({ ...current, [item.id]: true }))
          }}><Folder size={15} /><span>{item.label}</span></button>
          {!expanded && runningCount > 0 && <span className="workspace-activity workspace-running" data-running-count={runningCount}
            title={runningLabel} aria-label={runningLabel}>
            <RunningSpinner size={12} />
            {runningCount > 1 && <span className="workspace-running-count">{runningCount}</span>}
          </span>}
          {!expanded && runningCount === 0 && completedCount > 0 && <span className="workspace-activity workspace-completed"
            title={completedLabel} aria-label={completedLabel}>
            <span className="session-done-dot" aria-hidden="true" />
          </span>}
          <WorkspaceActions label={item.label} removable={item.id !== defaultWorkspace}
            edit={action => setEditing({ item, action })} newChat={() => {
              newChat(item.id)
              setOverrides(current => ({ ...current, [item.id]: true }))
            }} />
        </div>
        {expanded && <div className="workspace-sessions">
          {!rows.length && <p className="none">{t('sidebar.noSessionsYet')}</p>}
          {rows.map(session => {
            const waiting = Boolean(waitingSessions?.has(session.id))
            const running = !waiting && runningSessions.has(session.id)
            const completed = !waiting && !running && completedSessions.has(session.id)
            return <div className="session-record" key={session.id}>
              <button className={'btn btn-ghost session-item' + (selected === session.id ? ' active' : '')}
                aria-current={selected === session.id ? 'page' : undefined}
                aria-description={waiting ? t('sidebar.needsInput') : running ? t('common.running') : completed ? t('common.completed') : undefined}
                data-waiting={waiting ? 'true' : undefined}
                data-running={running ? 'true' : undefined}
                data-completed={completed ? 'true' : undefined}
                title={waiting ? t('sidebar.sessionTitleWaiting', { title: session.title })
                  : running ? t('sidebar.sessionTitleRunning', { title: session.title })
                  : completed ? t('sidebar.sessionTitleCompleted', { title: session.title })
                  : session.title}
                onClick={() => selectSession(session)}>
                {(waiting || running || completed) && <span className="session-status-slot" aria-hidden="true">
                  {waiting ? <span className="session-waiting-dot" /> : running ? <RunningSpinner size={14} /> : <span className="session-done-dot" />}
                </span>}
                {session.team && <UsersRound size={14} className="session-team-icon" aria-hidden="true" />}
                <span>{session.title}</span>
              </button>
              <button className="btn btn-ghost icon-button session-pin" type="button"
                aria-label={t('sidebar.pinChatAria', { title: session.title })}
                title={session.pinnedAt ? t('sidebar.unpinChat') : t('sidebar.pinChat')}
                aria-pressed={session.pinnedAt !== undefined} aria-disabled={pinning.has(session.id)}
                onClick={() => { if (!pinning.has(session.id)) void togglePin(session) }}>
                <Pin size={15} fill={session.pinnedAt ? 'currentColor' : 'none'} aria-hidden="true" />
              </button>
              <SessionActions title={session.title} choose={action => {
                if (action === 'rename') setRenaming(session)
                else setDeleting(session)
              }} />
            </div>
          })}
        </div>}
      </div>
    })}
    {renaming && <RenameSessionDialog session={renaming} close={() => setRenaming(undefined)} rename={renameSession} />}
    {deleting && <DeleteSessionDialog session={deleting} close={() => setDeleting(undefined)} remove={deleteSession} />}
    {adding && <WorkspaceDialog canChooseFolder={canChooseWorkspaceFolder} close={() => setAdding(false)} saved={id => { setAdding(false); added(id) }} />}
    {editing?.action === 'rename' && <RenameWorkspaceDialog workspace={editing.item} close={() => setEditing(undefined)}
      renamed={() => workspaceChanged()} />}
    {editing?.action === 'settings' && <WorkspaceSettingsDialog workspace={editing.item} close={() => setEditing(undefined)}
      saved={() => workspaceChanged()} />}
    {editing?.action === 'remove' && <DeleteDialog title={t('sidebar.removeWorkspaceTitle')} action="Remove"
      description={t('sidebar.removeWorkspaceDesc', {
        label: editing.item.label,
        fallback: workspaces.find(item => item.id === defaultWorkspace)?.label ?? t('sidebar.defaultWorkspaceFallback'),
      })}
      close={() => setEditing(undefined)} remove={async () => {
        const { defaultWorkspace: fallback } = await controls.removeWorkspace(editing.item.id)
        await workspaceChanged(editing.item.id)
        setOverrides(current => ({ ...current, [fallback.id]: true }))
      }} />}
  </nav>
}

function SessionActions({ title, choose }: { title: string; choose: (action: 'rename' | 'delete') => void }) {
  const { t } = useI18n()
  const id = useId()
  const menu = useRef<HTMLUListElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  function select(action: 'rename' | 'delete') {
    menu.current?.hidePopover()
    trigger.current?.focus()
    choose(action)
  }

  return <>
    <button className="btn btn-ghost icon-button session-more" type="button" ref={trigger} popoverTarget={id}
      aria-label={t('sidebar.chatActionsFor', { title })} title={t('sidebar.chatActions')}><Ellipsis size={15} aria-hidden="true" /></button>
    <ul className="dropdown menu workspace-menu session-menu" aria-label={t('sidebar.chatActionsFor', { title })} id={id} popover="auto" ref={menu}>
      <li><button type="button" onClick={() => select('rename')}><Pencil size={14} aria-hidden="true" />{t('common.rename')}</button></li>
      <li><button className="text-error" type="button" onClick={() => select('delete')}><Trash2 size={14} aria-hidden="true" />{t('common.delete')}</button></li>
    </ul>
  </>
}

function RenameSessionDialog({ session, close, rename }: { session: Session; close: () => void; rename: (id: number, title: string) => Promise<void> }) {
  const { t } = useI18n()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Overlay title={t('sidebar.renameChat')} close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      setBusy(true)
      setError('')
      try {
        await rename(session.id, fieldValue(form, 'title'))
        close()
      } catch (cause) { setError(errorText(cause)); setBusy(false) }
    }}>
      <label>{t('common.title')}<input className="input" name="title" defaultValue={session.title} maxLength={120} required autoFocus /></label>
      {error && <p role="alert">{error}</p>}
      <DialogActions action="Save" close={close} busy={busy} />
    </form>
  </Overlay>
}

function DeleteSessionDialog({ session, close, remove }: {
  session: Session
  close: () => void
  remove: (id: number, options?: { removeWorktree?: boolean; forceRemoveWorktree?: boolean }) => Promise<void>
}) {
  const { t } = useI18n()
  const isManagedWorktree = session.worktree?.mode === 'managed'
  const [gitInfo, setGitInfo] = useState<SessionGitStatus>()
  const [removeWorktree, setRemoveWorktree] = useState(false)
  const [forceRemove, setForceRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isManagedWorktree) return
    const controller = new AbortController()
    api.sessionGit(session.id, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setGitInfo(result)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [isManagedWorktree, session.id])

  if (!isManagedWorktree) {
    return <DeleteDialog
      title={t('sidebar.deleteChatTitle')}
      description={t('sidebar.deleteChatDesc', { title: session.title })}
      close={close}
      remove={() => remove(session.id)}
    />
  }

  const uncommitted = gitInfo?.uncommittedCount ?? 0
  const isDirty = gitInfo?.status === 'ok' && uncommitted > 0

  return <Overlay title={t('sidebar.deleteChatTitle')} close={close} busy={busy}>
    <div className="control-form">
      <p>{t('sidebar.deleteChatDesc', { title: session.title })}</p>
      {isDirty && (
        <p className="sandbox-warning" role="status">
          {t('git.deleteDirtyWarning', { uncommitted })}
        </p>
      )}
      {isDirty ? (
        <label className="check-field">
          <input
            className="checkbox checkbox-sm"
            type="checkbox"
            checked={forceRemove}
            disabled={busy}
            onChange={event => {
              setForceRemove(event.target.checked)
              setRemoveWorktree(event.target.checked)
            }}
          />
          <span>{t('git.deleteForceRemoveWorktree', { count: uncommitted })}</span>
        </label>
      ) : (
        <label className="check-field">
          <input
            className="checkbox checkbox-sm"
            type="checkbox"
            checked={removeWorktree}
            disabled={busy}
            onChange={event => setRemoveWorktree(event.target.checked)}
          />
          <span>{t('git.deleteRemoveWorktree', { branch: session.worktree!.branch })}</span>
        </label>
      )}
      {!removeWorktree && session.worktree && (
        <p className="control-muted">{t('git.deleteKeepWorktree', { path: session.worktree.path })}</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="control-actions dialog-actions">
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={close}>{t('common.cancel')}</button>
        <button
          className="btn btn-error"
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError('')
            try {
              await remove(session.id, removeWorktree ? { removeWorktree: true, forceRemoveWorktree: forceRemove } : undefined)
              close()
            } catch (cause) {
              setError(errorText(cause))
              setBusy(false)
            }
          }}
        >
          {busy ? t('common.deleting') : t('common.delete')}
        </button>
      </div>
    </div>
  </Overlay>
}

function WorkspaceActions({ label, removable, newChat, edit }: {
  label: string; removable: boolean; newChat: () => void; edit: (action: 'rename' | 'settings' | 'remove') => void
}) {
  const { t } = useI18n()
  const id = useId()
  const menu = useRef<HTMLUListElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  function choose(action: 'rename' | 'settings' | 'remove') {
    menu.current?.hidePopover()
    trigger.current?.focus()
    edit(action)
  }

  return <div className="workspace-actions">
    <button className="btn btn-ghost icon-button" type="button" ref={trigger} popoverTarget={id}
      aria-label={t('sidebar.workspaceActionsFor', { label })} title={t('sidebar.workspaceActions')}><Ellipsis size={16} aria-hidden="true" /></button>
    <ul className="dropdown menu workspace-menu" aria-label={t('sidebar.workspaceActionsFor', { label })} id={id} popover="auto" ref={menu}>
      <li><button type="button" onClick={() => choose('rename')}><Pencil size={14} aria-hidden="true" />{t('common.rename')}</button></li>
      <li><button type="button" onClick={() => choose('settings')}><SlidersHorizontal size={14} aria-hidden="true" />{t('sidebar.workspaceSettings')}</button></li>
      {removable && <li><button className="text-error" type="button" onClick={() => choose('remove')}>
        <Trash2 size={14} aria-hidden="true" />{t('sidebar.deleteWorkspace')}</button></li>}
    </ul>
    <button className="btn btn-ghost icon-button" type="button" aria-label={t('sidebar.newChatIn', { label })} title={t('nav.newChat')}
      onClick={newChat}><Plus size={17} aria-hidden="true" /></button>
  </div>
}

function WorkspaceSettingsDialog({ workspace, close, saved }: { workspace: Workspace; close: () => void; saved: () => Promise<void> }) {
  const { t } = useI18n()
  const [loaded, setLoaded] = useState<SandboxSettingsResponse>()
  const [draft, setDraft] = useState<ScopeOverrideDraft>(() => draftFromOverride())
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    void api.sandboxSettings()
      .then(response => {
        if (!active) return
        setLoaded(response)
        setDraft(draftFromOverride(response.policy.workspaceOverrides[workspace.id]))
      })
      .catch(cause => { if (active) setError(errorText(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [workspace.id])

  const hasCustomOverride = overrideFromDraft(draft) !== null

  return <Overlay className="workspace-settings-dialog" title={t('sidebar.workspaceSettingsNamed', { label: workspace.label })} close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      event.preventDefault()
      setBusy(true)
      setError('')
      try {
        await api.setWorkspaceSandboxOverride(workspace.id, overrideFromDraft(draft))
        await saved()
        close()
      } catch (cause) {
        setError(errorText(cause))
        setBusy(false)
      }
    }}>
      <div className="field-label-with-help">
        <h3>{t('sandbox.heading')}</h3>
        <FieldHelp label={t('sandbox.workspaceSectionHelpAria')}>
          <span className="field-help-tooltip-desc">{t('sandbox.workspaceSectionHint')}</span>
        </FieldHelp>
      </div>
      {loading && <p className="control-muted" role="status">{t('settings.loadingSandbox')}</p>}
      {loaded && <>
        <SandboxBaselineBanner policy={loaded.policy} status={loaded.status} />
        <SandboxScopeOverrideFields draft={draft} onChange={setDraft} disabled={busy} />
        {hasCustomOverride && <div className="sandbox-reset-row">
          <button className="btn btn-sm btn-ghost" type="button" disabled={busy}
            onClick={() => setDraft(draftFromOverride())}>
            <RotateCcw size={14} aria-hidden="true" /> {t('sandbox.resetOverride')}
          </button>
        </div>}
      </>}
      {error && <p role="alert">{error}</p>}
      <DialogActions action="Save" close={close} busy={busy} disabled={loading || !loaded} />
    </form>
  </Overlay>
}

function RenameWorkspaceDialog({ workspace, close, renamed }: { workspace: Workspace; close: () => void; renamed: () => Promise<void> }) {
  const { t } = useI18n()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Overlay title={t('sidebar.renameWorkspace')} close={close} busy={busy}>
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
      <label>{t('common.name')}<input className="input" name="label" defaultValue={workspace.label} maxLength={96} required autoFocus /></label>
      {error && <p role="alert">{error}</p>}
      <DialogActions action="Save" close={close} busy={busy} />
    </form>
  </Overlay>
}

function folderBaseName(path: string) {
  const trimmed = path.trim().replace(/[\\/]+$/, '')
  if (!trimmed) return ''
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] ?? ''
}

function WorkspaceDialog({ canChooseFolder, close, saved }: { canChooseFolder?: boolean; close: () => void; saved: (id: string) => void }) {
  const { t } = useI18n()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [folder, setFolder] = useState<WorkspaceFolderSelection>({ path: '', label: '' })
  const [name, setName] = useState<string>()
  const nameInput = useRef<HTMLInputElement>(null)
  const picker = useWorkspaceFolderPicker(selection => {
    setFolder(selection)
    setName(current => current?.trim() ? current : undefined)
    nameInput.current?.focus()
  }, setError)
  const derivedName = folder.label || folderBaseName(folder.path)

  return <Overlay title={t('sidebar.addWorkspace')} close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      event.preventDefault()
      if (picker.picking) return
      setBusy(true)
      setError('')
      const path = folder.label ? folder.path : folder.path.trim()
      try { saved((await controls.addWorkspace(path, name ?? '', false)).id) }
      catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <WorkspaceFolderField path={folder.path} placeholder={t('sidebar.folderPlaceholder')} picker={canChooseFolder ? picker : undefined}
        disabled={busy} autoFocus changePath={path => setFolder({ path, label: '' })} />
      <label>{t('common.name')}<input className="input" placeholder={derivedName ? t('sidebar.nameDefaultHint', { name: derivedName }) : t('sidebar.nameOptionalHint')}
        maxLength={96} value={name ?? folder.label} ref={nameInput}
        onChange={event => setName(event.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <DialogActions action="Add" close={close} busy={busy} disabled={picker.picking || !folder.path.trim()} />
    </form>
  </Overlay>
}
