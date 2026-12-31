import { useCallback, useEffect, useId, useState } from 'react'
import { ArrowLeft, Brain, ChevronDown, MessageSquarePlus, Pencil, RotateCcw, Trash2, UserRound } from 'lucide-react'
import { DEFAULT_PROFILE_ID, NEW_AGENT_DEFAULT_TOOLS, PROFILE_TOOLS } from '../../../packages/protocol/index.ts'
import type { AgentProfile, MemoryDiscoveryMode, ProfileTool, ProfileWorktreeDefault, SandboxSettingsResponse, StageModelChoice } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DeleteDialog, errorText, FieldHelp, fieldValue, IconAction, useLoad } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { ProfileMemoryDialog } from './MemoryPanel.tsx'
import { ExternalAgentsTab } from './ExternalAgentsTab.tsx'
import { useHarnessLab } from './plugins.tsx'
import { groupProfileExtensions, groupProfileMcpServers, groupProfileSkills, groupProfileTools, profileToolLabelKey } from './profile-tools.ts'
import type { ProfileExtensionGroupId, ProfileMcpGroupId, ProfileSkillGroupId, ProfileToolGroupId } from './profile-tools.ts'
import { RegistryDiscover, RegistryDiscoverToolbar, useRegistryDiscover } from './RegistryDiscover.tsx'
import { Select } from './SelectMenu.tsx'
import { SkeletonList } from './Skeleton.tsx'
import { useToast } from './Toast.tsx'
import { draftFromOverride, formatSandboxOverrideSummary, overrideFromDraft, SandboxBaselineBanner, SandboxScopeOverrideFields } from './SandboxSettings.tsx'
import type { ScopeOverrideDraft } from './SandboxSettings.tsx'
import { SingleModelField, StageMaxReplansField, StageRoutingFields } from './StageRoutingFields.tsx'
import type { StageRoleValues } from './StageRoutingFields.tsx'

const toolGroupKeys: Record<ProfileToolGroupId, { label: MessageKey; desc: MessageKey }> = {
  read: { label: 'profiles.toolGroupRead', desc: 'profiles.toolGroupReadDesc' },
  write: { label: 'profiles.toolGroupWrite', desc: 'profiles.toolGroupWriteDesc' },
  discovery: { label: 'profiles.toolGroupDiscovery', desc: 'profiles.toolGroupDiscoveryDesc' },
  delegation: { label: 'profiles.toolGroupDelegation', desc: 'profiles.toolGroupDelegationDesc' },
  script: { label: 'profiles.toolGroupScript', desc: 'profiles.toolGroupScriptDesc' },
  models: { label: 'profiles.toolGroupModels', desc: 'profiles.toolGroupModelsDesc' },
  governance: { label: 'profiles.toolGroupGovernance', desc: 'profiles.toolGroupGovernanceDesc' },
  automations: { label: 'profiles.toolGroupAutomations', desc: 'profiles.toolGroupAutomationsDesc' },
  system: { label: 'profiles.toolGroupSystem', desc: 'profiles.toolGroupSystemDesc' },
  other: { label: 'profiles.toolGroupOther', desc: 'profiles.toolGroupOtherDesc' },
}

const skillGroupKeys: Record<ProfileSkillGroupId, { label: MessageKey; desc: MessageKey }> = {
  pi: { label: 'profiles.skillGroupPi', desc: 'profiles.skillGroupPiDesc' },
  shared: { label: 'profiles.skillGroupShared', desc: 'profiles.skillGroupSharedDesc' },
  other: { label: 'profiles.skillGroupOther', desc: 'profiles.skillGroupOtherDesc' },
}

const extGroupKeys: Record<ProfileExtensionGroupId, { label: MessageKey; desc: MessageKey }> = {
  tools: { label: 'profiles.extGroupTools', desc: 'profiles.extGroupToolsDesc' },
  hooks: { label: 'profiles.extGroupHooks', desc: 'profiles.extGroupHooksDesc' },
  incompatible: { label: 'profiles.extGroupIncompatible', desc: 'profiles.extGroupIncompatibleDesc' },
}

const mcpGroupKeys: Record<ProfileMcpGroupId, { label: MessageKey; desc: MessageKey }> = {
  harness: { label: 'profiles.mcpGroupHarness', desc: 'profiles.mcpGroupHarnessDesc' },
  pi: { label: 'profiles.mcpGroupPi', desc: 'profiles.mcpGroupPiDesc' },
}

function memorySummaryKey(profile: AgentProfile): MessageKey {
  if (!profile.memory?.enabled) return 'profiles.memoryOff'
  return profile.memory.mode === 'direct' ? 'profiles.memoryDirect' : 'profiles.memoryDeferred'
}

function routingSummaryKey(profile: AgentProfile): MessageKey {
  return profile.stageRouting?.enabled ? 'profiles.summaryRoutingOn' : 'profiles.summaryRoutingOff'
}

export function ProfilesPage({ profiles, workspace, added, changed, startChat }: {
  profiles: AgentProfile[]; workspace?: string; added: (profile: AgentProfile) => void; changed?: () => void; startChat?: (id: string) => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const [view, setView] = useState<'installed' | 'local' | 'discover'>('installed')
  const [editor, setEditor] = useState<'new' | AgentProfile>()
  const [memoryProfile, setMemoryProfile] = useState<AgentProfile>()
  const [deleting, setDeleting] = useState<AgentProfile>()
  const sandbox = useLoad(api.sandboxSettings)
  const registry = useRegistryDiscover({
    kind: 'agent',
    workspace,
    enabled: view === 'discover',
    onChanged: async () => { changed?.() },
  })
  if (editor) {
    return <div className="control-list">
      <ProfileFullEditor
        initial={editor === 'new' ? undefined : editor}
        sandboxSettings={sandbox.data}
        close={() => setEditor(undefined)}
        saved={(profile, updatedSandbox) => {
          if (updatedSandbox) sandbox.setData(updatedSandbox)
          added(profile)
          changed?.()
          setEditor(undefined)
          toast.success(t('toast.agentSaved'))
        }}
      />
    </div>
  }

  const heading = view === 'discover'
    ? t('registry.discoverAgents')
    : view === 'local'
      ? t('externalAgents.heading')
      : t('profiles.heading')
  return <div className="control-list">
    <div className="control-heading">
      <div className="skills-heading-group">
        <h2>{heading}</h2>
        <div className="app-tabs" role="tablist" aria-label={t('registry.profilesViewsAria')}>
          <button type="button" role="tab" aria-selected={view === 'installed'} onClick={() => setView('installed')}>{t('skills.tabInstalled')}</button>
          <button type="button" role="tab" aria-selected={view === 'local'} onClick={() => setView('local')}>{t('externalAgents.tabLocalClis')}</button>
          <button type="button" role="tab" aria-selected={view === 'discover'} onClick={() => setView('discover')}>{t('skills.tabDiscover')}</button>
        </div>
      </div>
      {view === 'discover'
        ? <div className="control-actions"><RegistryDiscoverToolbar controller={registry} /></div>
        : view === 'installed'
          ? <CollectionAction item="profile" ariaLabel={t('profiles.newProfile')} onClick={() => setEditor('new')} />
          : null}
    </div>
    {view === 'discover' ? <RegistryDiscover controller={registry} /> : view === 'local' ? <ExternalAgentsTab /> : <div className="control-grid">
      {profiles.map(profile => {
        const sandboxSummary = formatSandboxOverrideSummary(sandbox.data?.policy.profileOverrides[profile.id], t)
        return <article className="control-card surface-card profile-card" key={profile.id}>
        <div className="control-row"><UserRound size={17} aria-hidden="true" /><h3 className="grow">{profile.name}</h3>
          {startChat && <IconAction label={`${t('skills.useInNewChat')}: ${profile.name}`} tip={t('skills.useInNewChat')} onClick={() => startChat(profile.id)}>
            <MessageSquarePlus size={16} aria-hidden="true" />
          </IconAction>}
          <IconAction label={t('profiles.manageMemoriesNamed', { name: profile.name })} tip={t('profiles.memories')} onClick={() => setMemoryProfile(profile)}>
            <Brain size={16} aria-hidden="true" />
          </IconAction>
          <IconAction label={profile.id === DEFAULT_PROFILE_ID ? t('profiles.editDefaultProfile') : t('profiles.editProfileNamed', { name: profile.name })}
            tip={t('common.edit')} onClick={() => setEditor(profile)}>
            <Pencil size={16} aria-hidden="true" />
          </IconAction>
          {profile.id !== DEFAULT_PROFILE_ID && (
            <button className="btn btn-ghost icon-button destructive-trigger" type="button"
              aria-label={t('profiles.deleteProfileAria', { name: profile.name })} title={t('common.delete')}
              onClick={() => setDeleting(profile)}>
              <Trash2 size={15} aria-hidden="true" />
            </button>
          )}
        </div>
        {profile.description && <p className="control-muted">{profile.description}</p>}
        {profile.id !== DEFAULT_PROFILE_ID && <p className="control-muted">
          {t('profiles.summaryCustom', {
            skills: profile.skillIds.length,
            extensions: (profile.extensionIds ?? []).length,
            mcp: profile.mcpServers.length,
            memory: t(memorySummaryKey(profile)),
          })}
          {' · '}{t(routingSummaryKey(profile))}
          {sandboxSummary && ` · ${sandboxSummary}`}
        </p>}
        {profile.id === DEFAULT_PROFILE_ID && <p className="control-muted">
          {profile.inheritSkills === false ? t('profiles.selectedSkills', { count: profile.skillIds.length }) : t('profiles.allAvailableSkills')}
          {' · '}{profile.inheritExtensions === false ? t('profiles.selectedExtensions', { count: (profile.extensionIds ?? []).length }) : t('profiles.allAvailableExtensions')}
          {' · '}{t('profiles.selectedMcp', { count: profile.mcpServers.length })}
          {' · '}{t(memorySummaryKey(profile))}
          {' · '}{t(routingSummaryKey(profile))}
          {sandboxSummary && ` · ${sandboxSummary}`}
        </p>}
        <details className="profile-details">
          <summary>{t('profiles.configuration')} <ChevronDown size={14} aria-hidden="true" /></summary>
          <p>{profile.instructions}</p>
          {profile.mcpServers.length > 0 && <p className="control-muted">MCP · {profile.mcpServers.join(', ')}</p>}
        </details>
      </article>
      })}
    </div>}
    {memoryProfile && <ProfileMemoryDialog profile={memoryProfile} close={() => setMemoryProfile(undefined)} />}
    {deleting && <DeleteDialog title={t('profiles.deleteProfileTitle', { name: deleting.name })}
      description={t('profiles.deleteProfileDesc', { name: deleting.name })}
      close={() => setDeleting(undefined)}
      remove={async () => {
        await controls.removeProfile(deleting.id)
        changed?.()
        toast.info(t('toast.agentDeleted'))
      }} />}
  </div>
}

const capabilityTabs: readonly { id: 'Tools' | 'Skills' | 'MCP' | 'Extensions'; labelKey: MessageKey }[] = [
  { id: 'Tools', labelKey: 'profiles.tabTools' },
  { id: 'Skills', labelKey: 'profiles.tabSkills' },
  { id: 'MCP', labelKey: 'profiles.tabMcp' },
  { id: 'Extensions', labelKey: 'profiles.tabExtensions' },
] as const
type CapabilityTab = typeof capabilityTabs[number]['id']

function toggleSelection(current: string[], value: string, checked: boolean) {
  return checked ? (current.includes(value) ? current : [...current, value]) : current.filter(item => item !== value)
}

function ProfileFullEditor({ initial, sandboxSettings, close, saved }: {
  initial?: AgentProfile
  sandboxSettings?: SandboxSettingsResponse
  close: () => void
  saved: (profile: AgentProfile, updatedSandbox?: SandboxSettingsResponse) => void
}) {
  const { t } = useI18n()
  const developerTools = useHarnessLab()
  const isDefault = initial?.id === DEFAULT_PROFILE_ID
  const id = useId()
  const [capTab, setCapTab] = useState<CapabilityTab>('Tools')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inheritSkills, setInheritSkills] = useState(Boolean(isDefault && initial?.inheritSkills !== false))
  const [inheritExtensions, setInheritExtensions] = useState(Boolean(isDefault && initial?.inheritExtensions !== false))
  const [selectedSkills, setSelectedSkills] = useState<string[]>(() => initial?.skillIds ?? [])
  const [selectedExtensions, setSelectedExtensions] = useState<string[]>(() => initial?.extensionIds ?? [])
  const [selectedMcp, setSelectedMcp] = useState<string[]>(() => initial?.mcpServers ?? [])
  const [selectedToolList, setSelectedToolList] = useState<ProfileTool[]>(() => [...(initial?.tools ?? NEW_AGENT_DEFAULT_TOOLS)])
  const [memoryEnabled, setMemoryEnabled] = useState<boolean>(() => Boolean(initial?.memory?.enabled))
  const [memoryMode, setMemoryMode] = useState<MemoryDiscoveryMode>(() => initial?.memory?.mode === 'direct' ? 'direct' : 'deferred')
  const [worktreeDefault, setWorktreeDefault] = useState<ProfileWorktreeDefault>(() => initial?.worktreeDefault === 'new' ? 'new' : 'off')
  const [defaultModel, setDefaultModel] = useState<StageModelChoice | undefined>(initial?.defaultModel)
  const [routingEnabled, setRoutingEnabled] = useState(() => Boolean(initial?.stageRouting?.enabled))
  const [routingRoles, setRoutingRoles] = useState<StageRoleValues>(() => ({
    plan: initial?.stageRouting?.plan,
    execute: initial?.stageRouting?.execute,
    verify: initial?.stageRouting?.verify,
  }))
  const [routingMaxReplans, setRoutingMaxReplans] = useState(() => String(initial?.stageRouting?.maxReplans ?? 1))
  const loadSkills = useCallback(() => controls.skills('', true), [])
  const loadExtensions = useCallback(() => controls.extensions('', true), [])
  const skills = useLoad(loadSkills)
  const extensions = useLoad(loadExtensions)
  const integrations = useLoad(controls.mcp)
  const memoryInfo = useLoad(controls.memorySettings)
  const models = useLoad(controls.models)
  const [sandboxData, setSandboxData] = useState<SandboxSettingsResponse | undefined>(sandboxSettings)
  const [sandboxDraft, setSandboxDraft] = useState<ScopeOverrideDraft>(() =>
    draftFromOverride(initial ? sandboxSettings?.policy.profileOverrides[initial.id] : undefined),
  )
  const [sandboxDirty, setSandboxDirty] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(() => Boolean(
    initial && (
      initial.stageRouting?.enabled ||
      initial.memory?.enabled ||
      initial.worktreeDefault === 'new' ||
      Boolean(sandboxSettings?.policy.profileOverrides[initial.id])
    ),
  ))

  useEffect(() => {
    if (sandboxSettings) return
    let active = true
    void api.sandboxSettings().then(response => {
      if (!active) return
      setSandboxData(response)
      if (!sandboxDirty) {
        setSandboxDraft(draftFromOverride(initial ? response.policy.profileOverrides[initial.id] : undefined))
      }
    }).catch(() => {})
    return () => { active = false }
  }, [initial, sandboxDirty, sandboxSettings])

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
  const unavailableServers = servers
    ? knownMcpNames.filter(name => !servers.some(server => server.name === name))
    : undefined

  const editorTitle = isDefault
    ? t('profiles.editDefaultProfile')
    : initial
      ? t('profiles.editProfileNamed', { name: initial.name })
      : t('profiles.newProfile')

  function capPanel(tab: CapabilityTab) {
    return {
      role: 'tabpanel' as const,
      id: `${id}-${tab}-panel`,
      'aria-labelledby': `${id}-${tab}-tab`,
      hidden: tab !== capTab,
      className: 'profile-cap-panel',
      tabIndex: 0,
    }
  }

  return <section className="profile-full-editor" aria-label={editorTitle}>
    <header className="profile-editor-topbar">
      <button className="btn btn-ghost btn-sm profile-back-btn" type="button" disabled={busy} onClick={close}>
        <ArrowLeft size={16} aria-hidden="true" />
        <span>{t('profiles.backToAgents')}</span>
      </button>
      <h2>{editorTitle}</h2>
    </header>

    <form className="control-form profile-full-form" noValidate onSubmit={async event => {
      const form = capture(event)
      const invalid = event.currentTarget.querySelector<HTMLInputElement | HTMLTextAreaElement>('input:invalid, textarea:invalid')
      if (invalid) {
        requestAnimationFrame(() => invalid.reportValidity())
        return
      }
      if (routingEnabled && (!routingRoles.plan || !routingRoles.execute)) {
        setAdvancedOpen(true)
        setError(t('profiles.routingNeedModels'))
        return
      }
      const parsedReplans = Number(routingMaxReplans)
      if (routingMaxReplans.trim() === '' || !Number.isInteger(parsedReplans) || parsedReplans < 0 || parsedReplans > 10) {
        setAdvancedOpen(true)
        setError(t('models.stageMaxReplansHint'))
        return
      }
      setBusy(true)
      setError('')
      try {
        const stageRouting = {
          enabled: routingEnabled,
          ...(routingRoles.plan ? { plan: routingRoles.plan } : {}),
          ...(routingRoles.execute ? { execute: routingRoles.execute } : {}),
          ...(routingRoles.verify === null ? { verify: null } : routingRoles.verify ? { verify: routingRoles.verify } : {}),
          maxReplans: parsedReplans,
        }
        const input = {
          description: fieldValue(form, 'description'), instructions: fieldValue(form, 'instructions'),
          tools: PROFILE_TOOLS.filter(tool => selectedToolList.includes(tool)),
          skillIds: inheritSkills ? [] : selectedSkills,
          extensionIds: inheritExtensions ? [] : selectedExtensions,
          mcpServers: selectedMcp,
          memory: { enabled: memoryEnabled, mode: memoryMode },
          worktreeDefault,
          ...(defaultModel ? { defaultModel } : {}),
          stageRouting,
        }
        let savedProfile: AgentProfile
        if (isDefault) savedProfile = await controls.saveDefaultProfile({ ...input, inheritSkills, inheritExtensions, inheritMcp: false })
        else {
          const profile = { ...input, name: fieldValue(form, 'name') }
          savedProfile = initial ? await controls.saveProfile(initial.id, profile) : await controls.addProfile(profile)
        }
        const sandboxOverride = overrideFromDraft(sandboxDraft)
        let updatedSandbox: SandboxSettingsResponse | undefined
        if (sandboxDirty || (!initial && sandboxOverride !== null)) {
          updatedSandbox = await api.setProfileSandboxOverride(savedProfile.id, sandboxOverride)
        }
        saved(savedProfile, updatedSandbox)
      } catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      {/* Primary Section 1: Identity & Instructions */}
      <section className="profile-editor-section surface-card" aria-labelledby={`${id}-identity`}>
        <h3 id={`${id}-identity`} className="profile-section-title">{t('profiles.sectionIdentity')}</h3>
        <div className="profile-basic">
          {!isDefault && <label>{t('common.name')}<input className="input" name="name" required maxLength={80} defaultValue={initial?.name} /></label>}
          <label className={isDefault ? 'profile-basic-wide' : undefined}>{t('common.description')}<input className="input" name="description" maxLength={280} defaultValue={initial?.description} /></label>
          <label className="profile-basic-wide">{t('profiles.instructions')}<textarea className="textarea profile-instructions-area" name="instructions" rows={7} required maxLength={20_000}
            defaultValue={initial?.instructions} /></label>
        </div>
      </section>

      {/* Primary Section 2: Model */}
      <section className="profile-editor-section surface-card" aria-labelledby={`${id}-model`}>
        <div className="profile-tool-group-header">
          <h3 id={`${id}-model`} className="profile-section-title">{t('profiles.defaultModel')}</h3>
          <span className="profile-tool-group-description">{routingEnabled ? t('profiles.routingModeHint') : t('profiles.defaultModelHint')}</span>
        </div>
        {!routingEnabled && models.data && (
          <SingleModelField options={models.data.stageRouting.options} value={defaultModel}
            onChange={setDefaultModel} disabled={busy} ariaLabel={t('profiles.defaultModel')} />
        )}
        {routingEnabled && (
          <p className="control-muted">{t('profiles.modelOverriddenByRouting')}</p>
        )}
      </section>

      {/* Primary Section 3: Core Capabilities */}
      <section className="profile-editor-section surface-card" aria-labelledby={`${id}-capabilities`}>
        <div className="profile-capabilities-head">
          <h3 id={`${id}-capabilities`} className="profile-section-title">{t('profiles.sectionCapabilities')}</h3>
          <div className="app-tabs profile-cap-tabs" role="tablist" aria-label={t('profiles.settingsTabsAria')} onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const index = capabilityTabs.findIndex(tab => tab.id === capTab)
            const step = event.key === 'ArrowRight' ? 1 : -1
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? capabilityTabs.length - 1 : (index + step + capabilityTabs.length) % capabilityTabs.length
            setCapTab(capabilityTabs[next].id)
            event.currentTarget.querySelectorAll('button')[next]?.focus()
          }}>
            {capabilityTabs.map(({ id: tab, labelKey }) => {
              const badge = tab === 'Tools'
                ? String(selectedToolList.length)
                : tab === 'Skills'
                  ? (inheritSkills ? t('profiles.tabInherited') : String(selectedSkills.length))
                  : tab === 'MCP'
                    ? String(selectedMcp.length)
                    : (inheritExtensions ? t('profiles.tabInherited') : String(selectedExtensions.length))
              return <button type="button" role="tab" key={tab} id={`${id}-${tab}-tab`}
                aria-controls={`${id}-${tab}-panel`} aria-selected={capTab === tab} tabIndex={capTab === tab ? 0 : -1}
                onClick={() => setCapTab(tab)}>{t(labelKey)}<span className="profile-tab-count" aria-hidden="true">{badge}</span></button>
            })}
          </div>
        </div>

        <div {...capPanel('Tools')}>
          <ToolChoices
            selected={selectedToolList}
            onToggle={(tool, checked) => setSelectedToolList(current =>
              checked ? [...new Set([...current, tool])] : current.filter(item => item !== tool))}
            memoryEnabled={memoryEnabled}
            memoryMode={memoryMode}
            mcpCount={selectedMcp.length}
            extensionCount={selectedExtensions.length}
            inheritExtensions={inheritExtensions}
          />
        </div>

        <div {...capPanel('Skills')}>
          {isDefault && <label className="check-field">
            <input className="checkbox checkbox-sm" type="checkbox" checked={inheritSkills}
              onChange={event => setInheritSkills(event.target.checked)} />{t('profiles.inheritSkillsLabel')}
          </label>}
          {!inheritSkills && <p className="control-muted">{t('profiles.skillsHint')}</p>}
          {!inheritSkills && skills.error && <p role="alert">{skills.error}</p>}
          {!inheritSkills && skillGroups?.length === 0 && !unavailableSkills?.length && <p className="control-muted">{t('profiles.noGlobalSkills')}</p>}
          <div className="profile-resource-groups" hidden={inheritSkills}>
            {skillGroups?.map(group => <section className="profile-tool-group" role="group"
              aria-labelledby={`${id}-skill-${group.id}`} key={group.id}>
              <div className="profile-tool-group-header">
                <h4 className="profile-tool-group-title" id={`${id}-skill-${group.id}`}>{t(skillGroupKeys[group.id].label)}</h4>
                <span className="profile-tool-group-description">{t(skillGroupKeys[group.id].desc)}</span>
              </div>
              <div className="profile-resource-grid">
                {group.skills.map(item => <label className="check-field profile-tool-item" key={item.id}>
                  <input className="checkbox checkbox-sm" type="checkbox" name="skill" value={item.id} aria-label={item.name}
                    disabled={inheritSkills} checked={selectedSkills.includes(item.id)}
                    onChange={event => setSelectedSkills(current => toggleSelection(current, item.id, event.target.checked))} />
                  <span className="profile-item-name">{item.name}</span>
                  {item.hidden && <span className="profile-item-meta">{t('common.hidden')}</span>}
                </label>)}
              </div>
            </section>)}
            {Boolean(unavailableSkills?.length) && <section className="profile-tool-group" role="group"
              aria-labelledby={`${id}-skill-unavailable`}>
              <div className="profile-tool-group-header">
                <h4 className="profile-tool-group-title" id={`${id}-skill-unavailable`}>{t('profiles.skillGroupUnavailable')}</h4>
                <span className="profile-tool-group-description" role="status">{t('profiles.skillUnavailableDesc')}</span>
              </div>
              <div className="profile-resource-grid">
                {unavailableSkills?.map(skillId => <label className="check-field profile-tool-item" key={skillId}>
                  <input className="checkbox checkbox-sm" type="checkbox" name="skill" value={skillId} disabled={inheritSkills}
                    checked={selectedSkills.includes(skillId)}
                    onChange={event => setSelectedSkills(current => toggleSelection(current, skillId, event.target.checked))} />
                  <span className="profile-item-name">{t('profiles.skillUnavailableItem', { id: skillId })}</span>
                </label>)}
              </div>
            </section>}
          </div>
        </div>

        <div {...capPanel('MCP')}>
          <p className="control-muted">{t('profiles.mcpHint')}</p>
          {integrations.error && <p role="alert">{integrations.error}</p>}
          {integrations.data?.issue && <p className="control-muted" role="status">{integrations.data.issue}</p>}
          {servers?.map(server => server.issue && selectedMcp.includes(server.name) &&
            <p key={server.name} className="control-message" role="status">{server.name}: {server.issue}</p>)}
          {mcpGroups?.length === 0 && !unavailableServers?.length && <p className="control-muted">{t('profiles.noMcpConfigured')}</p>}
          <div className="profile-resource-groups">
            {mcpGroups?.map(group => <section className="profile-tool-group" role="group"
              aria-labelledby={`${id}-mcp-${group.id}`} key={group.id}>
              <div className="profile-tool-group-header">
                <h4 className="profile-tool-group-title" id={`${id}-mcp-${group.id}`}>{t(mcpGroupKeys[group.id].label)}</h4>
                <span className="profile-tool-group-description">{t(mcpGroupKeys[group.id].desc)}</span>
              </div>
              <div className="profile-resource-grid">
                {group.servers.map(server => <label className="check-field profile-tool-item" key={server.name} title={server.issue}>
                  <input className="checkbox checkbox-sm" type="checkbox" name="mcp" value={server.name} aria-label={server.name}
                    checked={selectedMcp.includes(server.name)}
                    onChange={event => setSelectedMcp(current => toggleSelection(current, server.name, event.target.checked))} />
                  <span className="profile-item-name">{server.name}</span>
                  <span className="profile-item-meta">
                    {server.tools.length > 0
                      ? t('extensions.toolsCount', { count: server.tools.length })
                      : server.transport === 'http' ? 'Streamable HTTP' : 'stdio'}
                  </span>
                </label>)}
              </div>
            </section>)}
            {Boolean(unavailableServers?.length) && <section className="profile-tool-group" role="group"
              aria-labelledby={`${id}-mcp-unavailable`}>
              <div className="profile-tool-group-header">
                <h4 className="profile-tool-group-title" id={`${id}-mcp-unavailable`}>{t('profiles.mcpGroupUnavailable')}</h4>
                <span className="profile-tool-group-description" role="status">{t('profiles.mcpUnavailableDesc')}</span>
              </div>
              <div className="profile-resource-grid">
                {unavailableServers?.map(name => <label className="check-field profile-tool-item" key={name}>
                  <input className="checkbox checkbox-sm" type="checkbox" name="mcp" value={name}
                    checked={selectedMcp.includes(name)}
                    onChange={event => setSelectedMcp(current => toggleSelection(current, name, event.target.checked))} />
                  <span className="profile-item-name">{t('profiles.mcpUnavailableItem', { name })}</span>
                </label>)}
              </div>
            </section>}
          </div>
        </div>

        <div {...capPanel('Extensions')}>
          {isDefault && <label className="check-field">
            <input className="checkbox checkbox-sm" type="checkbox" checked={inheritExtensions}
              onChange={event => setInheritExtensions(event.target.checked)} />{t('profiles.inheritExtensionsLabel')}
          </label>}
          {!inheritExtensions && <p className="control-muted">{t('profiles.extensionsHint')}</p>}
          {!inheritExtensions && extensions.error && <p role="alert">{extensions.error}</p>}
          {!inheritExtensions && !extensions.data && !extensions.error && <SkeletonList count={2} layout="rows" label={t('plugins.loadingExtensions')} />}
          {!inheritExtensions && extensionGroups?.length === 0 && !unavailableExtensions?.length && <p className="control-muted">{t('profiles.noGlobalExtensions')}</p>}
          <div className="profile-resource-groups" hidden={inheritExtensions}>
            {extensionGroups?.map(group => {
              const label = t(extGroupKeys[group.id].label)
              const desc = t(extGroupKeys[group.id].desc)
              const items = <div className="profile-resource-grid">
                {group.extensions.map(item => <label className="check-field profile-tool-item" key={item.id}>
                  <input className="checkbox checkbox-sm" type="checkbox" name="extension" value={item.id} aria-label={item.name}
                    disabled={inheritExtensions} checked={selectedExtensions.includes(item.id)}
                    onChange={event => setSelectedExtensions(current => toggleSelection(current, item.id, event.target.checked))} />
                  <span className="profile-item-name">{item.name}</span>
                  <span className="profile-item-meta">
                    {group.id === 'tools'
                      ? t('extensions.toolsCount', { count: item.tools.length })
                      : group.id === 'incompatible'
                        ? (item.compatibility === 'unsupported'
                          ? t('extensions.unsupported')
                          : item.error ? t('extensions.error') : t('extensions.tuiOnly'))
                        : item.source}
                    {item.hidden ? ` · ${t('common.hidden')}` : ''}
                  </span>
                </label>)}
              </div>
              if (group.collapsible) {
                const hasSelected = group.extensions.some(item => selectedExtensions.includes(item.id))
                return <details className="profile-tool-group profile-extension-secondary" key={group.id} open={hasSelected}>
                  <summary className="profile-tool-group-summary">
                    <span className="profile-tool-group-title">{label} ({group.extensions.length})</span>
                    <span className="profile-tool-group-description">{desc}</span>
                    <ChevronDown size={14} aria-hidden="true" />
                  </summary>
                  {items}
                </details>
              }
              return <section className="profile-tool-group" role="group"
                aria-labelledby={`${id}-ext-${group.id}`} key={group.id}>
                <div className="profile-tool-group-header">
                  <h4 className="profile-tool-group-title" id={`${id}-ext-${group.id}`}>{label}</h4>
                  <span className="profile-tool-group-description">{desc}</span>
                </div>
                {items}
              </section>
            })}
            {Boolean(unavailableExtensions?.length) && <section className="profile-tool-group" role="group"
              aria-labelledby={`${id}-ext-unavailable`}>
              <div className="profile-tool-group-header">
                <h4 className="profile-tool-group-title" id={`${id}-ext-unavailable`}>{t('profiles.extGroupUnavailable')}</h4>
                <span className="profile-tool-group-description" role="status">{t('profiles.extUnavailableDesc')}</span>
              </div>
              <div className="profile-resource-grid">
                {unavailableExtensions?.map(extId => <label className="check-field profile-tool-item" key={extId}>
                  <input className="checkbox checkbox-sm" type="checkbox" name="extension" value={extId} disabled={inheritExtensions}
                    checked={selectedExtensions.includes(extId)}
                    onChange={event => setSelectedExtensions(current => toggleSelection(current, extId, event.target.checked))} />
                  <span className="profile-item-name">{t('profiles.extUnavailableItem', { id: extId })}</span>
                </label>)}
              </div>
            </section>}
          </div>
        </div>
      </section>

      {/* Collapsible Advanced Settings */}
      <details
        className="surface-disclosure profile-advanced-disclosure"
        open={advancedOpen}
        onToggle={event => setAdvancedOpen(event.currentTarget.open)}
      >
        <summary className="surface-disclosure-summary">
          <div className="surface-disclosure-heading">
            <span>{t('profiles.advancedSettings')}</span>
            <span className="control-muted">{t('profiles.advancedSummary', {
              routing: routingEnabled ? t('profiles.advancedStateOn') : t('profiles.advancedStateOff'),
              memory: memoryEnabled ? t('profiles.advancedStateOn') : t('profiles.advancedStateOff'),
              sandbox: overrideFromDraft(sandboxDraft) !== null ? t('profiles.advancedStateCustom') : t('profiles.advancedStateDefault'),
            })}</span>
          </div>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>

        <div className="surface-disclosure-body profile-advanced-body">
          {/* Stage Orchestration */}
          <section className="profile-advanced-card" aria-labelledby={`${id}-routing`}>
            <h3 id={`${id}-routing`} className="profile-section-title">{t('profiles.tabRouting')}</h3>
            <label className="check-field profile-orchestration-toggle">
              <input className="toggle toggle-sm" type="checkbox" role="switch" checked={routingEnabled} disabled={busy}
                aria-label={t('profiles.routingEnabled')}
                onChange={event => {
                  const next = event.target.checked
                  setRoutingEnabled(next)
                  if (next && !routingRoles.plan && !routingRoles.execute && models.data) {
                    setRoutingRoles({
                      plan: models.data.stageRouting.plan, execute: models.data.stageRouting.execute,
                      verify: models.data.stageRouting.verify ?? null,
                    })
                    setRoutingMaxReplans(String(models.data.stageRouting.maxReplans))
                  }
                }} />
              <span>{t('profiles.routingEnabled')}</span>
            </label>
            <p className="control-muted">{routingEnabled ? t('profiles.routingModeHint') : t('profiles.routingOffHint')}</p>
            {routingEnabled && <>
              {models.data && <StageRoutingFields options={models.data.stageRouting.options}
                value={routingRoles} disabled={busy} onChange={setRoutingRoles} />}
              <StageMaxReplansField value={routingMaxReplans} disabled={busy} onChange={setRoutingMaxReplans} />
            </>}
          </section>

          {/* Persistent Memory */}
          <section className="profile-advanced-card profile-memory-panel" aria-labelledby={`${id}-memory`}>
            <h3 id={`${id}-memory`} className="profile-section-title">{t('profiles.tabMemory')}</h3>
            <label className="check-field profile-memory-toggle">
              <input className="checkbox checkbox-sm" type="checkbox" name="memoryEnabled" checked={memoryEnabled}
                onChange={event => setMemoryEnabled(event.target.checked)} />
              {t('profiles.memoryEnabled')}
            </label>
            <p className="control-muted">
              {memoryEnabled ? t('profiles.memoryEnabledHint') : t('profiles.memoryDisabledHint')}
            </p>
            {memoryEnabled && <section className="profile-tool-group" role="radiogroup" aria-labelledby={`${id}-memory-mode`}>
              <div className="profile-tool-group-header">
                <h4 className="profile-tool-group-title" id={`${id}-memory-mode`}>{t('profiles.memoryDiscoveryTitle')}</h4>
                <span className="profile-tool-group-description">{t('profiles.memoryDiscoveryDesc')}</span>
              </div>
              <div className="memory-mode-grid">
                <label className="memory-choice-card" data-selected={memoryMode === 'deferred' || undefined}>
                  <input type="radio" name="memoryMode" value="deferred" checked={memoryMode === 'deferred'}
                    onChange={() => setMemoryMode('deferred')} />
                  <div className="memory-choice-body">
                    <span className="memory-choice-title">{t('profiles.memoryDeferredTitle')}</span>
                    <span className="memory-choice-desc">{t('profiles.memoryDeferredDesc')}</span>
                  </div>
                </label>
                <label className="memory-choice-card" data-selected={memoryMode === 'direct' || undefined}>
                  <input type="radio" name="memoryMode" value="direct" checked={memoryMode === 'direct'}
                    onChange={() => setMemoryMode('direct')} />
                  <div className="memory-choice-body">
                    <span className="memory-choice-title">{t('profiles.memoryDirectTitle')}</span>
                    <span className="memory-choice-desc">{t('profiles.memoryDirectDesc')}</span>
                  </div>
                </label>
              </div>
            </section>}
            {memoryInfo.data && <div className="profile-tool-group profile-memory-summary">
              <div className="profile-tool-group-header">
                <h4 className="profile-tool-group-title">{t('profiles.memoryActiveBackend')}</h4>
                <span className="memory-status-pill" data-status={memoryInfo.data.health.status}>
                  {memoryInfo.data.health.status === 'ready' ? t('common.ready') : memoryInfo.data.health.status === 'unconfigured' ? t('profiles.memoryNeedsSetup') : t('mcp.errorStatus')}
                </span>
              </div>
              <p className="control-muted">
                {t('profiles.memoryBackendLocal')}
                {initial && memoryInfo.data.health.profileCounts && ` · ${t('profiles.memoryStoredEntries', { count: memoryInfo.data.health.profileCounts[initial.id] ?? 0 })}`}
              </p>
              <p className="control-muted">{t('profiles.memoryManageInSettings')}</p>
            </div>}
          </section>

          {/* OS Sandbox override */}
          <section className="profile-advanced-card profile-sandbox-panel" aria-labelledby={`${id}-sandbox`}>
            <div className="field-label-with-help">
              <h3 id={`${id}-sandbox`} className="profile-section-title">{t('sandbox.heading')}</h3>
              <FieldHelp label={t('sandbox.profileSectionHelpAria')}>
                <span className="field-help-tooltip-desc">{t('sandbox.profileSectionHint')}</span>
              </FieldHelp>
            </div>
            {sandboxData && <SandboxBaselineBanner policy={sandboxData.policy} status={sandboxData.status} />}
            <SandboxScopeOverrideFields draft={sandboxDraft} disabled={busy}
              onChange={next => { setSandboxDraft(next); setSandboxDirty(true) }} />
            {overrideFromDraft(sandboxDraft) !== null && <div className="sandbox-reset-row">
              <button className="btn btn-sm btn-ghost" type="button" disabled={busy}
                onClick={() => { setSandboxDraft(draftFromOverride()); setSandboxDirty(true) }}>
                <RotateCcw size={14} aria-hidden="true" /> {t('sandbox.resetOverride')}
              </button>
            </div>}
          </section>

          {/* Worktree default (Harness Lab only) */}
          {developerTools && (
            <section className="profile-advanced-card" aria-labelledby={`${id}-worktree`}>
              <div className="control-form-field">
                <span id={`${id}-worktree`} className="control-form-label">{t('profiles.worktreeDefaultLabel')}</span>
                <Select ariaLabel={t('profiles.worktreeDefaultLabel')} name="worktreeDefault" value={worktreeDefault} disabled={busy}
                  onChange={value => setWorktreeDefault(value as ProfileWorktreeDefault)}>
                  <option value="off">{t('profiles.worktreeDefaultOff')}</option>
                  <option value="new">{t('profiles.worktreeDefaultNew')}</option>
                </Select>
                <span className="control-muted">{t('profiles.worktreeDefaultHint')}</span>
              </div>
            </section>
          )}
        </div>
      </details>

      {error && <p role="alert">{error}</p>}

      <footer className="profile-editor-footer">
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={close}>{t('common.cancel')}</button>
        <button
          className="btn btn-primary"
          type="submit"
          disabled={busy || (!inheritSkills && !globalSkills) || (!inheritExtensions && !globalExtensions) || !servers}
        >
          {busy
            ? (initial ? t('common.saving') : t('common.creating'))
            : (initial ? t('profiles.saveAgent') : t('profiles.createAgent'))}
        </button>
      </footer>
    </form>
  </section>
}

const OPT_IN_TOOL_GROUP_IDS = new Set(['models', 'governance', 'automations', 'system', 'other'])

function ToolChoices({
  selected = NEW_AGENT_DEFAULT_TOOLS,
  onToggle,
  memoryEnabled = false,
  memoryMode = 'deferred',
  mcpCount = 0,
  extensionCount = 0,
  inheritExtensions = false,
}: {
  selected?: readonly ProfileTool[]
  onToggle: (tool: ProfileTool, checked: boolean) => void
  memoryEnabled?: boolean
  memoryMode?: MemoryDiscoveryMode
  mcpCount?: number
  extensionCount?: number
  inheritExtensions?: boolean
}) {
  const { t } = useI18n()
  const id = useId()
  const groups = groupProfileTools(PROFILE_TOOLS)
  const baselineGroups = groups.filter(group => !OPT_IN_TOOL_GROUP_IDS.has(group.id))
  const optInGroups = groups.filter(group => OPT_IN_TOOL_GROUP_IDS.has(group.id))
  const optInSelectedCount = optInGroups.reduce(
    (sum, group) => sum + group.tools.filter(tool => selected.includes(tool)).length,
    0,
  )
  const [optInOpen, setOptInOpen] = useState(() => optInSelectedCount > 0)
  function toolName(tool: ProfileTool) {
    return t(profileToolLabelKey(tool))
  }
  const renderGroup = (group: (typeof groups)[number]) => (
    <section className="profile-tool-group" role="group" aria-labelledby={`${id}-${group.id}`}
      data-wide={group.tools.length > 2 || undefined} key={group.id}>
      <div className="profile-tool-group-header">
        <h3 className="profile-tool-group-title" id={`${id}-${group.id}`}>{t(toolGroupKeys[group.id].label)}</h3>
        <span className="profile-tool-group-description">{t(toolGroupKeys[group.id].desc)}</span>
      </div>
      <div className="profile-tool-grid">
        {group.tools.map(tool => <label className="check-field profile-tool-item" key={tool} title={tool}>
          <input className="checkbox checkbox-sm" type="checkbox" name="tool" value={tool}
            checked={selected.includes(tool)}
            onChange={event => onToggle(tool, event.target.checked)} />
          <span>{toolName(tool)}</span>
        </label>)}
      </div>
    </section>
  )
  const memorySummary = memoryEnabled
    ? (memoryMode === 'direct' ? t('profiles.toolsExternalMemoryDirect') : t('profiles.toolsExternalMemoryDeferred'))
    : t('profiles.toolsExternalMemoryOff')
  const extensionSummary = inheritExtensions
    ? t('profiles.toolsExternalExtensionsAll')
    : t('profiles.toolsExternalExtensionsCount', { count: extensionCount })
  return <>
    <p className="control-muted">{t('profiles.toolsHint')}</p>
    <div className="profile-tool-groups">
      {baselineGroups.map(renderGroup)}
    </div>
    {optInGroups.length > 0 && (
      <details
        className="profile-tool-group profile-extension-secondary profile-optin-tools"
        open={optInOpen}
        onToggle={event => setOptInOpen(event.currentTarget.open)}
      >
        <summary className="profile-tool-group-summary">
          <span className="profile-tool-group-title">{t('profiles.optInToolsTitle')}</span>
          <span className="profile-tool-group-description">{t('profiles.optInToolsDesc', { count: optInSelectedCount })}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <div className="profile-tool-groups">
          {optInGroups.map(renderGroup)}
        </div>
      </details>
    )}
    <details className="profile-tool-group profile-extension-secondary" style={{ marginTop: 8 }}>
      <summary className="profile-tool-group-summary">
        <span className="profile-tool-group-title">{t('profiles.toolsExternalTitle')}</span>
        <span className="profile-tool-group-description">{t('profiles.toolsExternalDesc')}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <div className="profile-resource-grid" style={{ marginTop: 2 }}>
        <span className="profile-tool-group-description">{t('profiles.tabMemory')}: {memorySummary}</span>
        <span className="profile-tool-group-description">{t('profiles.tabMcp')}: {t('profiles.toolsExternalMcpCount', { count: mcpCount })}</span>
        <span className="profile-tool-group-description">{t('profiles.tabExtensions')}: {extensionSummary}</span>
      </div>
    </details>
  </>
}
