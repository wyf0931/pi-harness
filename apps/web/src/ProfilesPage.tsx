import { useCallback, useId, useState } from 'react'
import { Brain, ChevronDown, Pencil, Trash2, UserRound } from 'lucide-react'
import { DEFAULT_PROFILE_ID, DEFAULT_PROFILE_TOOLS, PROFILE_TOOLS } from '../../../packages/protocol/index.ts'
import type { AgentProfile, MemoryDiscoveryMode, ProfileTool } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DeleteDialog, DialogActions, errorText, fieldValue, IconAction, Overlay, useLoad } from './control-ui.tsx'
import { ProfileMemoryDialog } from './MemoryPanel.tsx'
import { groupProfileExtensions, groupProfileMcpServers, groupProfileSkills, groupProfileTools, profileToolLabel } from './profile-tools.ts'
import { RegistryDiscover } from './RegistryDiscover.tsx'

function memorySummary(profile: AgentProfile) {
  if (!profile.memory?.enabled) return 'Memory off'
  return profile.memory.mode === 'direct' ? 'Memory on (direct)' : 'Memory on (deferred)'
}

export function ProfilesPage({ profiles, workspace, added, changed }: {
  profiles: AgentProfile[]; workspace?: string; added: (profile: AgentProfile) => void; changed: () => void
}) {
  const [view, setView] = useState<'installed' | 'discover'>('installed')
  const [editor, setEditor] = useState<'new' | AgentProfile>()
  const [memoryProfile, setMemoryProfile] = useState<AgentProfile>()
  const [deleting, setDeleting] = useState<AgentProfile>()

  return <div className="control-list">
    <div className="control-heading">
      <div className="skills-heading-group">
        <h2>{view === 'discover' ? 'Discover agents' : 'Agent profiles'}</h2>
        <div className="app-tabs" role="tablist" aria-label="Profiles views">
          <button type="button" role="tab" aria-selected={view === 'installed'} onClick={() => setView('installed')}>Installed</button>
          <button type="button" role="tab" aria-selected={view === 'discover'} onClick={() => setView('discover')}>Discover</button>
        </div>
      </div>
      {view === 'installed' && <CollectionAction item="profile" onClick={() => setEditor('new')} />}
    </div>
    {view === 'discover' ? <RegistryDiscover
      kind="agent"
      workspace={workspace}
      onChanged={changed}
    /> : <div className="control-grid">
      {profiles.map(profile => <article className="control-card profile-card" key={profile.id}>
        <div className="control-row"><UserRound size={17} aria-hidden="true" /><h3 className="grow">{profile.name}</h3>
          <IconAction label={`Manage memories: ${profile.name}`} tip="Memories" onClick={() => setMemoryProfile(profile)}>
            <Brain size={16} aria-hidden="true" />
          </IconAction>
          <IconAction label={profile.id === DEFAULT_PROFILE_ID ? 'Edit Default profile' : `Edit profile: ${profile.name}`}
            tip="Edit" onClick={() => setEditor(profile)}>
            <Pencil size={16} aria-hidden="true" />
          </IconAction>
          {profile.id !== DEFAULT_PROFILE_ID && (
            <button className="btn btn-ghost icon-button destructive-trigger" type="button"
              aria-label={`Delete profile: ${profile.name}`} title="Delete"
              onClick={() => setDeleting(profile)}>
              <Trash2 size={15} aria-hidden="true" />
            </button>
          )}
        </div>
        {profile.description && <p className="control-muted">{profile.description}</p>}
        {profile.id !== DEFAULT_PROFILE_ID && <p className="control-muted">
          {profile.skillIds.length} skills · {(profile.extensionIds ?? []).length} extensions · {profile.mcpServers.length} MCP servers · {memorySummary(profile)}
        </p>}
        {profile.id === DEFAULT_PROFILE_ID && <p className="control-muted">
          {profile.inheritSkills === false ? `${profile.skillIds.length} selected skills` : 'All available skills'}
          {' · '}{profile.inheritExtensions === false ? `${(profile.extensionIds ?? []).length} selected extensions` : 'All available extensions'}
          {' · '}{profile.inheritMcp === false ? `${profile.mcpServers.length} selected MCP servers` : 'All connected MCP servers'}
          {' · '}{memorySummary(profile)}
        </p>}
        <details className="profile-details">
          <summary>Configuration <ChevronDown size={14} aria-hidden="true" /></summary>
          <p>{profile.instructions}</p>
          {profile.mcpServers.length > 0 && <p className="control-muted">MCP · {profile.mcpServers.join(', ')}</p>}
        </details>
      </article>)}
    </div>}
    {editor && <ProfileDialog initial={editor === 'new' ? undefined : editor}
      close={() => setEditor(undefined)} saved={profile => { added(profile); setEditor(undefined) }} />}
    {memoryProfile && <ProfileMemoryDialog profile={memoryProfile} close={() => setMemoryProfile(undefined)} />}
    {deleting && <DeleteDialog title={`Delete profile: ${deleting.name}?`}
      description={<>Remove <strong>{deleting.name}</strong> from Agent profiles? Existing chats created with this profile remain readable.</>}
      close={() => setDeleting(undefined)}
      remove={async () => { await controls.removeProfile(deleting.id); changed() }} />}
  </div>
}

const profileTabs = ['Basic', 'Tools', 'Skills', 'Extensions', 'MCP', 'Memory'] as const
type ProfileTab = typeof profileTabs[number]

function toggleSelection(current: string[], value: string, checked: boolean) {
  return checked ? (current.includes(value) ? current : [...current, value]) : current.filter(item => item !== value)
}

function ProfileDialog({ initial, close, saved }: {
  initial?: AgentProfile; close: () => void; saved: (profile: AgentProfile) => void
}) {
  const isDefault = initial?.id === DEFAULT_PROFILE_ID
  const id = useId()
  const [activeTab, setActiveTab] = useState<ProfileTab>('Basic')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inheritSkills, setInheritSkills] = useState(Boolean(isDefault && initial?.inheritSkills !== false))
  const [inheritExtensions, setInheritExtensions] = useState(Boolean(isDefault && initial?.inheritExtensions !== false))
  const [inheritMcp, setInheritMcp] = useState(Boolean(isDefault && initial?.inheritMcp !== false))
  const [selectedSkills, setSelectedSkills] = useState<string[]>(() => initial?.skillIds ?? [])
  const [selectedExtensions, setSelectedExtensions] = useState<string[]>(() => initial?.extensionIds ?? [])
  const [selectedMcp, setSelectedMcp] = useState<string[]>(() => initial?.mcpServers ?? [])
  const [memoryEnabled, setMemoryEnabled] = useState<boolean>(() => Boolean(initial?.memory?.enabled))
  const [memoryMode, setMemoryMode] = useState<MemoryDiscoveryMode>(() => initial?.memory?.mode === 'direct' ? 'direct' : 'deferred')
  const loadSkills = useCallback(() => controls.skills('', true), [])
  const loadExtensions = useCallback(() => controls.extensions('', true), [])
  const skills = useLoad(loadSkills)
  const extensions = useLoad(loadExtensions)
  const integrations = useLoad(controls.mcp)
  const memoryInfo = useLoad(controls.memorySettings)

  const globalSkills = skills.data
  const globalExtensions = extensions.data
  const visibleSkills = globalSkills?.filter(item => !item.hidden || selectedSkills.includes(item.id))
  const visibleExtensions = globalExtensions?.filter(item => !item.hidden || selectedExtensions.includes(item.id))
  const skillGroups = visibleSkills ? groupProfileSkills(visibleSkills) : undefined
  const extensionGroups = visibleExtensions ? groupProfileExtensions(visibleExtensions, selectedExtensions) : undefined
  const servers = integrations.data?.servers
  const mcpGroups = servers ? groupProfileMcpServers(servers) : undefined
  const knownSkillIds = [...new Set([...(initial?.skillIds ?? []), ...selectedSkills])]
  const knownExtensionIds = [...new Set([...(initial?.extensionIds ?? []), ...selectedExtensions])]
  const knownMcpNames = [...new Set([...(initial?.mcpServers ?? []), ...selectedMcp])]
  const unavailableSkills = !inheritSkills && globalSkills
    ? knownSkillIds.filter(skillId => !globalSkills.some(item => item.id === skillId))
    : undefined
  const unavailableExtensions = !inheritExtensions && globalExtensions
    ? knownExtensionIds.filter(extId => !globalExtensions.some(item => item.id === extId))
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
          memory: { enabled: memoryEnabled, mode: memoryMode },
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
            onChange={event => setInheritSkills(event.target.checked)} />Use all global Pi and shared skills
        </label>}
        {!inheritSkills && <p className="control-muted">
          Workspace skills load automatically in the active workspace. Choose global Pi or shared skills for this profile.
        </p>}
        {!inheritSkills && skills.error && <p role="alert">{skills.error}</p>}
        {!inheritSkills && skillGroups?.length === 0 && !unavailableSkills?.length && <p className="control-muted">
          No global skills found. Configure directories in Settings → Skills.
        </p>}
        <div className="profile-resource-groups" hidden={inheritSkills}>
          {skillGroups?.map(group => <section className="profile-tool-group" role="group"
            aria-labelledby={`${id}-skill-${group.id}`} key={group.id}>
            <div className="profile-tool-group-header">
              <h3 className="profile-tool-group-title" id={`${id}-skill-${group.id}`}>{group.label}</h3>
              <span className="profile-tool-group-description">{group.description}</span>
            </div>
            <div className="profile-resource-grid">
              {group.skills.map(item => <label className="check-field profile-tool-item" key={item.id}>
                <input className="checkbox checkbox-sm" type="checkbox" name="skill" value={item.id} aria-label={item.name}
                  disabled={inheritSkills} checked={selectedSkills.includes(item.id)}
                  onChange={event => setSelectedSkills(current => toggleSelection(current, item.id, event.target.checked))} />
                <span className="profile-item-name">{item.name}</span>
                {item.hidden && <span className="profile-item-meta">Hidden</span>}
              </label>)}
            </div>
          </section>)}
          {Boolean(unavailableSkills?.length) && <section className="profile-tool-group" role="group"
            aria-labelledby={`${id}-skill-unavailable`}>
            <div className="profile-tool-group-header">
              <h3 className="profile-tool-group-title" id={`${id}-skill-unavailable`}>Unavailable</h3>
              <span className="profile-tool-group-description" role="status">
                Previously selected skills no longer found; uncheck to remove.
              </span>
            </div>
            <div className="profile-resource-grid">
              {unavailableSkills?.map(skillId => <label className="check-field profile-tool-item" key={skillId}>
                <input className="checkbox checkbox-sm" type="checkbox" name="skill" value={skillId} disabled={inheritSkills}
                  checked={selectedSkills.includes(skillId)}
                  onChange={event => setSelectedSkills(current => toggleSelection(current, skillId, event.target.checked))} />
                <span className="profile-item-name">Unavailable skill · {skillId}</span>
              </label>)}
            </div>
          </section>}
        </div>
      </div>
      <div {...panel('Extensions')}>
        {isDefault && <label className="check-field">
          <input className="checkbox checkbox-sm" type="checkbox" checked={inheritExtensions}
            onChange={event => setInheritExtensions(event.target.checked)} />Use all global Pi extensions
        </label>}
        {!inheritExtensions && <p className="control-muted">
          Workspace extensions load automatically in the active workspace. Choose global extensions for this profile.
        </p>}
        {!inheritExtensions && extensions.error && <p role="alert">{extensions.error}</p>}
        {!inheritExtensions && extensionGroups?.length === 0 && !unavailableExtensions?.length && <p className="control-muted">
          No global extensions available.
        </p>}
        <div className="profile-resource-groups" hidden={inheritExtensions}>
          {extensionGroups?.map(group => {
            const items = <div className="profile-resource-grid">
              {group.extensions.map(item => <label className="check-field profile-tool-item" key={item.id}>
                <input className="checkbox checkbox-sm" type="checkbox" name="extension" value={item.id} aria-label={item.name}
                  disabled={inheritExtensions} checked={selectedExtensions.includes(item.id)}
                  onChange={event => setSelectedExtensions(current => toggleSelection(current, item.id, event.target.checked))} />
                <span className="profile-item-name">{item.name}</span>
                <span className="profile-item-meta">
                  {group.id === 'tools'
                    ? `${item.tools.length} ${item.tools.length === 1 ? 'tool' : 'tools'}`
                    : group.id === 'incompatible'
                      ? (item.error ? 'Load error' : 'TUI-only')
                      : item.source}
                  {item.hidden ? ' · Hidden' : ''}
                </span>
              </label>)}
            </div>
            if (group.collapsible) {
              const hasSelected = group.extensions.some(item => selectedExtensions.includes(item.id))
              return <details className="profile-tool-group profile-extension-secondary" key={group.id} open={hasSelected}>
                <summary className="profile-tool-group-summary">
                  <span className="profile-tool-group-title">{group.label} ({group.extensions.length})</span>
                  <span className="profile-tool-group-description">{group.description}</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </summary>
                {items}
              </details>
            }
            return <section className="profile-tool-group" role="group"
              aria-labelledby={`${id}-ext-${group.id}`} key={group.id}>
              <div className="profile-tool-group-header">
                <h3 className="profile-tool-group-title" id={`${id}-ext-${group.id}`}>{group.label}</h3>
                <span className="profile-tool-group-description">{group.description}</span>
              </div>
              {items}
            </section>
          })}
          {Boolean(unavailableExtensions?.length) && <section className="profile-tool-group" role="group"
            aria-labelledby={`${id}-ext-unavailable`}>
            <div className="profile-tool-group-header">
              <h3 className="profile-tool-group-title" id={`${id}-ext-unavailable`}>Unavailable</h3>
              <span className="profile-tool-group-description" role="status">
                Previously selected extensions no longer found; uncheck to remove.
              </span>
            </div>
            <div className="profile-resource-grid">
              {unavailableExtensions?.map(extId => <label className="check-field profile-tool-item" key={extId}>
                <input className="checkbox checkbox-sm" type="checkbox" name="extension" value={extId} disabled={inheritExtensions}
                  checked={selectedExtensions.includes(extId)}
                  onChange={event => setSelectedExtensions(current => toggleSelection(current, extId, event.target.checked))} />
                <span className="profile-item-name">Unavailable extension · {extId}</span>
              </label>)}
            </div>
          </section>}
        </div>
      </div>
      <div {...panel('MCP')}>
        {isDefault && <label className="check-field">
          <input className="checkbox checkbox-sm" type="checkbox" checked={inheritMcp}
            onChange={event => setInheritMcp(event.target.checked)} />Use all connected MCP servers
        </label>}
        {!inheritMcp && <p className="control-muted">
          Choose MCP servers for this profile. Manage connections in Plugins → MCP servers.
        </p>}
        {!inheritMcp && integrations.error && <p role="alert">{integrations.error}</p>}
        {!inheritMcp && integrations.data?.issue && <p className="control-muted" role="status">{integrations.data.issue}</p>}
        {!inheritMcp && mcpGroups?.length === 0 && !unavailableServers?.length && <p className="control-muted">
          No MCP servers configured. Add servers in Plugins → MCP servers.
        </p>}
        <div className="profile-resource-groups" hidden={inheritMcp}>
          {mcpGroups?.map(group => <section className="profile-tool-group" role="group"
            aria-labelledby={`${id}-mcp-${group.id}`} key={group.id}>
            <div className="profile-tool-group-header">
              <h3 className="profile-tool-group-title" id={`${id}-mcp-${group.id}`}>{group.label}</h3>
              <span className="profile-tool-group-description">{group.description}</span>
            </div>
            <div className="profile-resource-grid">
              {group.servers.map(server => <label className="check-field profile-tool-item" key={server.name} title={server.issue}>
                <input className="checkbox checkbox-sm" type="checkbox" name="mcp" value={server.name} aria-label={server.name}
                  disabled={inheritMcp} checked={selectedMcp.includes(server.name)}
                  onChange={event => setSelectedMcp(current => toggleSelection(current, server.name, event.target.checked))} />
                <span className="profile-mcp-dot" data-status={server.status} aria-hidden="true" />
                <span className="profile-item-name">{server.name}</span>
                <span className="profile-item-meta">
                  {server.status === 'connected'
                    ? `${server.tools.length} ${server.tools.length === 1 ? 'tool' : 'tools'}`
                    : server.status === 'error' ? 'Error' : server.status === 'connecting' ? 'Connecting' : 'Disconnected'}
                </span>
              </label>)}
            </div>
          </section>)}
          {Boolean(unavailableServers?.length) && <section className="profile-tool-group" role="group"
            aria-labelledby={`${id}-mcp-unavailable`}>
            <div className="profile-tool-group-header">
              <h3 className="profile-tool-group-title" id={`${id}-mcp-unavailable`}>Unavailable</h3>
              <span className="profile-tool-group-description" role="status">
                Removed from configuration; uncheck to remove.
              </span>
            </div>
            <div className="profile-resource-grid">
              {unavailableServers?.map(name => <label className="check-field profile-tool-item" key={name}>
                <input className="checkbox checkbox-sm" type="checkbox" name="mcp" value={name} disabled={inheritMcp}
                  checked={selectedMcp.includes(name)}
                  onChange={event => setSelectedMcp(current => toggleSelection(current, name, event.target.checked))} />
                <span className="profile-item-name">{name} · Unavailable</span>
              </label>)}
            </div>
          </section>}
        </div>
      </div>
      <div {...panel('Memory')} className="profile-editor-panel profile-memory-panel">
        <label className="check-field profile-memory-toggle">
          <input className="checkbox checkbox-sm" type="checkbox" name="memoryEnabled" checked={memoryEnabled}
            onChange={event => setMemoryEnabled(event.target.checked)} />
          Enable persistent memory for this profile
        </label>
        <p className="control-muted">
          {memoryEnabled
            ? 'Memories are isolated to this profile and persist across chats. Other profiles cannot read or overwrite them.'
            : 'When off, this profile receives no memory tools and never reads or writes persistent memory. Existing entries remain preserved until deleted.'}
        </p>
        {memoryEnabled && <section className="profile-tool-group" role="radiogroup" aria-labelledby={`${id}-memory-mode`}>
          <div className="profile-tool-group-header">
            <h3 className="profile-tool-group-title" id={`${id}-memory-mode`}>Tool discovery</h3>
            <span className="profile-tool-group-description">Keep agent prompts lightweight by loading memory tools on demand</span>
          </div>
          <div className="memory-mode-grid">
            <label className="memory-choice-card" data-selected={memoryMode === 'deferred' || undefined}>
              <input type="radio" name="memoryMode" value="deferred" checked={memoryMode === 'deferred'}
                onChange={() => setMemoryMode('deferred')} />
              <div className="memory-choice-body">
                <span className="memory-choice-title">On-demand via search_tools (Recommended)</span>
                <span className="memory-choice-desc">Zero upfront memory schema overhead; the agent loads memory tools only when needed.</span>
              </div>
            </label>
            <label className="memory-choice-card" data-selected={memoryMode === 'direct' || undefined}>
              <input type="radio" name="memoryMode" value="direct" checked={memoryMode === 'direct'}
                onChange={() => setMemoryMode('direct')} />
              <div className="memory-choice-body">
                <span className="memory-choice-title">Always loaded (Direct)</span>
                <span className="memory-choice-desc">Expose search_memory, read_memory, save_memory, and delete_memory directly on every turn.</span>
              </div>
            </label>
          </div>
        </section>}
        {memoryInfo.data && <div className="profile-tool-group profile-memory-summary">
          <div className="profile-tool-group-header">
            <h3 className="profile-tool-group-title">Active backend</h3>
            <span className="memory-status-pill" data-status={memoryInfo.data.health.status}>
              {memoryInfo.data.health.status === 'ready' ? 'Ready' : memoryInfo.data.health.status === 'unconfigured' ? 'Needs setup' : 'Error'}
            </span>
          </div>
          <p className="control-muted">
            {memoryInfo.data.settings.backend === 'local' ? 'Local (Markdown + SQLite FTS5)' : `Mem0 / OpenMemory (${memoryInfo.data.settings.mem0BaseUrl})`}
            {initial && memoryInfo.data.health.profileCounts && ` · ${memoryInfo.data.health.profileCounts[initial.id] ?? 0} stored entries`}
          </p>
          <p className="control-muted">Configure backend and manage all memories in Settings → Memory.</p>
        </div>}
      </div>
      {error && <p role="alert">{error}</p>}
      <DialogActions action={initial ? 'Save' : 'Create'} close={close} busy={busy} disabled={(!inheritSkills && !globalSkills) || (!inheritExtensions && !globalExtensions) || (!inheritMcp && !servers)} />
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
