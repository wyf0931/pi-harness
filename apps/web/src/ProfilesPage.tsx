import { useCallback, useState } from 'react'
import { ChevronDown, Pencil, UserRound } from 'lucide-react'
import { DEFAULT_PROFILE_ID, DEFAULT_PROFILE_TOOLS, PROFILE_TOOLS } from '../../../packages/protocol/index.ts'
import type { AgentProfile, ProfileTool, Workspace } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DialogActions, errorText, fieldValue, IconAction, Overlay, useLoad } from './control-ui.tsx'

export function ProfilesPage({ profiles, workspaces, added }: {
  profiles: AgentProfile[]; workspaces: Workspace[]; added: (profile: AgentProfile) => void
}) {
  const [editor, setEditor] = useState<'new' | AgentProfile>()
  const [editingTools, setEditingTools] = useState<AgentProfile>()
  return <div className="control-list">
    <div className="control-heading">
      <h2>Agent profiles</h2>
      <CollectionAction item="profile" onClick={() => setEditor('new')} />
    </div>
    <div className="control-grid">
      {profiles.map(profile => <article className="control-card profile-card" key={profile.id}>
        <div className="control-row"><UserRound size={17} aria-hidden="true" /><h3 className="grow">{profile.name}</h3>
          {profile.id === DEFAULT_PROFILE_ID && <IconAction label="Edit Default profile" tip="Edit" onClick={() => setEditor(profile)}>
            <Pencil size={16} aria-hidden="true" />
          </IconAction>}
          {profile.id !== DEFAULT_PROFILE_ID && <IconAction label={`Edit tools for ${profile.name}`} tip="Edit tools" onClick={() => setEditingTools(profile)}>
            <Pencil size={16} aria-hidden="true" />
          </IconAction>}
        </div>
        {profile.description && <p className="control-muted">{profile.description}</p>}
        {profile.id !== DEFAULT_PROFILE_ID && <p className="control-muted">
          {profile.workspace ? (workspaces.find(item => item.id === profile.workspace)?.label ?? 'Unavailable workspace') + ' · ' : ''}
          {profile.skillIds.length} skills · {profile.mcpServers.length} MCP servers
        </p>}
        {profile.id === DEFAULT_PROFILE_ID && <p className="control-muted">
          {profile.inheritSkills === false ? `${profile.skillIds.length} selected skills` : 'All available skills'}
          {' · '}{profile.inheritMcp === false ? `${profile.mcpServers.length} selected MCP servers` : 'All connected MCP servers'}
        </p>}
        <details className="profile-details">
          <summary>Configuration <ChevronDown size={14} aria-hidden="true" /></summary>
          <p>{profile.instructions}</p>
          {profile.mcpServers.length > 0 && <p className="control-muted">MCP · {profile.mcpServers.join(', ')}</p>}
        </details>
      </article>)}
    </div>
    {editingTools && <ProfileToolsDialog profile={editingTools} close={() => setEditingTools(undefined)}
      saved={profile => { added(profile); setEditingTools(undefined) }} />}
    {editor && <ProfileDialog initial={editor === 'new' ? undefined : editor} workspaces={workspaces} close={() => setEditor(undefined)}
      saved={profile => { added(profile); setEditor(undefined) }} />}
  </div>
}

function ProfileDialog({ initial, workspaces, close, saved }: {
  initial?: AgentProfile; workspaces: Workspace[]; close: () => void; saved: (profile: AgentProfile) => void
}) {
  const [workspace, setWorkspace] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inheritSkills, setInheritSkills] = useState(Boolean(initial && initial.inheritSkills !== false))
  const [inheritMcp, setInheritMcp] = useState(Boolean(initial && initial.inheritMcp !== false))
  const loadSkills = useCallback(() => controls.skills(workspace), [workspace])
  const skills = useLoad(loadSkills)
  const integrations = useLoad(controls.mcp)

  return <Overlay title={initial ? 'Edit Default profile' : 'New profile'} close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      setBusy(true)
      setError('')
      try {
        const input = {
          description: fieldValue(form, 'description'), instructions: fieldValue(form, 'instructions'),
          tools: selectedTools(form),
          skillIds: form.getAll('skill').map(String), mcpServers: form.getAll('mcp').map(String),
        }
        saved(initial
          ? await controls.saveDefaultProfile({ ...input, inheritSkills, inheritMcp })
          : await controls.addProfile({ ...input, name: fieldValue(form, 'name'), workspace: workspace || undefined }))
      } catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      {!initial && <label>Name<input className="input" name="name" required maxLength={80} /></label>}
      <label>Description<input className="input" name="description" maxLength={280} defaultValue={initial?.description} /></label>
      <label>Agent instructions<textarea className="textarea" name="instructions" rows={4} required maxLength={20_000}
        defaultValue={initial?.instructions} /></label>
      {!initial && <label>Profile scope<select aria-label="Profile scope" className="select" value={workspace} onChange={event => setWorkspace(event.target.value)}>
        <option value="">All workspaces · Pi skills</option>
        {workspaces.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>}
      <details className="profile-resources">
        <summary>Tools</summary>
        <ToolChoices selected={initial?.tools} />
      </details>
      <details className="profile-resources">
        <summary>Skills</summary>
        {initial && <label className="check-field">
          <input className="checkbox checkbox-sm" type="checkbox" checked={inheritSkills}
            onChange={event => setInheritSkills(event.target.checked)} />Use all workspace and Pi skills
        </label>}
        {!inheritSkills && skills.error && <p role="alert">{skills.error}</p>}
        {!inheritSkills && skills.data?.length === 0 && <p className="control-muted">No skills for this scope.</p>}
        <div className="profile-resource-list" key={workspace} hidden={inheritSkills}>
          {skills.data?.map(item => <label className="check-field" key={item.id}>
            <input className="checkbox checkbox-sm" type="checkbox" name="skill" value={item.id} disabled={inheritSkills}
              defaultChecked={initial?.skillIds.includes(item.id)} />{item.name}
          </label>)}
        </div>
      </details>
      <details className="profile-resources">
        <summary>MCP servers</summary>
        {initial && <label className="check-field">
          <input className="checkbox checkbox-sm" type="checkbox" checked={inheritMcp}
            onChange={event => setInheritMcp(event.target.checked)} />Use all connected MCP servers
        </label>}
        {!inheritMcp && integrations.error && <p role="alert">{integrations.error}</p>}
        {!inheritMcp && integrations.data?.servers.length === 0 && <p className="control-muted">No servers configured in Integrations.</p>}
        <div className="profile-resource-list" hidden={inheritMcp}>
          {integrations.data?.servers.map(server => <label className="check-field" key={server.name}>
            <input className="checkbox checkbox-sm" type="checkbox" name="mcp" value={server.name} disabled={inheritMcp}
              defaultChecked={initial?.mcpServers.includes(server.name)} />{server.name}
          </label>)}
        </div>
      </details>
      {error && <p role="alert">{error}</p>}
      <DialogActions action={initial ? 'Save' : 'Create'} close={close} busy={busy} disabled={Boolean(initial &&
        ((!inheritSkills && !skills.data) || (!inheritMcp && !integrations.data)))} />
    </form>
  </Overlay>
}

function selectedTools(form: FormData) {
  const checked = form.getAll('tool')
  return PROFILE_TOOLS.filter(tool => checked.includes(tool))
}

function ToolChoices({ selected = DEFAULT_PROFILE_TOOLS }: { selected?: readonly ProfileTool[] }) {
  return <>
    <p className="control-muted">Choose tools for new chats using this profile. Host settings also control coding tools.</p>
    <div className="profile-resource-list">
      {PROFILE_TOOLS.map(tool => <label className="check-field" key={tool}>
        <input className="checkbox checkbox-sm" type="checkbox" name="tool" value={tool}
          defaultChecked={selected.includes(tool)} />{tool}
      </label>)}
    </div>
  </>
}

function ProfileToolsDialog({ profile, close, saved }: { profile: AgentProfile; close: () => void; saved: (profile: AgentProfile) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Overlay title={`Edit tools for ${profile.name}`} close={close} busy={busy}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      setBusy(true)
      setError('')
      try { saved(await controls.saveProfileTools(profile.id, selectedTools(form))) }
      catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <ToolChoices selected={profile.tools} />
      {error && <p role="alert">{error}</p>}
      <DialogActions action="Save" close={close} busy={busy} />
    </form>
  </Overlay>
}
