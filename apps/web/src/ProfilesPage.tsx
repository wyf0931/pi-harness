import { useCallback, useId, useState } from 'react'
import { ChevronDown, Pencil, UserRound } from 'lucide-react'
import { DEFAULT_PROFILE_ID, DEFAULT_PROFILE_TOOLS, PROFILE_TOOLS } from '../../../packages/protocol/index.ts'
import type { AgentProfile, ProfileTool, Workspace } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DialogActions, errorText, fieldValue, IconAction, Overlay, useLoad } from './control-ui.tsx'
import { groupProfileTools, profileToolLabel } from './profile-tools.ts'

export function ProfilesPage({ profiles, workspace, workspaces, added }: {
  profiles: AgentProfile[]; workspace: string; workspaces: Workspace[]; added: (profile: AgentProfile) => void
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
          {profile.skillIds.length} skills · {(profile.extensionIds ?? []).length} extensions · {profile.mcpServers.length} MCP servers
        </p>}
        {profile.id === DEFAULT_PROFILE_ID && <p className="control-muted">
          {profile.inheritSkills === false ? `${profile.skillIds.length} selected skills` : 'All available skills'}
          {' · '}{profile.inheritExtensions === false ? `${(profile.extensionIds ?? []).length} selected extensions` : 'All available extensions'}
          {' · '}{profile.inheritMcp === false ? `${profile.mcpServers.length} selected MCP servers` : 'All connected MCP servers'}
        </p>}
        <details className="profile-details">
          <summary>Configuration <ChevronDown size={14} aria-hidden="true" /></summary>
          <p>{profile.instructions}</p>
          {profile.mcpServers.length > 0 && <p className="control-muted">MCP · {profile.mcpServers.join(', ')}</p>}
        </details>
      </article>)}
    </div>
    {editor && <ProfileDialog initial={editor === 'new' ? undefined : editor} defaultWorkspace={workspace} workspaces={workspaces}
      close={() => setEditor(undefined)} saved={profile => { added(profile); setEditor(undefined) }} />}
  </div>
}

const profileTabs = ['Basic', 'Tools', 'Skills', 'Extensions', 'MCP'] as const
type ProfileTab = typeof profileTabs[number]

function toggleSelection(current: string[], value: string, checked: boolean) {
  return checked ? (current.includes(value) ? current : [...current, value]) : current.filter(item => item !== value)
}

function ProfileDialog({ initial, defaultWorkspace, workspaces, close, saved }: {
  initial?: AgentProfile; defaultWorkspace: string; workspaces: Workspace[]; close: () => void; saved: (profile: AgentProfile) => void
}) {
  const isDefault = initial?.id === DEFAULT_PROFILE_ID
  const id = useId()
  const [activeTab, setActiveTab] = useState<ProfileTab>('Basic')
  const [previewWorkspace, setPreviewWorkspace] = useState(() =>
    workspaces.some(item => item.id === defaultWorkspace) ? defaultWorkspace : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inheritSkills, setInheritSkills] = useState(Boolean(isDefault && initial?.inheritSkills !== false))
  const [inheritExtensions, setInheritExtensions] = useState(Boolean(isDefault && initial?.inheritExtensions !== false))
  const [inheritMcp, setInheritMcp] = useState(Boolean(isDefault && initial?.inheritMcp !== false))
  const [selectedSkills, setSelectedSkills] = useState<string[]>(() => initial?.skillIds ?? [])
  const [selectedExtensions, setSelectedExtensions] = useState<string[]>(() => initial?.extensionIds ?? [])
  const [selectedMcp, setSelectedMcp] = useState<string[]>(() => initial?.mcpServers ?? [])
  const loadSkills = useCallback(async () => ({ workspace: previewWorkspace, items: await controls.skills(previewWorkspace, true) }), [previewWorkspace])
  const loadExtensions = useCallback(async () => ({ workspace: previewWorkspace, items: await controls.extensions(previewWorkspace, true) }), [previewWorkspace])
  const skills = useLoad(loadSkills)
  const extensions = useLoad(loadExtensions)
  const integrations = useLoad(controls.mcp)

  const scopedSkills = skills.data?.workspace === previewWorkspace ? skills.data.items : undefined
  const scopedExtensions = extensions.data?.workspace === previewWorkspace ? extensions.data.items : undefined
  const visibleSkills = scopedSkills?.filter(item => !item.hidden || selectedSkills.includes(item.id))
  const visibleExtensions = scopedExtensions?.filter(item => !item.hidden || selectedExtensions.includes(item.id))
  const servers = integrations.data?.servers
  const knownSkillIds = [...new Set([...(initial?.skillIds ?? []), ...selectedSkills])]
  const knownExtensionIds = [...new Set([...(initial?.extensionIds ?? []), ...selectedExtensions])]
  const knownMcpNames = [...new Set([...(initial?.mcpServers ?? []), ...selectedMcp])]
  const unavailableSkills = !inheritSkills && scopedSkills
    ? knownSkillIds.filter(skillId => !scopedSkills.some(item => item.id === skillId))
    : undefined
  const unavailableExtensions = !inheritExtensions && scopedExtensions
    ? knownExtensionIds.filter(extId => !scopedExtensions.some(item => item.id === extId))
    : undefined
  const unavailableServers = !inheritMcp && servers
    ? knownMcpNames.filter(name => !servers.some(server => server.name === name))
    : undefined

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
          skillIds: inheritSkills ? [] : selectedSkills,
          extensionIds: inheritExtensions ? [] : selectedExtensions,
          mcpServers: inheritMcp ? [] : selectedMcp,
        }
        if (isDefault) saved(await controls.saveDefaultProfile({ ...input, inheritSkills, inheritExtensions, inheritMcp }))
        else {
          const profile = { ...input, name: fieldValue(form, 'name') }
          saved(initial ? await controls.saveProfile(initial.id, profile) : await controls.addProfile(profile))
        }
      } catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <div className="app-tabs profile-editor-tabs" role="tablist" aria-label="Profile settings" onKeyDown={event => {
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
          onClick={() => setActiveTab(tab)}>{tab}</button>)}
      </div>
      <div {...panel('Basic')} className="profile-editor-panel profile-basic">
        {!isDefault && <label className="profile-basic-wide">Name<input className="input" name="name" required maxLength={80} defaultValue={initial?.name} /></label>}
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
        {!inheritSkills && <>
          <label>Skill source<select aria-label="Skill source" className="select" value={previewWorkspace}
            onChange={event => setPreviewWorkspace(event.target.value)}>
            <option value="">User skills only</option>
            {workspaces.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select></label>
          <p className="control-muted">User skills apply in every workspace. Workspace skills only load in their own workspace.</p>
        </>}
        {!inheritSkills && skills.error && <p role="alert">{skills.error}</p>}
        {!inheritSkills && visibleSkills?.length === 0 && !unavailableSkills?.length && <p className="control-muted">No skills available in this source.</p>}
        {!inheritSkills && Boolean(unavailableSkills?.length) && <p className="control-muted" role="status">
          Selected skills unavailable in this view stay inactive in other workspaces; uncheck to remove.
        </p>}
        <div className="profile-resource-list" hidden={inheritSkills}>
          {visibleSkills?.map(item => <label className="check-field" key={item.id}>
            <input className="checkbox checkbox-sm" type="checkbox" name="skill" value={item.id} aria-label={item.name}
              disabled={inheritSkills} checked={selectedSkills.includes(item.id)}
              onChange={event => setSelectedSkills(current => toggleSelection(current, item.id, event.target.checked))} />
            <span>{item.name}</span>
            <span className="control-muted"> · {item.source}{item.hidden ? ' · Hidden' : ''}</span>
          </label>)}
          {unavailableSkills?.map(skillId => <label className="check-field" key={skillId}>
            <input className="checkbox checkbox-sm" type="checkbox" name="skill" value={skillId} disabled={inheritSkills}
              checked={selectedSkills.includes(skillId)}
              onChange={event => setSelectedSkills(current => toggleSelection(current, skillId, event.target.checked))} />
            Unavailable skill · {skillId}
          </label>)}
        </div>
      </div>
      <div {...panel('Extensions')}>
        {isDefault && <label className="check-field">
          <input className="checkbox checkbox-sm" type="checkbox" checked={inheritExtensions}
            onChange={event => setInheritExtensions(event.target.checked)} />Use all available workspace and Pi extensions
        </label>}
        {!inheritExtensions && <>
          <label>Extension source<select aria-label="Extension source" className="select" value={previewWorkspace}
            onChange={event => setPreviewWorkspace(event.target.value)}>
            <option value="">User &amp; Pi extensions only</option>
            {workspaces.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select></label>
          <p className="control-muted">User and Pi extensions apply in every workspace. Workspace extensions only load in their own workspace.</p>
        </>}
        {!inheritExtensions && extensions.error && <p role="alert">{extensions.error}</p>}
        {!inheritExtensions && visibleExtensions?.length === 0 && !unavailableExtensions?.length && <p className="control-muted">No extensions available in this source.</p>}
        {!inheritExtensions && Boolean(unavailableExtensions?.length) && <p className="control-muted" role="status">
          Selected extensions unavailable in this view stay inactive in other workspaces; uncheck to remove.
        </p>}
        <div className="profile-resource-list" hidden={inheritExtensions}>
          {visibleExtensions?.map(item => <label className="check-field" key={item.id}>
            <input className="checkbox checkbox-sm" type="checkbox" name="extension" value={item.id} aria-label={item.name}
              disabled={inheritExtensions} checked={selectedExtensions.includes(item.id)}
              onChange={event => setSelectedExtensions(current => toggleSelection(current, item.id, event.target.checked))} />
            <span>{item.name}</span>
            <span className="control-muted">
              {' · '}{item.source}
              {' · '}{item.error ? 'Load error' : item.compatibility === 'tui-only' ? 'TUI-only' : `${item.tools.length} ${item.tools.length === 1 ? 'tool' : 'tools'}`}
              {item.hidden ? ' · Hidden' : ''}
            </span>
          </label>)}
          {unavailableExtensions?.map(extId => <label className="check-field" key={extId}>
            <input className="checkbox checkbox-sm" type="checkbox" name="extension" value={extId} disabled={inheritExtensions}
              checked={selectedExtensions.includes(extId)}
              onChange={event => setSelectedExtensions(current => toggleSelection(current, extId, event.target.checked))} />
            Unavailable extension · {extId}
          </label>)}
        </div>
      </div>
      <div {...panel('MCP')}>
        {isDefault && <label className="check-field">
          <input className="checkbox checkbox-sm" type="checkbox" checked={inheritMcp}
            onChange={event => setInheritMcp(event.target.checked)} />Use all connected MCP servers
        </label>}
        {!inheritMcp && integrations.error && <p role="alert">{integrations.error}</p>}
        {!inheritMcp && servers?.length === 0 && !unavailableServers?.length && <p className="control-muted">No servers configured in Integrations.</p>}
        {!inheritMcp && Boolean(unavailableServers?.length) && <p className="control-muted" role="status">
          Unavailable MCP servers are skipped until reconnected; uncheck to remove.
        </p>}
        <div className="profile-resource-list" hidden={inheritMcp}>
          {servers?.map(server => <label className="check-field" key={server.name}>
            <input className="checkbox checkbox-sm" type="checkbox" name="mcp" value={server.name} disabled={inheritMcp}
              checked={selectedMcp.includes(server.name)}
              onChange={event => setSelectedMcp(current => toggleSelection(current, server.name, event.target.checked))} />{server.name}
          </label>)}
          {unavailableServers?.map(name => <label className="check-field" key={name}>
            <input className="checkbox checkbox-sm" type="checkbox" name="mcp" value={name} disabled={inheritMcp}
              checked={selectedMcp.includes(name)}
              onChange={event => setSelectedMcp(current => toggleSelection(current, name, event.target.checked))} />
            {name} · Unavailable
          </label>)}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <DialogActions action={initial ? 'Save' : 'Create'} close={close} busy={busy} disabled={(!inheritSkills && !scopedSkills) || (!inheritExtensions && !scopedExtensions) || (!inheritMcp && !servers)} />
    </form>
  </Overlay>
}

function selectedTools(form: FormData) {
  const checked = form.getAll('tool')
  return PROFILE_TOOLS.filter(tool => checked.includes(tool))
}

function ToolChoices({ selected = DEFAULT_PROFILE_TOOLS }: { selected?: readonly ProfileTool[] }) {
  const id = useId()
  const groups = groupProfileTools(PROFILE_TOOLS)
  return <>
    <p className="control-muted">Choose tools for new chats using this profile.</p>
    <div className="profile-tool-groups">
      {groups.map(group => <section className="profile-tool-group" role="group" aria-labelledby={`${id}-${group.id}`}
        data-wide={group.tools.length > 2 || undefined} key={group.id}>
        <div className="profile-tool-group-header">
          <h3 className="profile-tool-group-title" id={`${id}-${group.id}`}>{group.label}</h3>
          <span className="profile-tool-group-description">{group.description}</span>
        </div>
        <div className="profile-tool-grid">
          {group.tools.map(tool => <label className="check-field profile-tool-item" key={tool}>
            <input className="checkbox checkbox-sm" type="checkbox" name="tool" value={tool}
              defaultChecked={selected.includes(tool)} />
            <span>{profileToolLabel(tool)}</span>
          </label>)}
        </div>
      </section>)}
    </div>
  </>
}
