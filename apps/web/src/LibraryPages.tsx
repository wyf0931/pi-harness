import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react'
import { Blocks, BookOpen, Check, Download, Eye, EyeOff, History, Pause, Play, PlayCircle, RefreshCw, Search, Trash2 } from 'lucide-react'
import type { Automation, Skill, SkillCatalogEntry, SkillRegistryCatalog, Workspace } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DeleteDialog, DialogActions, errorText, fieldValue, Overlay, useLoad } from './control-ui.tsx'
import { setUiPlugin, useUiPlugins } from './plugins.tsx'
const AutomationHistory = lazy(() => import('./AutomationHistory.tsx').then(module => ({ default: module.AutomationHistory })))

export function PluginsPage() {
  const plugins = useUiPlugins()
  const [adding, setAdding] = useState(false)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const removed = plugins.filter(plugin => !plugin.installed)

  async function change(id: string, installed: boolean) {
    setPending(id)
    setError('')
    try { await setUiPlugin(id, installed); setAdding(false) }
    catch (cause) { setError(errorText(cause)) }
    finally { setPending('') }
  }

  return <div className="control-list">
    <div className="control-heading">
      <h2>Plugins</h2>
      {removed.length > 0 && <CollectionAction action="Add" item="plugin" onClick={() => { setError(''); setAdding(true) }} />}
    </div>
    {!adding && error && <p role="alert">{error}</p>}
    {[
      { label: 'Built-in', items: plugins.filter(plugin => !plugin.optional && plugin.installed) },
      { label: 'Installed', items: plugins.filter(plugin => plugin.optional && plugin.installed) },
    ].map(group => <section key={group.label} className="plugin-group" aria-label={group.label}>
      <h2>{group.label}</h2>
      <div className="control-grid">
        {group.items.map(plugin => <article className="control-card plugin-card" key={plugin.id}>
          <div className="plugin-card-head">
            <span className="plugin-icon-box" aria-hidden="true"><Blocks size={15} /></span>
            <div className="plugin-card-body">
              <h3>{plugin.name}</h3>
              <p className="control-muted">{plugin.description}</p>
            </div>
          </div>
          {plugin.optional && <button className="btn btn-ghost icon-button destructive-trigger plugin-uninstall" type="button" disabled={Boolean(pending)}
              aria-label={`Uninstall ${plugin.name}`} title={pending === plugin.id ? 'Uninstalling…' : `Uninstall ${plugin.name}`}
              onClick={() => void change(plugin.id, false)}><Trash2 size={15} aria-hidden="true" /></button>}
        </article>)}
      </div>
      {group.items.length === 0 && <p className="control-empty">No installed plugins</p>}
    </section>)}
    {adding && <Overlay title="Add plugin" busy={Boolean(pending)} close={() => { setError(''); setAdding(false) }}>
      {error && <p className="control-message" role="alert">{error}</p>}
      <div className="plugin-options">{removed.map(plugin => <article className="control-card plugin-option-card" key={plugin.id}>
        <span className="plugin-icon-box" aria-hidden="true"><Blocks size={15} /></span>
        <div className="grow"><h3>{plugin.name}</h3><p className="control-muted">{plugin.description}</p></div>
        <button className="btn btn-primary" type="button" disabled={Boolean(pending)}
          onClick={() => void change(plugin.id, true)}>{pending === plugin.id ? 'Installing…' : 'Install'}<span className="sr-only"> {plugin.name}</span></button>
      </article>)}</div>
    </Overlay>}
  </div>
}

export function SkillsPage({ workspace, revision, useSkill }: { workspace: string; revision: number; useSkill: (content: string) => void }) {
  const load = useCallback(() => controls.skills(workspace, true), [workspace, revision])
  const { data, setData, error, setError } = useLoad(load)
  const [view, setView] = useState<'installed' | 'discover'>('installed')
  const [query, setQuery] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [pendingId, setPendingId] = useState('')
  const [opened, setOpened] = useState<Awaited<ReturnType<typeof controls.skill>>>()
  const [catalog, setCatalog] = useState<SkillRegistryCatalog>()
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogError, setCatalogError] = useState('')
  const [installingId, setInstallingId] = useState('')

  const loadCatalog = useCallback(async (search = query) => {
    setCatalogLoading(true)
    setCatalogError('')
    try {
      setCatalog(await controls.skillRegistry(search, workspace))
    } catch (cause) {
      setCatalogError(errorText(cause))
    } finally {
      setCatalogLoading(false)
    }
  }, [query, workspace])

  useEffect(() => {
    if (view === 'discover') void loadCatalog()
  }, [view, revision, loadCatalog])

  const hiddenCount = data?.filter(item => item.hidden).length ?? 0
  const items = data
    ?.filter(item => showHidden || !item.hidden)
    .filter(item => (item.name + ' ' + item.description).toLowerCase().includes(query.trim().toLowerCase()))

  async function reload() {
    setReloading(true)
    setError('')
    try {
      if (view === 'discover') {
        await loadCatalog()
      } else {
        setData(await controls.skills(workspace, true))
      }
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setReloading(false)
    }
  }

  async function installEntry(entry: SkillCatalogEntry, overwrite = false) {
    setInstallingId(entry.id)
    setCatalogError('')
    try {
      await controls.installSkill({
        name: entry.name,
        sourceKind: entry.sourceKind,
        installRef: entry.installRef,
        content: entry.content,
        workspace,
        overwrite,
      })
      const [freshSkills, freshCatalog] = await Promise.all([
        controls.skills(workspace, true),
        controls.skillRegistry(query, workspace),
      ])
      setData(freshSkills)
      setCatalog(freshCatalog)
    } catch (cause) {
      setCatalogError(errorText(cause))
    } finally {
      setInstallingId('')
    }
  }

  async function uninstallEntry(entry: SkillCatalogEntry) {
    setInstallingId(entry.id)
    setCatalogError('')
    try {
      await controls.uninstallSkill(entry.name, workspace)
      const [freshSkills, freshCatalog] = await Promise.all([
        controls.skills(workspace, true),
        controls.skillRegistry(query, workspace),
      ])
      setData(freshSkills)
      setCatalog(freshCatalog)
    } catch (cause) {
      setCatalogError(errorText(cause))
    } finally {
      setInstallingId('')
    }
  }

  async function toggleHidden(id: string, hidden: boolean) {
    setPendingId(id)
    setError('')
    try {
      await controls.setSkillHidden(id, hidden)
      setData(current => current?.map(item => item.id === id ? { ...item, hidden } : item))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setPendingId('')
    }
  }

  return <div className="control-list">
    <div className="control-heading">
      <div className="skills-heading-group">
        <h2>{view === 'discover' ? 'Discover skills' : 'Available skills'}</h2>
        <div className="app-tabs" role="tablist" aria-label="Skills views">
          <button type="button" role="tab" aria-selected={view === 'installed'} onClick={() => setView('installed')}>Installed</button>
          <button type="button" role="tab" aria-selected={view === 'discover'} onClick={() => setView('discover')}>Discover</button>
        </div>
      </div>
      <div className="control-actions">
        <label className="control-search"><Search size={15} /><input aria-label="Search skills" placeholder="Search skills" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <button className="btn btn-ghost btn-sm" type="button" disabled={reloading || catalogLoading} onClick={() => void reload()}>
          <RefreshCw size={14} aria-hidden="true" /> {reloading || catalogLoading ? 'Reloading…' : 'Reload'}
        </button>
        {view === 'installed' && <label className="aux-toggle-label visibility-toggle">
          <input className="toggle toggle-sm" type="checkbox" role="switch"
            aria-label="Show hidden skills"
            checked={showHidden} onChange={event => setShowHidden(event.target.checked)} />
          <span>Show hidden{hiddenCount > 0 ? ` (${hiddenCount})` : ''}</span>
        </label>}
      </div>
    </div>
    {view === 'installed' ? <>
      {error && <p role="alert">{error}</p>}
      {items?.length === 0 && <p className="control-empty">No matching skills</p>}
      {items && items.length > 0 && <div className="control-grid">
        {items.map(skill => <SkillCard key={skill.id} skill={skill} busy={pendingId === skill.id}
          toggleHidden={() => void toggleHidden(skill.id, !skill.hidden)}
          open={async () => {
            try { setOpened(await controls.skill(skill.id, workspace)) } catch (cause) { setError(errorText(cause)) }
          }} />)}
      </div>}
    </> : <>
      {catalog && <p className="control-muted">Install target: <code>{catalog.installDirectory}</code></p>}
      {catalogError && <p role="alert">{catalogError}</p>}
      {catalog?.warnings.map(warning => <p key={warning} role="status" className="control-muted">Registry warning: {warning}</p>)}
      {catalogLoading && !catalog && <p className="control-muted" role="status">Loading skill registries…</p>}
      {catalog && catalog.entries.length === 0 && <p className="control-empty">No matching skills in enabled registries</p>}
      {catalog && catalog.entries.length > 0 && <div className="control-grid">
        {catalog.entries.map(entry => <article key={entry.id} className="control-card skill-discover-card">
          <div className="control-card-head">
            <BookOpen size={16} aria-hidden="true" />
            <strong>{entry.name}</strong>
            <span className="skill-discover-badge" data-kind={entry.sourceKind}>{entry.source}</span>
          </div>
          {entry.description && <p className="control-card-desc">{entry.description}</p>}
          <div className="skill-discover-footer">
            <span className="control-muted">{entry.maintainer ? `by ${entry.maintainer}` : entry.installRef}</span>
            {entry.installed ? <div className="skill-discover-actions">
              <span className="skill-installed-tag"><Check size={13} aria-hidden="true" />Installed</span>
              <button className="btn btn-ghost btn-xs destructive-trigger" type="button"
                disabled={installingId === entry.id} onClick={() => void uninstallEntry(entry)}>
                {installingId === entry.id ? 'Removing…' : 'Uninstall'}
              </button>
            </div> : <button className="btn btn-primary btn-xs" type="button"
              disabled={installingId === entry.id} onClick={() => void installEntry(entry)}>
              <Download size={13} aria-hidden="true" />{installingId === entry.id ? 'Installing…' : 'Install'}
            </button>}
          </div>
        </article>)}
      </div>}
    </>}
    {opened && <Overlay title={opened.name} close={() => setOpened(undefined)}>
      <pre className="skill-preview">{opened.content}</pre>
      <div className="control-actions dialog-actions"><button className="btn btn-primary" type="button"
        onClick={() => useSkill(opened.content)}>Use in new chat</button></div>
    </Overlay>}
  </div>
}

function SkillCard({ skill, busy, toggleHidden, open }: { skill: Skill; busy: boolean; toggleHidden: () => void; open: () => void }) {
  const id = useId()
  const [show, setShow] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const description = useRef<HTMLParagraphElement>(null)
  const tooltip = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const card = button.current
    const popup = tooltip.current
    if (!show || !card || !popup) return
    function position() {
      if (!card || !popup) return
      const bounds = card.getBoundingClientRect()
      const above = bounds.top - 8
      const below = window.innerHeight - bounds.bottom - 8
      const placeAbove = popup.scrollHeight > below && above > below
      popup.style.maxHeight = `${Math.max(0, placeAbove ? above : below)}px`
      popup.style.left = `${Math.max(8, Math.min(bounds.left, window.innerWidth - popup.offsetWidth - 8))}px`
      popup.style.top = `${placeAbove ? bounds.top - popup.offsetHeight + 1 : bounds.bottom - 1}px`
    }
    popup.showPopover()
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      if (popup.matches(':popover-open')) popup.hidePopover()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [show])

  function reveal() {
    const text = description.current
    setShow(Boolean(text && text.scrollHeight > text.clientHeight + 1))
  }
  function leave(relatedTarget: EventTarget | null) {
    if (relatedTarget instanceof Node && (tooltip.current?.contains(relatedTarget) || button.current?.contains(relatedTarget))) return
    if (!button.current?.matches(':focus-visible')) setShow(false)
  }

  return <div className="skill-card-wrap" data-hidden={skill.hidden ? 'true' : undefined}>
    <button className="control-card skill-row" type="button" ref={button} onClick={() => { setShow(false); open() }}
      aria-labelledby={`${id}-name`} aria-describedby={skill.description ? `${id}-description` : undefined}
      onPointerEnter={event => { if (event.pointerType !== 'touch') reveal() }}
      onPointerLeave={event => leave(event.relatedTarget)}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) reveal() }}
      onBlur={() => setShow(false)}
      onKeyDown={event => { if (event.key === 'Escape') setShow(false) }}>
      <span className="plugin-icon-box" aria-hidden="true"><BookOpen size={15} /></span>
      <div className="skill-card-body">
        <div className="skill-card-title">
          <h3 id={`${id}-name`}>{skill.name}</h3>
          <span className="plugin-meta-tag">{skill.source}{skill.hidden ? ' · Hidden' : ''}</span>
        </div>
        {skill.description && <p className="control-muted" id={`${id}-description`} ref={description}>{skill.description}</p>}
      </div>
    </button>
    <button className="btn btn-ghost icon-button skill-visibility-toggle" type="button" disabled={busy}
      aria-label={skill.hidden ? `Show ${skill.name}` : `Hide ${skill.name}`}
      title={skill.hidden ? `Show ${skill.name}` : `Hide ${skill.name}`}
      onClick={() => { setShow(false); toggleHidden() }}>
      {skill.hidden ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
    </button>
    {show && <div className="control-card skill-tooltip" role="tooltip" ref={tooltip} popover="manual"
      onPointerLeave={event => leave(event.relatedTarget)}>{skill.description}</div>}
  </div>
}

export function AutomationsPage({ workspace, workspaces, openSession, changed }: {
  workspace: string; workspaces: Workspace[]; openSession: (id: number, trace?: string) => void; changed: () => void
}) {
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState('')
  const [deleting, setDeleting] = useState<Automation>()
  const [history, setHistory] = useState<Automation>()
  const { data, setData, error, setError } = useLoad(controls.automations, busy || adding || deleting ? 0 : 5000)
  return <div className="control-list">
    <div className="control-heading"><h2>Scheduled tasks</h2><CollectionAction item="automation" onClick={() => setAdding(true)} /></div>
    {error && <p role="alert">{error}</p>}
    {data?.length === 0 && <p className="control-empty">No automations yet</p>}
    {Boolean(data?.length) && <div className="collection-table-scroll" role="region" aria-label="Scroll scheduled tasks" tabIndex={0}>
      <table className="table collection-table" aria-label="Scheduled tasks">
        <thead><tr>
          <th scope="col">Name</th><th scope="col">Workspace</th><th scope="col">Schedule</th>
          <th scope="col">Status</th><th scope="col">Next run</th><th scope="col">Actions</th>
        </tr></thead>
        <tbody>{data?.map(item => <tr key={item.id}>
          <th scope="row"><span>{item.name}</span>{item.lastError && <p className="automation-error" role="alert">{item.lastError}</p>}</th>
          <td>{workspaces.find(workspace => workspace.id === item.workspace)?.label ?? 'Unavailable workspace'}</td>
          <td>Every {item.intervalMinutes} min</td>
          <td><span className="status-label" data-status={item.enabled ? 'active' : 'paused'}>
            <span className="status status-dot" aria-hidden="true" />{item.enabled ? 'Active' : 'Paused'}
          </span></td>
          <td>{item.enabled ? <time dateTime={new Date(item.nextAt).toISOString()}>{new Date(item.nextAt).toLocaleString()}</time> : '—'}</td>
          <td><div className="control-actions collection-actions">
            <button className="btn btn-ghost icon-button" type="button" disabled={Boolean(busy)}
              aria-label={`Run now: ${item.name}`} title="Run now" onClick={() => void update(item.id, { action: 'run' })}>
              <Play size={15} aria-hidden="true" /></button>
            <button className="btn btn-ghost icon-button" type="button" disabled={Boolean(busy)}
              aria-label={`${item.enabled ? 'Pause' : 'Resume'}: ${item.name}`} title={item.enabled ? 'Pause' : 'Resume'}
              onClick={() => void update(item.id, { action: 'enable', enabled: !item.enabled })}>
              {item.enabled ? <Pause size={15} aria-hidden="true" /> : <PlayCircle size={15} aria-hidden="true" />}</button>
            <button className="btn btn-ghost icon-button" type="button" aria-label={`Run history for ${item.name}`}
              title="Run history" onClick={() => setHistory(item)}><History size={15} aria-hidden="true" /></button>
            {!item.enabled && <button className="btn btn-ghost icon-button destructive-trigger" type="button" disabled={Boolean(busy)}
              aria-label={`Delete task: ${item.name}`} title="Delete task" onClick={() => setDeleting(item)}><Trash2 size={15} aria-hidden="true" /></button>}
          </div></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {deleting && <DeleteDialog title="Delete scheduled task?"
      description={<>Delete <strong>{deleting.name}</strong> from Scheduled tasks?</>}
      close={() => setDeleting(undefined)}
      remove={async () => { setData(await controls.automation(deleting.id, { action: 'delete' })) }} />}
    {adding && <AutomationDialog workspace={workspace} workspaces={workspaces} close={() => setAdding(false)}
      saved={item => { setData(current => [...(current ?? []), item]); setAdding(false) }} />}
    {history && <Suspense fallback={<Overlay title="Run history" close={() => setHistory(undefined)}>
      <p className="control-muted">Loading runs…</p>
    </Overlay>}>
      <AutomationHistory item={history} openSession={openSession} close={() => setHistory(undefined)} />
    </Suspense>}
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
  return <Overlay title="New automation" close={close} busy={busy}>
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
      <DialogActions action="Create" close={close} busy={busy} />
    </form>
  </Overlay>
}
