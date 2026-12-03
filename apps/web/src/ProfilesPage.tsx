import { useCallback, useId, useState } from 'react'
import { ChevronDown, Pencil, UserRound } from 'lucide-react'
import { DEFAULT_PROFILE_ID, DEFAULT_PROFILE_TOOLS, PROFILE_TOOLS } from '../../../packages/protocol/index.ts'
import type { AgentProfile, ProfileTool, Workspace } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DialogActions, errorText, fieldValue, IconAction, Overlay, useLoad } from './control-ui.tsx'

export function ProfilesPage({ profiles, workspaces, added }: {
  profiles: AgentProfile[]; workspaces: Workspace[]; added: (profile: AgentProfile) => void
}) {
  const [editor, setEditor] = useState<'new' | AgentProfile>()
  return <div className="control-list">
    <div className="control-heading">
      <h2>Agent profiles</h2>
      <CollectionAction item="profile" onClick={() => setEditor('new')} />
    </div>
    <div className="control-grid">
      {profiles.map(profile => <article className="control-card profile-card" key={profile.id}>
        <div className="control-row"><UserRound size={17} aria-hidden="true" /><h3 className="grow">{profile.name}</h3>
          <IconAction label={profile.id === DEFAULT_PROFILE_ID ? 'Edit Default profile' : `Edit profile: ${profile.name}`}
            tip="Edit" onClick={() => setEditor(profile)}>
            <Pencil size={16} aria-hidden="true" />
          </IconAction>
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
    {editor && <ProfileDialog initial={editor === 'new' ? undefined : editor} workspaces={workspaces} close={() => setEditor(undefined)}
      saved={profile => { added(profile); setEditor(undefined) }} />}
  </div>
}

const profileTabs = ['Basic', 'Tools', 'Skills', 'MCP'] as const
type ProfileTab = typeof profileTabs[number]

function ProfileDialog({ initial, workspaces, close, saved }: {
  initial?: AgentProfile; workspaces: Workspace[]; close: () => void; saved: (profile: AgentProfile) => void
}) {
  const isDefault = initial?.id === DEFAULT_PROFILE_ID
  const id = useId()
  const [activeTab, setActiveTab] = useState<ProfileTab>('Basic')
  const [workspace, setWorkspace] = useState(initial?.workspace ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inheritSkills, setInheritSkills] = useState(Boolean(isDefault && initial?.inheritSkills !== false))
  const [inheritMcp, setInheritMcp] = useState(Boolean(isDefault && initial?.inheritMcp !== false))
  const loadSkills = useCallback(async () => ({ workspace, items: await controls.skills(workspace) }), [workspace])
  const skills = useLoad(loadSkills)
  const integrations = useLoad(controls.mcp)

  const scopedSkills = skills.data?.workspace === workspace ? skills.data.items : undefined
  const servers = integrations.data?.servers
  const unavailableSkills = !isDefault && scopedSkills && workspace === (initial?.workspace ?? '')
    ? initial?.skillIds.filter(id => !scopedSkills.some(item => item.id === id)) : undefined
  const unavailableServers = !isDefault && servers ? initial?.mcpServers.filter(name => !servers.some(server => server.name === name)) : undefined

  function panel(tab: ProfileTab) {
    return { role: 'tabpanel', id: `${id}-${tab}-panel`, 'aria-labelledby': `${id}-${tab}-tab`, hidden: tab !== activeTab,
      className: 'profile-editor-panel', tabIndex: 0 }
  }

  return <Overlay className="profile-editor" title={isDefault ? 'Edit Default profile' : initial ? `Edit profile: ${initial.name}` : 'New profile'} close={close} busy={busy}>
    <form className="control-form" noValidate onSubmit={async event => {
      const form = capture(event)
      const invalid = event.currentTarget.querySelector<HTMLInputElement | HTMLTextAreaElement>('input:invalid, textarea:invalid')
      if (invalid) {
        setActiveTab('Basic')
        requestAnimationFrame(() => invalid.reportValidity())
        return
      }
      setBusy(true)
      setError('')
      try {
        const input = {
          description: fieldValue(form, 'description'), instructions: fieldValue(form, 'instructions'),
          tools: selectedTools(form),
          skillIds: form.getAll('skill').map(String), mcpServers: form.getAll('mcp').map(String),
        }
        if (isDefault) saved(await controls.saveDefaultProfile({ ...input, inheritSkills, inheritMcp }))
        else {
          const profile = { ...input, name: fieldValue(form, 'name'), workspace: workspace || undefined }
          saved(initial ? await controls.saveProfile(initial.id, profile) : await controls.addProfile(profile))
        }
      } catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <div className="tabs tabs-box profile-editor-tabs" role="tablist" aria-label="Profile settings" onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const index = profileTabs.indexOf(activeTab)
        const step = event.key === 'ArrowRight' ? 1 : -1
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? profileTabs.length - 1 : (index + step + profileTabs.length) % profileTabs.length
        setActiveTab(profileTabs[next])
        event.currentTarget.querySelectorAll('button')[next]?.focus()
      }}>
        {profileTabs.map(tab => <button type="button" role="tab" key={tab} id={`${id}-${tab}-tab`}
          aria-controls={`${id}-${tab}-panel`} aria-selected={activeTab === tab} tabIndex={activeTab === tab ? 0 : -1}
          className={activeTab === tab ? 'tab tab-active' : 'tab'} onClick={() => setActiveTab(tab)}>{tab}</button>)}
      </div>
      <div {...panel('Basic')} className="profile-editor-panel profile-basic">
        {!isDefault && <label>Name<input className="input" name="name" required maxLength={80} defaultValue={initial?.name} /></label>}
        {!isDefault && <label>Profile scope<select aria-label="Profile scope" className="select" value={workspace} onChange={event => setWorkspace(event.target.value)}>
          <option value="">All workspaces · Pi skills</option>
          {workspaces.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>}
        <label className="profile-basic-wide">Description<input className="input" name="description" maxLength={280} defaultValue={initial?.description} /></label>
        <label className="profile-basic-wide">Agent instructions<textarea className="textarea" name="instructions" rows={5} required maxLength={20_000}
          defaultValue={initial?.instructions} /></label>
      </div>
      <div {...panel('Tools')}>
        <ToolChoices selected={initial?.tools} />
      </div>
      <div {...panel('Skills')}>
        {isDefault && <label className="check-field">
          <input className="checkbox checkbox-sm" type="checkbox" checked={inheritSkills}
            onChange={event => setInheritSkills(event.target.checked)} />Use all workspace and Pi skills
        </label>}
        {!inheritSkills && skills.error && <p role="alert">{skills.error}</p>}
        {!inheritSkills && scopedSkills?.length === 0 && <p className="control-muted">No skills for this scope.</p>}
        <div className="profile-resource-list" key={workspace} hidden={inheritSkills}>
          {scopedSkills?.map(item => <label className="check-field" key={item.id}>
            <input className="checkbox checkbox-sm" type="checkbox" name="skill" value={item.id} disabled={inheritSkills}
              defaultChecked={initial?.skillIds.includes(item.id)} />{item.name}
          </label>)}
          {unavailableSkills?.map(id => <label className="check-field" key={id}>
            <input className="checkbox checkbox-sm" type="checkbox" name="skill" value={id} disabled={inheritSkills} defaultChecked />
            Unavailable skill · {id}
          </label>)}
        </div>
      </div>
      <div {...panel('MCP')}>
        {isDefault && <label className="check-field">
          <input className="checkbox checkbox-sm" type="checkbox" checked={inheritMcp}
            onChange={event => setInheritMcp(event.target.checked)} />Use all connected MCP servers
        </label>}
        {!inheritMcp && integrations.error && <p role="alert">{integrations.error}</p>}
        {!inheritMcp && servers?.length === 0 && <p className="control-muted">No servers configured in Integrations.</p>}
        <div className="profile-resource-list" hidden={inheritMcp}>
          {servers?.map(server => <label className="check-field" key={server.name}>
            <input className="checkbox checkbox-sm" type="checkbox" name="mcp" value={server.name} disabled={inheritMcp}
              defaultChecked={initial?.mcpServers.includes(server.name)} />{server.name}
          </label>)}
          {unavailableServers?.map(name => <label className="check-field" key={name}>
            <input className="checkbox checkbox-sm" type="checkbox" name="mcp" value={name} disabled={inheritMcp} defaultChecked />
            {name} · Unavailable
          </label>)}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <DialogActions action={initial ? 'Save' : 'Create'} close={close} busy={busy} disabled={(!inheritSkills && !scopedSkills) || (!inheritMcp && !servers)} />
    </form>
  </Overlay>
}

function selectedTools(form: FormData) {
  const checked = form.getAll('tool')
  return PROFILE_TOOLS.filter(tool => checked.includes(tool))
}

function ToolChoices({ selected = DEFAULT_PROFILE_TOOLS }: { selected?: readonly ProfileTool[] }) {
  return <>
    <p className="control-muted">Choose tools for new chats using this profile. Image generation and decision models also require CodeMode and configuration in Settings → Models.</p>
    <div className="profile-resource-list">
      {PROFILE_TOOLS.map(tool => <label className="check-field" key={tool}>
        <input className="checkbox checkbox-sm" type="checkbox" name="tool" value={tool}
          defaultChecked={selected.includes(tool)} />{tool === 'generate_image' ? 'Image generation' : tool === 'classify' ? 'Decision model' : tool}
      </label>)}
    </div>
  </>
}
