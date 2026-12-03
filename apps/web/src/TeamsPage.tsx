import { Fragment, useState } from 'react'
import { ChevronDown, Pencil, Plus, Trash2, UsersRound } from 'lucide-react'
import { DEFAULT_PROFILE_ID } from '../../../packages/protocol/index.ts'
import type { AgentProfile, AgentTeam } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DialogActions, errorText, fieldValue, Overlay } from './control-ui.tsx'

export function TeamsPage({ teams, profiles, added }: {
  teams: AgentTeam[]; profiles: AgentProfile[]; added: (team: AgentTeam) => void
}) {
  const [adding, setAdding] = useState(false)
  const profileName = (id: string) => profiles.find(profile => profile.id === id)?.name ?? 'Unavailable profile'
  return <div className="control-list">
    <div className="control-heading">
      <h2>Team orchestration</h2>
      <CollectionAction item="team" onClick={() => setAdding(true)} />
    </div>
    {!teams.length && <p className="control-empty">Create a team to run profiles together in a chat.</p>}
    <div className="control-grid">
      {teams.map(team => <article className="control-card profile-card" key={team.id}>
        <div className="control-row"><UsersRound size={18} aria-hidden="true" /><h3>{team.name}</h3></div>
        <p className="control-muted">{team.mode === 'sequential' ? 'Sequential handoff' : 'Parallel collaboration'} · {team.members.length} {team.members.length === 1 ? 'member' : 'members'}</p>
        <p>Leader · {profileName(team.leaderProfileId)}</p>
        <details className="profile-details">
          <summary>Workflow <ChevronDown size={14} aria-hidden="true" /></summary>
          {team.workflow && <p>{team.workflow}</p>}
          <ul className="team-roster">{team.members.map(member => <li key={member.role}>
            <strong>{member.role}</strong> · {profileName(member.profileId)}
            <p className="control-muted">{member.artifact}{member.handoff && ' · ' + member.handoff}</p>
          </li>)}</ul>
        </details>
      </article>)}
    </div>
    {adding && <TeamDialog profiles={profiles} close={() => setAdding(false)}
      saved={team => { added(team); setAdding(false) }} />}
  </div>
}

function newMember() {
  return { id: crypto.randomUUID(), profileId: DEFAULT_PROFILE_ID, role: '', artifact: '', handoff: '' }
}

function TeamDialog({ profiles, close, saved }: {
  profiles: AgentProfile[]; close: () => void; saved: (team: AgentTeam) => void
}) {
  const [members, setMembers] = useState(() => [newMember()])
  const [mode, setMode] = useState<AgentTeam['mode']>('sequential')
  const [seedParallel, setSeedParallel] = useState(true)
  const [editingId, setEditingId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const choices = profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)
  const parallel = mode === 'parallel'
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
    const label = index === members.length ? 'Add member' : `Add member after member ${index}`
    return <button className="btn btn-outline btn-circle icon-button team-insert" aria-label={label} title={label}
      type="button" onClick={() => addMember(index)}><Plus size={16} aria-hidden="true" /></button>
  }

  return <Overlay title="New team" className="team-dialog" close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      const incomplete = members.findIndex(member => !member.role.trim() || !member.artifact.trim())
      if (incomplete >= 0) {
        setEditingId(members[incomplete].id)
        setError(`Enter a name and deliverable for member ${incomplete + 1}.`)
        return
      }
      setBusy(true)
      setError('')
      try {
        saved(await controls.addTeam({
          name: fieldValue(form, 'name'), workflow: fieldValue(form, 'workflow'), mode, leaderProfileId: fieldValue(form, 'leader'),
          members: members.map(({ profileId, role, artifact, handoff }) => ({ profileId, role, artifact, handoff })),
        }))
      } catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <div className="profile-basic">
        <label>Team name<input className="input" name="name" required maxLength={80} /></label>
        <label>Collaboration mode<select className="select" aria-describedby="team-mode-hint" value={mode}
          onChange={event => {
            const next = event.target.value === 'parallel' ? 'parallel' : 'sequential'
            if (next === 'parallel' && seedParallel) {
              setMembers([...members, newMember()])
              setSeedParallel(false)
            }
            setMode(next)
          }}>
          <option value="sequential">Sequential handoff</option><option value="parallel">Parallel collaboration</option>
        </select></label>
        <label className="profile-basic-wide">Workflow instructions
          <textarea className="textarea" name="workflow" rows={2} maxLength={8000} />
        </label>
      </div>
      <section className="team-members" aria-labelledby="team-members-title">
        <h3 id="team-members-title">Members</h3>
        <p className="control-muted" id="team-mode-hint">{parallel ? 'Members work independently on the same request.' : 'Members build on earlier deliverables.'} The leader combines their results.</p>
        <div className="team-diagram" role="region" aria-label={parallel ? 'Parallel tree' : 'Sequential pipeline'} tabIndex={0}>
          <div className={parallel ? 'team-layout team-tree' : 'team-layout team-pipeline'}>
            <label className="team-leader">{parallel ? 'Leader' : 'Leader profile'}
              <select className="select" aria-label="Leader profile" name="leader" defaultValue={DEFAULT_PROFILE_ID}>{choices}</select>
            </label>
            <div className="team-nodes">
              {members.map((member, index) => <Fragment key={member.id}>
                <div className="team-branch">
                  <div className="team-member">
                    <button className="btn btn-outline team-node" id={`team-member-${member.id}`} type="button"
                      aria-label={`Edit member ${index + 1}`} aria-expanded={editingId === member.id}
                      aria-controls={editingId === member.id ? `team-editor-${member.id}` : undefined}
                      onClick={() => setEditingId(editingId === member.id ? undefined : member.id)}>
                      <span className="team-node-heading">
                        <strong>{member.role || `Member ${index + 1}`}</strong><Pencil size={13} aria-hidden="true" />
                      </span>
                      <span>{profiles.find(profile => profile.id === member.profileId)?.name ?? 'Unavailable profile'}</span>
                      {member.artifact && <span>Deliverable · {member.artifact}</span>}
                      {member.handoff && <span>Handoff · {member.handoff}</span>}
                    </button>
                    {members.length > 1 && <button className="btn btn-ghost icon-button destructive-trigger team-remove"
                      type="button" aria-label={`Remove member ${index + 1}`}
                      title={`Remove ${member.role || `member ${index + 1}`}`}
                      onClick={() => removeMember(index)}><Trash2 size={15} aria-hidden="true" /></button>}
                  </div>
                </div>
                {!parallel && members.length < 4 && addButton(index + 1)}
              </Fragment>)}
              {parallel && members.length < 4 && <div className="team-branch team-branch-add">{addButton(members.length)}</div>}
            </div>
          </div>
        </div>
        {editingMember && <fieldset key={editingMember.id} id={`team-editor-${editingMember.id}`} className="fieldset team-seat">
          <legend className="fieldset-legend">Member {editingIndex + 1}</legend>
          <div className="profile-basic items-start">
            <label>Member profile<select className="select" aria-label={`Member ${editingIndex + 1} profile`}
              value={editingMember.profileId} onChange={event => updateMember({ profileId: event.target.value })}>{choices}</select></label>
            <div className="grid gap-1">
              <label>Member name<input className="input" autoFocus required maxLength={80} placeholder="Researcher"
                aria-describedby="team-member-name-hint"
                value={editingMember.role} onChange={event => updateMember({ role: event.target.value })} /></label>
              <p className="control-muted" id="team-member-name-hint">Use this name to refer to the member in the workflow instructions.</p>
            </div>
            <label className="profile-basic-wide">Deliverable<input className="input" required maxLength={100} placeholder="Evidence brief"
              value={editingMember.artifact} onChange={event => updateMember({ artifact: event.target.value })} /></label>
            <label className="profile-basic-wide">Handoff instructions<textarea className="textarea" rows={2} maxLength={2000}
              value={editingMember.handoff} onChange={event => updateMember({ handoff: event.target.value })} /></label>
          </div>
          <div className="control-actions">
            <button className="btn btn-ghost" type="button" onClick={() => {
              document.getElementById(`team-member-${editingMember.id}`)?.focus()
              setEditingId(undefined)
            }}>Done</button>
          </div>
        </fieldset>}
      </section>
      {error && <p role="alert">{error}</p>}
      <DialogActions action="Create" close={close} busy={busy} />
    </form>
  </Overlay>
}
