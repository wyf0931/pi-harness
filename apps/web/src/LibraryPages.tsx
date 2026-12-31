import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react'
import { BookOpen, ChevronDown, Clock, Compass, Eye, EyeOff, History, Pause, Pencil, Play, PlayCircle, Plus, RefreshCw, Search, Trash2, UserRound } from 'lucide-react'
import { DEFAULT_PROFILE_ID } from '../../../packages/protocol/index.ts'
import type { AgentProfile, Automation, AutomationSchedule, Skill, Workspace } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DeleteDialog, DialogActions, errorText, fieldValue, Overlay, useLoad } from './control-ui.tsx'
import { EmptyState } from './EmptyState.tsx'
import { useI18n } from './i18n/index.ts'
import { RegistryDiscover, RegistryDiscoverToolbar, useRegistryDiscover } from './RegistryDiscover.tsx'
import { Select, SelectMenu } from './SelectMenu.tsx'
import { SkeletonList } from './Skeleton.tsx'
import { useToast } from './Toast.tsx'
const AutomationHistory = lazy(() => import('./AutomationHistory.tsx').then(module => ({ default: module.AutomationHistory })))

export function SkillsPage({ workspace, revision, useSkill }: { workspace: string; revision: number; useSkill: (content: string) => void }) {
  const { t } = useI18n()
  const load = useCallback(() => controls.skills(workspace, true), [workspace, revision])
  const { data, setData, error, setError } = useLoad(load)
  const [view, setView] = useState<'installed' | 'discover'>('installed')
  const [query, setQuery] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [pendingId, setPendingId] = useState('')
  const [opened, setOpened] = useState<Awaited<ReturnType<typeof controls.skill>>>()
  const registry = useRegistryDiscover({
    kind: 'skill',
    workspace,
    query,
    onQueryChange: setQuery,
    revision,
    enabled: view === 'discover',
    onChanged: async () => { setData(await controls.skills(workspace, true)) },
  })

  const hiddenCount = data?.filter(item => item.hidden).length ?? 0
  const items = data
    ?.filter(item => showHidden || !item.hidden)
    .filter(item => (item.name + ' ' + item.description).toLowerCase().includes(query.trim().toLowerCase()))

  async function reload() {
    setReloading(true)
    setError('')
    try {
      setData(await controls.skills(workspace, true))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setReloading(false)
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
        <h2>{view === 'discover' ? t('skills.discoverHeading') : t('skills.availableHeading')}</h2>
        <div className="app-tabs" role="tablist" aria-label={t('skills.viewsAria')}>
          <button type="button" role="tab" aria-selected={view === 'installed'} onClick={() => setView('installed')}>{t('skills.tabInstalled')}</button>
          <button type="button" role="tab" aria-selected={view === 'discover'} onClick={() => setView('discover')}>{t('skills.tabDiscover')}</button>
        </div>
      </div>
      {view === 'discover' ? <div className="control-actions">
        <RegistryDiscoverToolbar controller={registry} />
      </div> : <div className="control-actions">
        <label className="control-search"><Search size={15} /><input aria-label={t('skills.searchPlaceholder')} placeholder={t('skills.searchPlaceholder')} value={query} onChange={event => setQuery(event.target.value)} /></label>
        <button className="btn btn-ghost btn-sm" type="button" disabled={reloading} onClick={() => void reload()}>
          <RefreshCw size={14} aria-hidden="true" /> {reloading ? t('common.reloading') : t('common.reload')}
        </button>
        <label className="aux-toggle-label visibility-toggle">
          <input className="toggle toggle-sm" type="checkbox" role="switch"
            aria-label={t('skills.showHiddenAria')} aria-checked={showHidden}
            checked={showHidden} onChange={event => setShowHidden(event.target.checked)} />
          <span>{t('common.showHidden')}{hiddenCount > 0 ? ` (${hiddenCount})` : ''}</span>
        </label>
      </div>}
    </div>
    {view === 'installed' ? <>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <SkeletonList count={4} label={t('common.loading')} />}
      {items?.length === 0 && (query.trim()
        ? <EmptyState
          icon={<Search size={20} />}
          title={t('skills.empty')}
          description={t('empty.skillsDesc')}
          primaryAction={{ label: t('empty.clearFilters'), variant: 'secondary', onClick: () => setQuery('') }}
        />
        : <EmptyState
          icon={<BookOpen size={22} />}
          title={t('empty.skillsTitle')}
          description={t('empty.skillsDesc')}
          primaryAction={{ label: t('empty.browseDiscover'), icon: <Compass size={15} aria-hidden="true" />, onClick: () => setView('discover') }}
        />)}
      {items && items.length > 0 && <div className="control-grid">
        {items.map(skill => <SkillCard key={skill.id} skill={skill} busy={pendingId === skill.id}
          toggleHidden={() => void toggleHidden(skill.id, !skill.hidden)}
          open={async () => {
            try { setOpened(await controls.skill(skill.id, workspace)) } catch (cause) { setError(errorText(cause)) }
          }} />)}
      </div>}
    </> : <RegistryDiscover controller={registry} />}
    {opened && <Overlay title={opened.name} close={() => setOpened(undefined)}>
      <pre className="skill-preview">{opened.content}</pre>
      <div className="control-actions dialog-actions"><button className="btn btn-primary" type="button"
        onClick={() => useSkill(opened.content)}>{t('skills.useInNewChat')}</button></div>
    </Overlay>}
  </div>
}

function SkillCard({ skill, busy, toggleHidden, open }: { skill: Skill; busy: boolean; toggleHidden: () => void; open: () => void }) {
  const { t } = useI18n()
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
    <button className="control-card surface-card skill-row" type="button" ref={button} onClick={() => { setShow(false); open() }}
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
          <span className="plugin-meta-tag">{skill.source}{skill.hidden ? ` · ${t('common.hidden')}` : ''}</span>
        </div>
        {skill.description && <p className="control-muted" id={`${id}-description`} ref={description}>{skill.description}</p>}
      </div>
    </button>
    <button className="btn btn-ghost icon-button skill-visibility-toggle" type="button" disabled={busy}
      aria-label={skill.hidden ? t('extensions.showItem', { name: skill.name }) : t('extensions.hideItem', { name: skill.name })}
      title={skill.hidden ? t('extensions.showItem', { name: skill.name }) : t('extensions.hideItem', { name: skill.name })}
      onClick={() => { setShow(false); toggleHidden() }}>
      {skill.hidden ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
    </button>
    {show && <div className="control-card skill-tooltip" role="tooltip" ref={tooltip} popover="manual"
      onPointerLeave={event => leave(event.relatedTarget)}>{skill.description}</div>}
  </div>
}

function formatScheduleLabel(item: Automation, t: ReturnType<typeof useI18n>['t']): string {
  const schedule = item.schedule
  if (!schedule || schedule.kind === 'interval') {
    return t('automations.everyMinutes', { minutes: schedule?.intervalMinutes ?? item.intervalMinutes })
  }
  if (schedule.kind === 'daily') {
    return schedule.timezone
      ? t('automations.dailyAtTz', { time: schedule.time, timezone: schedule.timezone })
      : t('automations.dailyAt', { time: schedule.time })
  }
  return schedule.timezone
    ? t('automations.cronExprTz', { expression: schedule.expression, timezone: schedule.timezone })
    : t('automations.cronExpr', { expression: schedule.expression })
}

export function AutomationsPage({ workspace, workspaces, profiles, openSession, changed }: {
  workspace: string; workspaces: Workspace[]; profiles: AgentProfile[]; openSession: (id: number, trace?: string) => void; changed: () => void
}) {
  const { t, formatDateTime } = useI18n()
  const toast = useToast()
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Automation>()
  const [busy, setBusy] = useState('')
  const [deleting, setDeleting] = useState<Automation>()
  const [history, setHistory] = useState<Automation>()
  const profileLoad = useLoad(controls.profiles)
  const availableProfiles = profileLoad.data ?? profiles
  const profileError = profileLoad.error
    ? t('automations.profilesLoadFailed')
    : availableProfiles.length === 0 ? t('automations.noProfiles') : ''
  const { data, setData, error, setError } = useLoad(controls.automations, busy || adding || editing || deleting ? 0 : 5000)
  return <div className="control-list">
    <div className="control-heading"><h2>{t('automations.title')}</h2><CollectionAction item="automation" ariaLabel={t('automations.newTask')} onClick={() => setAdding(true)} /></div>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <SkeletonList count={3} layout="rows" label={t('common.loading')} />}
    {data?.length === 0 && <EmptyState
      icon={<Clock size={22} />}
      title={t('empty.automationsTitle')}
      description={t('empty.automationsDesc')}
      primaryAction={{ label: t('automations.newTask'), icon: <Plus size={15} aria-hidden="true" />, onClick: () => setAdding(true) }}
    />}
    {Boolean(data?.length) && <div className="collection-table-scroll" role="region" aria-label={t('automations.scrollAria')} tabIndex={0}>
      <table className="table collection-table" aria-label={t('automations.title')}>
        <thead><tr>
          <th scope="col">{t('common.name')}</th><th scope="col">{t('sidebar.workspaceLabel')}</th><th scope="col">{t('chat.agentProfile')}</th>
          <th scope="col">{t('automations.colSchedule')}</th>
          <th scope="col">{t('common.status')}</th><th scope="col">{t('automations.colNextRun')}</th><th scope="col">{t('common.actions')}</th>
        </tr></thead>
        <tbody>{data?.map(item => <tr key={item.id}>
          <th scope="row"><span>{item.name}</span>{item.lastError && <p className="automation-error" role="alert">{item.lastError}</p>}</th>
          <td>{workspaces.find(workspace => workspace.id === item.workspace)?.label ?? t('sidebar.unavailableWorkspace')}</td>
          <td>{availableProfiles.find(profile => profile.id === item.profileId)?.name ?? t('teams.unavailableProfile')}</td>
          <td>{formatScheduleLabel(item, t)}</td>
          <td><span className="status-label" data-status={item.enabled ? 'active' : 'paused'}>
            <span className="status status-dot" aria-hidden="true" />{item.enabled ? t('automations.active') : t('automations.paused')}
          </span></td>
          <td>{item.enabled ? <time dateTime={new Date(item.nextAt).toISOString()}>{formatDateTime(item.nextAt, { dateStyle: 'medium', timeStyle: 'short' })}</time> : '—'}</td>
          <td><div className="control-actions collection-actions">
            <button className="btn btn-ghost icon-button" type="button" disabled={Boolean(busy)}
              aria-label={t('automations.runNowAria', { name: item.name })} title={t('automations.runNow')} onClick={() => void update(item.id, { action: 'run' })}>
              <Play size={15} aria-hidden="true" /></button>
            <button className="btn btn-ghost icon-button" type="button" disabled={Boolean(busy)}
              aria-label={item.enabled ? t('automations.pauseAria', { name: item.name }) : t('automations.resumeAria', { name: item.name })}
              title={item.enabled ? t('automations.pause') : t('automations.resume')}
              onClick={() => void update(item.id, { action: 'enable', enabled: !item.enabled })}>
              {item.enabled ? <Pause size={15} aria-hidden="true" /> : <PlayCircle size={15} aria-hidden="true" />}</button>
            <button className="btn btn-ghost icon-button" type="button" aria-label={t('automations.historyAria', { name: item.name })}
              title={t('automations.history')} onClick={() => setHistory(item)}><History size={15} aria-hidden="true" /></button>
            <button className="btn btn-ghost icon-button" type="button" disabled={Boolean(busy)}
              aria-label={t('automations.editTaskAria', { name: item.name })} title={t('automations.editTask')} onClick={() => setEditing(item)}>
              <Pencil size={15} aria-hidden="true" /></button>
            {!item.enabled && <button className="btn btn-ghost icon-button destructive-trigger" type="button" disabled={Boolean(busy)}
              aria-label={t('automations.deleteTaskAria', { name: item.name })} title={t('automations.deleteTask')} onClick={() => setDeleting(item)}><Trash2 size={15} aria-hidden="true" /></button>}
          </div></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {deleting && <DeleteDialog title={t('automations.deleteTaskTitle')}
      description={t('automations.deleteTaskDesc', { name: deleting.name })}
      close={() => setDeleting(undefined)}
      remove={async () => {
        setData(await controls.automation(deleting.id, { action: 'delete' }))
        toast.info(t('toast.automationDeleted'))
      }} />}
    {adding && <AutomationDialog workspace={workspace} workspaces={workspaces} profiles={availableProfiles} profilesError={profileError}
      close={() => setAdding(false)}
      saved={result => {
        if (!Array.isArray(result)) setData(current => [...(current ?? []), result])
        setAdding(false)
        toast.success(t('toast.automationSaved'))
      }} />}
    {editing && <AutomationDialog key={editing.id} initial={editing} workspace={workspace} workspaces={workspaces}
      profiles={availableProfiles} profilesError={profileError} close={() => setEditing(undefined)}
      saved={result => {
        if (Array.isArray(result)) setData(result)
        setEditing(undefined)
        toast.success(t('toast.automationSaved'))
        changed()
      }} />}
    {history && <Suspense fallback={<Overlay title={t('automations.history')} close={() => setHistory(undefined)}>
      <SkeletonList count={3} layout="rows" label={t('automations.loadingRuns')} />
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

function AutomationDialog({ workspace, workspaces, profiles, profilesError, initial, close, saved }: {
  workspace: string; workspaces: Workspace[]; profiles: AgentProfile[]; profilesError?: string
  initial?: Automation; close: () => void; saved: (result: Automation | Automation[]) => void
}) {
  const { t } = useI18n()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [profileId, setProfileId] = useState(initial?.profileId ?? DEFAULT_PROFILE_ID)
  const initialSchedule = initial?.schedule
  const [scheduleKind, setScheduleKind] = useState<AutomationSchedule['kind']>(initialSchedule?.kind ?? (initial ? 'interval' : 'daily'))
  const profilesUnavailable = Boolean(profilesError) || profiles.length === 0
  return <Overlay title={initial ? t('automations.editTask') : t('automations.newTask')} close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      if (profilesUnavailable) { setError(profilesError || t('automations.noProfiles')); return }
      setBusy(true); setError('')
      try {
        let schedule: AutomationSchedule
        let intervalMinutes = initial?.intervalMinutes ?? 1440
        const timezone = String(form.get('timezone') ?? '').trim() || undefined
        if (scheduleKind === 'daily') {
          const time = fieldValue(form, 'dailyTime')
          schedule = timezone ? { kind: 'daily', time, timezone } : { kind: 'daily', time }
          intervalMinutes = 1440
        } else if (scheduleKind === 'cron') {
          const expression = fieldValue(form, 'cronExpression')
          schedule = timezone ? { kind: 'cron', expression, timezone } : { kind: 'cron', expression }
          intervalMinutes = initial?.intervalMinutes ?? 1440
        } else {
          intervalMinutes = Number(form.get('interval'))
          schedule = { kind: 'interval', intervalMinutes }
        }
        const input = {
          name: fieldValue(form, 'name'), workspace: fieldValue(form, 'workspace'),
          intervalMinutes, prompt: fieldValue(form, 'prompt'), profileId, schedule,
        }
        saved(initial
          ? await controls.automation(initial.id, { action: 'update', ...input })
          : await controls.addAutomation(input))
      } catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <label>{t('common.name')}<input className="input" name="name" defaultValue={initial?.name} autoFocus required /></label>
      <div className="control-form-field">
        <span className="control-form-label">{t('sidebar.workspaceLabel')}</span>
        <Select ariaLabel={t('sidebar.workspaceLabel')} name="workspace" required
          defaultValue={initial?.workspace ?? workspace}>
          {workspaces.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </Select>
      </div>
      <div className="control-form-field automation-agent-field">
        <span className="control-form-label">{t('chat.agentProfile')}</span>
        <SelectMenu className="select-control automation-agent-picker" ariaLabel={t('chat.agentProfile')}
          icon={<UserRound size={16} aria-hidden="true" />} value={profileId}
          fallbackLabel={t('teams.unavailableProfile')} disabled={profilesUnavailable || busy}
          groups={[{ label: t('nav.profiles'), options: profiles.map(profile => ({ value: profile.id, label: profile.name })) }]}
          onSelect={setProfileId} />
      </div>
      <div className="automation-schedule-fields">
        <div className="control-form-field automation-agent-field">
          <span className="control-form-label">{t('automations.scheduleType')}</span>
          <Select ariaLabel={t('automations.scheduleType')} name="scheduleKind"
            value={scheduleKind} onChange={value => setScheduleKind(value as AutomationSchedule['kind'])}>
            <option value="daily">{t('automations.scheduleDaily')}</option>
            <option value="interval">{t('automations.scheduleInterval')}</option>
            <option value="cron">{t('automations.scheduleCron')}</option>
          </Select>
        </div>
        {scheduleKind === 'interval' && <label className="control-form-field automation-interval-field">
          <span className="control-form-label">{t('automations.repeatEvery')}</span>
          <input className="input" type="number" name="interval" min="1" max="43200"
            defaultValue={initialSchedule?.kind === 'interval' ? initialSchedule.intervalMinutes : (initial?.intervalMinutes ?? 60)} required />
        </label>}
        {scheduleKind === 'daily' && <label className="control-form-field automation-interval-field">
          <span className="control-form-label">{t('automations.dailyTime')}</span>
          <input className="input" type="time" name="dailyTime"
            defaultValue={initialSchedule?.kind === 'daily' ? initialSchedule.time : '08:00'} required />
        </label>}
        {scheduleKind === 'cron' && <label className="control-form-field automation-interval-field">
          <span className="control-form-label">{t('automations.cronExpression')}</span>
          <input className="input" type="text" name="cronExpression" placeholder="0 8 * * 1-5"
            defaultValue={initialSchedule?.kind === 'cron' ? initialSchedule.expression : '0 8 * * *'} required />
        </label>}
      </div>
      {scheduleKind !== 'interval' && (() => {
        const savedTz = initialSchedule && 'timezone' in initialSchedule ? (initialSchedule.timezone ?? '') : ''
        return (
          <details className="surface-disclosure" open={Boolean(savedTz)}>
            <summary className="surface-disclosure-summary">
              <span className="surface-disclosure-heading">
                <span>{t('automations.timezoneDisclosureTitle')}</span>
                <span className="control-muted">{savedTz || t('automations.timezoneLocalSummary')}</span>
              </span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="surface-disclosure-body">
              <label className="control-form-field">
                <span className="control-form-label">{t('automations.timezoneOptional')}</span>
                <input className="input" type="text" name="timezone" placeholder={t('automations.timezonePlaceholder')}
                  defaultValue={savedTz} />
              </label>
            </div>
          </details>
        )
      })()}
      {profilesError && <p role="alert">{profilesError}</p>}
      <label>{t('automations.prompt')}<textarea className="textarea" name="prompt" rows={4} defaultValue={initial?.prompt} required /></label>
      <p className="control-muted">{t('automations.localHostHint')}</p>
      {error && <p role="alert">{error}</p>}
      <DialogActions action={initial ? 'Save' : 'Create'} close={close} busy={busy} disabled={profilesUnavailable} />
    </form>
  </Overlay>
}
