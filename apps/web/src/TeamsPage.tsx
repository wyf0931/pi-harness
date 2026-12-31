import { Fragment, useCallback, useState } from 'react'
import { ChevronDown, Compass, MessageSquarePlus, Pencil, Plus, Trash2, UsersRound } from 'lucide-react'
import { DEFAULT_PROFILE_ID, DEFAULT_TEAM_BUDGET, MAX_TEAM_MEMBERS } from '../../../packages/protocol/index.ts'
import type { AgentProfile, AgentTeam, ExternalEngineView, TeamBudget } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DeleteDialog, DialogActions, errorText, fieldValue, IconAction, Overlay, useLoad } from './control-ui.tsx'
import { EmptyState } from './EmptyState.tsx'
import { useI18n } from './i18n/index.ts'
import { RegistryDiscover, RegistryDiscoverToolbar, useRegistryDiscover } from './RegistryDiscover.tsx'
import { Select } from './SelectMenu.tsx'
import { useToast } from './Toast.tsx'

function formatBudgetSummary(budget?: TeamBudget) {
  if (!budget) return undefined
  const parts: string[] = []
  if (budget.maxDurationMs !== undefined) {
    const mins = Math.round(budget.maxDurationMs / 60_000)
    parts.push(mins >= 1 ? `${mins}m` : `${Math.max(1, Math.round(budget.maxDurationMs / 1000))}s`)
  }
  if (budget.maxTotalTokens !== undefined) {
    const tok = budget.maxTotalTokens
    parts.push(tok >= 1_000_000 ? `${(tok / 1_000_000).toFixed(1)}M tok` : tok >= 1000 ? `${Math.round(tok / 1000)}k tok` : `${tok} tok`)
  }
  if (budget.maxDelegations !== undefined) parts.push(`${budget.maxDelegations} del`)
  if (budget.maxChildTurns !== undefined) parts.push(`${budget.maxChildTurns} turns`)
  return parts.length ? parts.join(' · ') : undefined
}

export function TeamsPage({ teams, profiles, added, removed, changed, startChat }: {
  teams: AgentTeam[]; profiles: AgentProfile[]; added: (team: AgentTeam) => void; removed?: (id: string) => void; changed?: () => void; startChat?: (id: string) => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const [view, setView] = useState<'installed' | 'discover'>('installed')
  const [editor, setEditor] = useState<'new' | AgentTeam>()
  const [deleting, setDeleting] = useState<AgentTeam>()
  const loadExternal = useCallback(() => controls.externalAgents(false), [])
  const externalOverview = useLoad(loadExternal)
  const externalEngines = externalOverview.data?.engines ?? []
  const registry = useRegistryDiscover({
    kind: 'team',
    enabled: view === 'discover',
    onChanged: async () => { changed?.() },
  })
  const profileName = (id: string) => {
    const builtin = profiles.find(profile => profile.id === id)
    if (builtin) return builtin.name
    const ext = externalEngines.find(engine => engine.profileId === id)
    if (ext) return `${ext.displayName} (${t('externalAgents.cliBadge')})`
    return t('teams.unavailableProfile')
  }
  return <div className="control-list">
    <div className="control-heading">
      <div className="skills-heading-group">
        <h2>{view === 'discover' ? t('registry.discoverTeams') : t('teams.heading')}</h2>
        <div className="app-tabs" role="tablist" aria-label={t('registry.teamsViewsAria')}>
          <button type="button" role="tab" aria-selected={view === 'installed'} onClick={() => setView('installed')}>{t('skills.tabInstalled')}</button>
          <button type="button" role="tab" aria-selected={view === 'discover'} onClick={() => setView('discover')}>{t('skills.tabDiscover')}</button>
        </div>
      </div>
      {view === 'discover'
        ? <div className="control-actions"><RegistryDiscoverToolbar controller={registry} /></div>
        : <CollectionAction item="team" ariaLabel={t('teams.newTeam')} onClick={() => setEditor('new')} />}
    </div>
    {view === 'discover' ? <RegistryDiscover controller={registry} /> : <>
      {!teams.length && <EmptyState
        icon={<UsersRound size={22} />}
        title={t('empty.teamsTitle')}
        description={t('empty.teamsDesc')}
        primaryAction={{ label: t('teams.newTeam'), icon: <Plus size={15} aria-hidden="true" />, onClick: () => setEditor('new') }}
        secondaryAction={{ label: t('empty.browseDiscover'), icon: <Compass size={15} aria-hidden="true" />, onClick: () => setView('discover') }}
      />}
      <div className="control-grid">
        {teams.map(team => <article className="control-card surface-card profile-card" key={team.id}>
          <div className="control-row">
            <UsersRound size={18} aria-hidden="true" />
            <h3 className="grow">{team.name}</h3>
            {startChat && <IconAction label={`${t('teams.startChat')}: ${team.name}`} tip={t('teams.startChat')} onClick={() => startChat(team.id)}>
              <MessageSquarePlus size={16} aria-hidden="true" />
            </IconAction>}
            <IconAction label={`${t('teams.editTeam')}: ${team.name}`} tip={t('common.edit')} onClick={() => setEditor(team)}>
              <Pencil size={16} aria-hidden="true" />
            </IconAction>
            <button className="btn btn-ghost icon-button destructive-trigger" type="button"
              aria-label={`${t('common.delete')}: ${team.name}`} title={t('common.delete')}
              onClick={() => setDeleting(team)}>
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </div>
          <p className="control-muted">
            {team.mode === 'orchestrator'
              ? t('teams.orchestratorMode')
              : team.mode === 'sequential'
                ? t('teams.sequentialHandoff')
                : t('teams.parallelCollaboration')}
            {' · '}{t('teams.membersCount', { count: team.members.length })}
          </p>
          <p>{t('teams.leader')} · {profileName(team.leaderProfileId)}</p>
          {formatBudgetSummary(team.budget) && (
            <p className="control-muted">{t('teams.budgetSummary', { summary: formatBudgetSummary(team.budget)! })}</p>
          )}
          <details className="profile-details">
            <summary>{t('teams.workflow')} <ChevronDown size={14} aria-hidden="true" /></summary>
            {team.workflow && <p>{team.workflow}</p>}
            <ul className="team-roster">{team.members.map(member => <li key={member.role}>
              <strong>{member.role}</strong> · {profileName(member.profileId)}
              <p className="control-muted">{member.artifact}{member.handoff && ' · ' + member.handoff}</p>
            </li>)}</ul>
          </details>
        </article>)}
      </div>
    </>}
    {editor && <TeamDialog initial={editor === 'new' ? undefined : editor} profiles={profiles} externalEngines={externalEngines} close={() => setEditor(undefined)}
      saved={team => { added(team); setEditor(undefined); toast.success(t('toast.teamSaved')) }} />}
    {deleting && <DeleteDialog title={t('teams.deleteTeamTitle')} action="Delete"
      description={t('teams.deleteTeamDesc', { name: deleting.name })}
      close={() => setDeleting(undefined)} remove={async () => {
        await controls.removeTeam(deleting.id)
        removed?.(deleting.id)
        toast.info(t('toast.teamDeleted'))
      }} />}
  </div>
}

function newMember() {
  return { id: crypto.randomUUID(), profileId: DEFAULT_PROFILE_ID, role: '', artifact: '', handoff: '' }
}

function TeamDialog({ initial, profiles, externalEngines, close, saved }: {
  initial?: AgentTeam; profiles: AgentProfile[]; externalEngines: ExternalEngineView[]; close: () => void; saved: (team: AgentTeam) => void
}) {
  const { t } = useI18n()
  const [members, setMembers] = useState(() => initial?.members.length
    ? initial.members.map(member => ({ id: crypto.randomUUID(), ...member }))
    : [newMember()])
  const [mode, setMode] = useState<AgentTeam['mode']>(initial?.mode ?? 'sequential')
  const [seedParallel, setSeedParallel] = useState(!initial)
  const [editingId, setEditingId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const choices = profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)
  const selectableExternals = externalEngines.filter(engine =>
    engine.config.enabled || members.some(member => member.profileId === engine.profileId))
  const memberChoices = selectableExternals.length > 0
    ? <>
        <optgroup label={t('teams.groupBuiltinAgents')}>{choices}</optgroup>
        <optgroup label={t('teams.groupLocalClis')}>
          {selectableExternals.map(engine => (
            <option key={engine.profileId} value={engine.profileId}>
              {engine.displayName} · {t('externalAgents.cliBadge')}
            </option>
          ))}
        </optgroup>
      </>
    : choices
  const memberProfileLabel = (id: string) => {
    const builtin = profiles.find(profile => profile.id === id)
    if (builtin) return builtin.name
    const ext = externalEngines.find(engine => engine.profileId === id)
    if (ext) return `${ext.displayName} · ${t('externalAgents.cliBadge')}`
    return t('teams.unavailableProfile')
  }
  const treeLayout = mode === 'parallel' || mode === 'orchestrator'
  const editingIndex = members.findIndex(member => member.id === editingId)
  const editingMember = members[editingIndex]

  function updateMember(update: Partial<Omit<ReturnType<typeof newMember>, 'id'>>) {
    setSeedParallel(false)
    setError('')
    setMembers(items => items.map(member => member.id === editingId ? { ...member, ...update } : member))
  }

  function addMember(index: number) {
    const member = newMember()
    setSeedParallel(false)
    setMembers(items => [...items.slice(0, index), member, ...items.slice(index)])
    setEditingId(member.id)
  }

  function removeMember(index: number) {
    const member = members[index]
    const neighbor = members[index - 1] ?? members[index + 1]
    document.getElementById(`team-member-${neighbor.id}`)?.focus()
    setMembers(items => items.filter(item => item.id !== member.id))
    if (editingId === member.id) setEditingId(undefined)
    setError('')
  }

  function addButton(index: number) {
    const label = index === members.length ? t('teams.addMember') : t('teams.addMemberAfter', { index })
    return <button className="btn btn-outline btn-circle icon-button team-insert" aria-label={label} title={label}
      type="button" onClick={() => addMember(index)}><Plus size={16} aria-hidden="true" /></button>
  }

  return <Overlay title={initial ? t('teams.editTeam') : t('teams.newTeam')} className="team-dialog" close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      const incomplete = members.findIndex(member => !member.role.trim() || !member.artifact.trim())
      if (incomplete >= 0) {
        setEditingId(members[incomplete].id)
        setError(t('teams.memberIncompleteError', { index: incomplete + 1 }))
        return
      }
      setBusy(true)
      setError('')
      try {
        const rawDurationMin = fieldValue(form, 'maxDurationMinutes').trim()
        const rawMaxTokens = fieldValue(form, 'maxTotalTokens').trim()
        const rawMaxDelegations = fieldValue(form, 'maxDelegations').trim()
        const rawMaxChildTurns = fieldValue(form, 'maxChildTurns').trim()
        const maxDurationMs = rawDurationMin ? Math.round(Number(rawDurationMin) * 60_000) : undefined
        const maxTotalTokens = rawMaxTokens ? Math.round(Number(rawMaxTokens)) : undefined
        const maxDelegations = rawMaxDelegations ? Math.round(Number(rawMaxDelegations)) : undefined
        const maxChildTurns = rawMaxChildTurns ? Math.round(Number(rawMaxChildTurns)) : undefined
        if (maxDurationMs !== undefined && (!Number.isFinite(maxDurationMs) || maxDurationMs <= 0)) {
          setError(t('teams.budgetDurationInvalid'))
          return
        }
        if (maxTotalTokens !== undefined && (!Number.isFinite(maxTotalTokens) || maxTotalTokens <= 0)) {
          setError(t('teams.budgetTokensInvalid'))
          return
        }
        if (maxDelegations !== undefined && (!Number.isFinite(maxDelegations) || maxDelegations < 1 || maxDelegations > 100)) {
          setError(t('teams.budgetDelegationsInvalid'))
          return
        }
        if (maxChildTurns !== undefined && (!Number.isFinite(maxChildTurns) || maxChildTurns < 1 || maxChildTurns > 200)) {
          setError(t('teams.budgetChildTurnsInvalid'))
          return
        }
        const budget: TeamBudget | undefined = maxDurationMs !== undefined || maxTotalTokens !== undefined || maxDelegations !== undefined || maxChildTurns !== undefined
          ? {
              ...(maxDurationMs !== undefined ? { maxDurationMs } : {}),
              ...(maxTotalTokens !== undefined ? { maxTotalTokens } : {}),
              ...(maxDelegations !== undefined ? { maxDelegations } : {}),
              ...(maxChildTurns !== undefined ? { maxChildTurns } : {}),
            }
          : undefined
        const payload = {
          name: fieldValue(form, 'name'), workflow: fieldValue(form, 'workflow'), mode, leaderProfileId: fieldValue(form, 'leader'),
          members: members.map(({ profileId, role, artifact, handoff }) => ({ profileId, role, artifact, handoff })),
          ...(budget ? { budget } : {}),
        }
        saved(initial ? await controls.saveTeam(initial.id, payload) : await controls.addTeam(payload))
      } catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <div className="profile-basic">
        <label>{t('teams.teamName')}<input className="input" name="name" required maxLength={80} defaultValue={initial?.name ?? ''} /></label>
        <div className="control-form-field">
          <span className="control-form-label">{t('teams.collaborationMode')}</span>
          <Select ariaLabel={t('teams.collaborationMode')} ariaDescribedBy="team-mode-hint" value={mode}
            onChange={value => {
              const next: AgentTeam['mode'] = value === 'parallel' ? 'parallel' : value === 'orchestrator' ? 'orchestrator' : 'sequential'
              if ((next === 'parallel' || next === 'orchestrator') && seedParallel) {
                setMembers([...members, newMember()])
                setSeedParallel(false)
              }
              setMode(next)
            }}>
            <option value="sequential">{t('teams.sequentialHandoff')}</option>
            <option value="parallel">{t('teams.parallelCollaboration')}</option>
            <option value="orchestrator">{t('teams.orchestratorMode')}</option>
          </Select>
        </div>
        <label className="profile-basic-wide">{t('teams.workflowInstructions')}
          <textarea className="textarea" name="workflow" rows={2} maxLength={8000} defaultValue={initial?.workflow ?? ''} />
        </label>
        <details className="surface-disclosure profile-basic-wide team-budget-disclosure" open={Boolean(initial?.budget)}>
          <summary className="surface-disclosure-summary">
            <span className="surface-disclosure-heading">
              <span>{t('teams.budgetSectionTitle')}</span>
              <span className="control-muted">
                {initial
                  ? (formatBudgetSummary(initial.budget) ?? t('teams.budgetUnlimitedSummary'))
                  : (formatBudgetSummary(DEFAULT_TEAM_BUDGET) ?? t('teams.budgetDefaultSummary'))}
              </span>
            </span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="surface-disclosure-body team-budget-fields">
            <div className="team-budget-grid">
              <label>{t('teams.budgetMaxDuration')}
                <input className="input" type="number" name="maxDurationMinutes" min={1} max={1440} step="any"
                  placeholder={t('teams.budgetOptionalPlaceholder')}
                  aria-describedby="team-budget-hint"
                  defaultValue={initial
                    ? (initial.budget?.maxDurationMs !== undefined ? Math.round(initial.budget.maxDurationMs / 60_000) : '')
                    : Math.round((DEFAULT_TEAM_BUDGET.maxDurationMs ?? 0) / 60_000)} />
              </label>
              <label>{t('teams.budgetMaxTokens')}
                <input className="input" type="number" name="maxTotalTokens" min={1} max={100000000} step={1}
                  placeholder={t('teams.budgetOptionalPlaceholder')}
                  aria-describedby="team-budget-hint"
                  defaultValue={initial ? (initial.budget?.maxTotalTokens ?? '') : (DEFAULT_TEAM_BUDGET.maxTotalTokens ?? '')} />
              </label>
              <label>{t('teams.budgetMaxDelegations')}
                <input className="input" type="number" name="maxDelegations" min={1} max={100} step={1}
                  placeholder={t('teams.budgetOptionalPlaceholder')}
                  aria-describedby="team-budget-hint"
                  defaultValue={initial ? (initial.budget?.maxDelegations ?? '') : (DEFAULT_TEAM_BUDGET.maxDelegations ?? '')} />
              </label>
              <label>{t('teams.budgetMaxChildTurns')}
                <input className="input" type="number" name="maxChildTurns" min={1} max={200} step={1}
                  placeholder={t('teams.budgetOptionalPlaceholder')}
                  aria-describedby="team-budget-hint"
                  defaultValue={initial ? (initial.budget?.maxChildTurns ?? '') : (DEFAULT_TEAM_BUDGET.maxChildTurns ?? '')} />
              </label>
            </div>
            <p className="control-muted" id="team-budget-hint">{t('teams.budgetHint')}</p>
          </div>
        </details>
      </div>
      <section className="team-members" aria-labelledby="team-members-title">
        <h3 id="team-members-title">{t('teams.members')}</h3>
        <p className="control-muted" id="team-mode-hint">
          {mode === 'orchestrator' ? t('teams.orchestratorHint') : mode === 'parallel' ? t('teams.parallelHint') : t('teams.sequentialHint')}
        </p>
        <div className="team-diagram" role="region" aria-label={treeLayout ? (mode === 'orchestrator' ? t('teams.orchestratorTreeAria') : t('teams.parallelTreeAria')) : t('teams.sequentialPipelineAria')} tabIndex={0}>
          <div className={treeLayout ? 'team-layout team-tree' : 'team-layout team-pipeline'}>
            <div className="control-form-field team-leader">
              <span className="control-form-label">{treeLayout ? t('teams.leader') : t('teams.leaderProfile')}</span>
              <Select ariaLabel={t('teams.leaderProfile')} name="leader" defaultValue={initial?.leaderProfileId ?? DEFAULT_PROFILE_ID}>{choices}</Select>
            </div>
            <div className="team-nodes">
              {members.map((member, index) => <Fragment key={member.id}>
                <div className="team-branch">
                  <div className="team-member">
                    <button className="btn btn-outline team-node" id={`team-member-${member.id}`} type="button"
                      aria-label={t('teams.editMember', { index: index + 1 })} aria-expanded={editingId === member.id}
                      aria-controls={editingId === member.id ? `team-editor-${member.id}` : undefined}
                      onClick={() => setEditingId(editingId === member.id ? undefined : member.id)}>
                      <span className="team-node-heading">
                        <strong>{member.role || t('teams.memberNumber', { index: index + 1 })}</strong><Pencil size={13} aria-hidden="true" />
                      </span>
                      <span>{memberProfileLabel(member.profileId)}</span>
                      {member.artifact && <span>{t('teams.deliverable')} · {member.artifact}</span>}
                      {member.handoff && <span>{t('teams.handoff')} · {member.handoff}</span>}
                    </button>
                    {members.length > 1 && <button className="btn btn-ghost icon-button destructive-trigger team-remove"
                      type="button" aria-label={t('teams.removeMemberIndex', { index: index + 1 })}
                      title={t('teams.removeMemberTitle', { name: member.role || t('teams.memberFallback', { index: index + 1 }) })}
                      onClick={() => removeMember(index)}><Trash2 size={15} aria-hidden="true" /></button>}
                  </div>
                </div>
                {!treeLayout && members.length < MAX_TEAM_MEMBERS && addButton(index + 1)}
              </Fragment>)}
              {treeLayout && members.length < MAX_TEAM_MEMBERS && <div className="team-branch team-branch-add">{addButton(members.length)}</div>}
            </div>
          </div>
        </div>
        {editingMember && <fieldset key={editingMember.id} id={`team-editor-${editingMember.id}`} className="fieldset team-seat">
          <legend className="fieldset-legend">{t('teams.memberNumber', { index: editingIndex + 1 })}</legend>
          <div className="profile-basic items-start">
            <div className="control-form-field">
              <span className="control-form-label">{t('teams.memberProfile')}</span>
              <Select ariaLabel={t('teams.memberProfileAria', { index: editingIndex + 1 })}
                value={editingMember.profileId} onChange={profileId => updateMember({ profileId })}>{memberChoices}</Select>
            </div>
            <div className="grid gap-1">
              <label>{t('teams.memberName')}<input className="input" autoFocus required maxLength={80} placeholder={t('teams.memberNamePlaceholder')}
                aria-describedby="team-member-name-hint"
                value={editingMember.role} onChange={event => updateMember({ role: event.target.value })} /></label>
              <p className="control-muted" id="team-member-name-hint">{t('teams.memberNameHint')}</p>
            </div>
            <label className="profile-basic-wide">{t('teams.deliverable')}<input className="input" required maxLength={100} placeholder={t('teams.deliverablePlaceholder')}
              value={editingMember.artifact} onChange={event => updateMember({ artifact: event.target.value })} /></label>
            <label className="profile-basic-wide">{t('teams.handoffInstructions')}<textarea className="textarea" rows={2} maxLength={2000}
              value={editingMember.handoff} onChange={event => updateMember({ handoff: event.target.value })} /></label>
          </div>
          <div className="control-actions">
            <button className="btn btn-ghost" type="button" onClick={() => {
              document.getElementById(`team-member-${editingMember.id}`)?.focus()
              setEditingId(undefined)
            }}>{t('teams.done')}</button>
          </div>
        </fieldset>}
      </section>
      {error && <p role="alert">{error}</p>}
      <DialogActions action={initial ? 'Save' : 'Create'} close={close} busy={busy} />
    </form>
  </Overlay>
}
