import { useState } from 'react'
import { ChevronDown, Plus, UsersRound } from 'lucide-react'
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

function TeamDialog({ profiles, close, saved }: {
  profiles: AgentProfile[]; close: () => void; saved: (team: AgentTeam) => void
}) {
  const [members, setMembers] = useState([crypto.randomUUID()])
  const [mode, setMode] = useState<'sequential' | 'parallel'>('sequential')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const choices = profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)

  return <Overlay title="New team" close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      setBusy(true)
      setError('')
      try {
        saved(await controls.addTeam({
          name: fieldValue(form, 'name'), workflow: fieldValue(form, 'workflow'), mode, leaderProfileId: fieldValue(form, 'leader'),
          members: members.map(id => ({
            profileId: fieldValue(form, `${id}-profile`), role: fieldValue(form, `${id}-role`),
            artifact: fieldValue(form, `${id}-artifact`), handoff: fieldValue(form, `${id}-handoff`),
          })),
        }))
      } catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <label>Team name<input className="input" name="name" required maxLength={80} /></label>
      <label>Leader profile<select className="select" aria-label="Leader profile" name="leader" defaultValue={DEFAULT_PROFILE_ID}>{choices}</select></label>
      <label>Collaboration mode<select className="select" aria-describedby="team-mode-hint" value={mode}
        onChange={event => setMode(event.target.value === 'parallel' ? 'parallel' : 'sequential')}>
        <option value="sequential">Sequential handoff</option><option value="parallel">Parallel collaboration</option>
      </select></label>
      <p className="control-muted field-note" id="team-mode-hint">{mode === 'sequential' ? 'Members build on earlier deliverables.' : 'Members work independently on the same request.'} The leader combines their results.</p>
      <label>Workflow instructions<textarea className="textarea" name="workflow" rows={3} maxLength={8000} /></label>
      {members.map((id, index) => <fieldset key={id} className="profile-resources team-seat">
        <legend>Member {index + 1}</legend>
        <label>Member profile<select className="select" aria-label={`Member ${index + 1} profile`} name={`${id}-profile`} defaultValue={DEFAULT_PROFILE_ID}>{choices}</select></label>
        <label>Role<input className="input" name={`${id}-role`} required maxLength={80} placeholder="Researcher" /></label>
        <label>Deliverable<input className="input" name={`${id}-artifact`} required maxLength={100} placeholder="Evidence brief" /></label>
        <label>Handoff instructions<textarea className="textarea" name={`${id}-handoff`} rows={2} maxLength={2000} /></label>
        {members.length > 1 && <button className="btn btn-ghost destructive-trigger team-remove" type="button"
          aria-label={`Remove member ${index + 1}`} onClick={() => setMembers(items => items.filter(item => item !== id))}>Remove</button>}
      </fieldset>)}
      {members.length < 4 && <button className="btn btn-ghost team-add" type="button" onClick={() => setMembers(items => [...items, crypto.randomUUID()])}>
        <Plus size={15} /> Add member
      </button>}
      {error && <p role="alert">{error}</p>}
      <DialogActions action="Create" close={close} busy={busy} />
    </form>
  </Overlay>
}
