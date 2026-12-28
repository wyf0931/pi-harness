import { useEffect, useId, useState } from 'react'
import { CheckCircle2, Plus, RotateCcw, Shield, XCircle } from 'lucide-react'
import type {
  AgentProfile,
  SandboxBackendId,
  SandboxFilesystemMode,
  SandboxGitCredentialsMode,
  SandboxNetworkMode,
  SandboxPolicy,
  SandboxScopeOverride,
  SandboxStatus,
  SandboxTestCheck,
  SandboxTestResult,
  Workspace,
} from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText, FieldHelp } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

export type ScopeModeChoice = 'inherit' | 'on' | 'off'
export type ScopeFilesystemChoice = 'inherit' | SandboxFilesystemMode
export type ScopeNetworkChoice = 'inherit' | SandboxNetworkMode
export type ScopeGitCredentialsChoice = 'inherit' | SandboxGitCredentialsMode

type TranslateFn = (key: MessageKey, params?: Record<string, string | number>) => string

export function pathsToText(paths: readonly string[] | undefined): string {
  return (paths ?? []).join('\n')
}

export function textToPaths(raw: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

export function scopeEnabledChoice(override?: SandboxScopeOverride): ScopeModeChoice {
  if (override?.enabled === true) return 'on'
  if (override?.enabled === false) return 'off'
  return 'inherit'
}

export function scopeFilesystemChoice(override?: SandboxScopeOverride): ScopeFilesystemChoice {
  return override?.filesystemMode ?? 'inherit'
}

export function scopeNetworkChoice(override?: SandboxScopeOverride): ScopeNetworkChoice {
  return override?.networkMode ?? 'inherit'
}

export function scopeGitCredentialsChoice(override?: SandboxScopeOverride): ScopeGitCredentialsChoice {
  return override?.gitCredentials ?? 'inherit'
}

export function cleanSandboxOverride(override: SandboxScopeOverride | undefined): SandboxScopeOverride | null {
  if (!override) return null
  const extraReadPaths = override.extraReadPaths?.map(p => p.trim()).filter(Boolean)
  const extraWritePaths = override.extraWritePaths?.map(p => p.trim()).filter(Boolean)
  const out: SandboxScopeOverride = {
    ...(typeof override.enabled === 'boolean' ? { enabled: override.enabled } : {}),
    ...(override.filesystemMode ? { filesystemMode: override.filesystemMode } : {}),
    ...(override.networkMode ? { networkMode: override.networkMode } : {}),
    ...(override.gitCredentials ? { gitCredentials: override.gitCredentials } : {}),
    ...(extraReadPaths?.length ? { extraReadPaths } : {}),
    ...(extraWritePaths?.length ? { extraWritePaths } : {}),
  }
  return Object.keys(out).length ? out : null
}

function updateOverrideMap(
  current: Record<string, SandboxScopeOverride>,
  id: string,
  patch: Partial<{ mode: ScopeModeChoice; filesystem: ScopeFilesystemChoice; network: ScopeNetworkChoice; gitCredentials: ScopeGitCredentialsChoice }>,
): Record<string, SandboxScopeOverride> {
  const existing = current[id] ?? {}
  const mode = patch.mode ?? scopeEnabledChoice(existing)
  const filesystem = patch.filesystem ?? scopeFilesystemChoice(existing)
  const network = patch.network ?? scopeNetworkChoice(existing)
  const gitCredentials = patch.gitCredentials ?? scopeGitCredentialsChoice(existing)
  const cleaned = cleanSandboxOverride({
    ...(existing.extraReadPaths?.length ? { extraReadPaths: existing.extraReadPaths } : {}),
    ...(existing.extraWritePaths?.length ? { extraWritePaths: existing.extraWritePaths } : {}),
    ...(mode === 'on' ? { enabled: true } : mode === 'off' ? { enabled: false } : {}),
    ...(filesystem !== 'inherit' ? { filesystemMode: filesystem } : {}),
    ...(network !== 'inherit' ? { networkMode: network } : {}),
    ...(gitCredentials !== 'inherit' ? { gitCredentials } : {}),
  })
  const next = { ...current }
  if (!cleaned) delete next[id]
  else next[id] = cleaned
  return next
}

export function localizeSandboxStatusDetail(status: SandboxStatus, t: TranslateFn): string {
  const readyMatch = /^Ready \((.+)\)$/.exec(status.detail)
  if (readyMatch) return t('sandbox.detailReady', { path: readyMatch[1] })
  const unsupportedMatch = /^Unavailable on ([^.]+)\./.exec(status.detail)
  if (unsupportedMatch) return t('sandbox.detailUnsupportedPlatform', { platform: unsupportedMatch[1] })
  const missingMatch = /^Sandbox binary not found or not executable: (.+)$/.exec(status.detail)
  if (missingMatch) return t('sandbox.detailBinaryMissing', { path: missingMatch[1] })
  const probeMatch = /^macOS Seatbelt probe failed \((.+)\)$/.exec(status.detail)
  if (probeMatch) return t('sandbox.detailProbeFailed', { detail: probeMatch[1] })
  if (status.detail.startsWith('No OS sandbox backend is available')) {
    return t('sandbox.detailNoBackend', { platform: status.platform })
  }
  return status.detail
}

function localizeSandboxCheck(check: SandboxTestCheck, t: TranslateFn): { name: string; detail: string } {
  const nameMap: Record<string, MessageKey> = {
    'Backend availability': 'sandbox.checkBackendAvailability',
    'Workspace read & write': 'sandbox.checkWorkspaceReadWrite',
    'Block unauthorized write': 'sandbox.checkBlockWrite',
    'Block unauthorized read': 'sandbox.checkBlockRead',
    'File tool workspace boundary': 'sandbox.checkFileBoundary',
    'Network isolation': 'sandbox.checkNetworkIsolation',
    'Git SSH agent': 'sandbox.checkGitSshAgent',
  }
  const okDetailMap: Record<string, MessageKey> = {
    'Allowed reading and writing inside the active workspace.': 'sandbox.checkWorkspaceReadWriteOk',
    'Blocked writing outside the active workspace (kernel denied).': 'sandbox.checkBlockWriteOk',
    'Blocked reading Host data directory and sibling workspaces.': 'sandbox.checkBlockReadOk',
    'Blocked direct file tool access outside the active workspace.': 'sandbox.checkFileBoundaryOk',
    'Blocked outbound network requests while network mode is Off.': 'sandbox.checkNetworkIsolationOk',
  }
  const readyMatch = /^Ready \((.+)\)$/.exec(check.detail)
  const missingMatch = /^Sandbox binary not found or not executable: (.+)$/.exec(check.detail)
  const detail = readyMatch
    ? t('sandbox.detailReady', { path: readyMatch[1] })
    : missingMatch
      ? t('sandbox.detailBinaryMissing', { path: missingMatch[1] })
      : okDetailMap[check.detail]
        ? t(okDetailMap[check.detail])
        : check.detail
  return {
    name: nameMap[check.name] ? t(nameMap[check.name]) : check.name,
    detail,
  }
}

export function formatSandboxOverrideSummary(override: SandboxScopeOverride | undefined, t: TranslateFn): string | undefined {
  const cleaned = cleanSandboxOverride(override)
  if (!cleaned) return undefined
  const parts: string[] = []
  if (cleaned.enabled === true) parts.push(t('sandbox.cardForcedOn'))
  else if (cleaned.enabled === false) parts.push(t('sandbox.cardDisabled'))
  else parts.push(t('sandbox.cardCustom'))
  if (cleaned.filesystemMode) {
    parts.push(cleaned.filesystemMode === 'workspace-strict' ? t('sandbox.fsShortStrict') : t('sandbox.fsShortWrite'))
  }
  if (cleaned.networkMode) {
    parts.push(cleaned.networkMode === 'on' ? t('sandbox.baselineNetworkOn') : t('sandbox.baselineNetworkOff'))
  }
  if (cleaned.gitCredentials) {
    parts.push(
      cleaned.gitCredentials === 'ssh-agent'
        ? t('sandbox.gitCredShortSshAgent')
        : cleaned.gitCredentials === 'host'
          ? t('sandbox.gitCredShortHost')
          : t('sandbox.gitCredShortOff'),
    )
  }
  return parts.join(' · ')
}

export function resolveClientEffectiveSandbox(
  policy: SandboxPolicy | undefined,
  scope?: { workspaceId?: string; profileId?: string },
): { enabled: boolean; filesystemMode: SandboxFilesystemMode; networkMode: SandboxNetworkMode } | undefined {
  if (!policy) return undefined
  let enabled = policy.enabled
  let filesystemMode = policy.filesystemMode
  let networkMode = policy.networkMode
  const ws = scope?.workspaceId ? policy.workspaceOverrides[scope.workspaceId] : undefined
  if (ws) {
    if (typeof ws.enabled === 'boolean') enabled = ws.enabled
    if (ws.filesystemMode) filesystemMode = ws.filesystemMode
    if (ws.networkMode) networkMode = ws.networkMode
  }
  const prof = scope?.profileId ? policy.profileOverrides[scope.profileId] : undefined
  if (prof) {
    if (typeof prof.enabled === 'boolean') enabled = prof.enabled
    if (prof.filesystemMode) filesystemMode = prof.filesystemMode
    if (prof.networkMode) networkMode = prof.networkMode
  }
  return { enabled, filesystemMode, networkMode }
}

function SandboxBackendHelp() {
  const { t } = useI18n()
  return <FieldHelp label={t('sandbox.backendHelpAria')}>
    <span className="field-help-tooltip-item"><strong>{t('sandbox.backendAutoOption')}</strong><span>{t('sandbox.backendAutoHelp')}</span></span>
    <span className="field-help-tooltip-item"><strong>{t('sandbox.backendMacOs')}</strong><span>{t('sandbox.backendMacOsHelp')}</span></span>
  </FieldHelp>
}

function SandboxNetworkHelp() {
  const { t } = useI18n()
  return <FieldHelp label={t('sandbox.networkHelpAria')}>
    <span className="field-help-tooltip-item"><strong>{t('sandbox.networkOffOption')}</strong><span>{t('sandbox.networkOffHelp')}</span></span>
    <span className="field-help-tooltip-item"><strong>{t('sandbox.networkOnOption')}</strong><span>{t('sandbox.networkOnHelp')}</span></span>
  </FieldHelp>
}

function SandboxFilesystemHelp() {
  const { t } = useI18n()
  return <FieldHelp label={t('sandbox.fsHelpAria')}>
    <span className="field-help-tooltip-item"><strong>{t('sandbox.fsWorkspaceWriteOption')}</strong><span>{t('sandbox.fsWorkspaceWriteHelp')}</span></span>
    <span className="field-help-tooltip-item"><strong>{t('sandbox.fsWorkspaceStrictOption')}</strong><span>{t('sandbox.fsWorkspaceStrictHelp')}</span></span>
  </FieldHelp>
}

function SandboxGitCredentialsHelp() {
  const { t } = useI18n()
  return <FieldHelp label={t('sandbox.gitCredHelpAria')}>
    <span className="field-help-tooltip-item"><strong>{t('sandbox.gitCredInherit')}</strong><span>{t('sandbox.gitCredInheritHelp')}</span></span>
    <span className="field-help-tooltip-item"><strong>{t('sandbox.gitCredOff')}</strong><span>{t('sandbox.gitCredOffHelp')}</span></span>
    <span className="field-help-tooltip-item"><strong>{t('sandbox.gitCredSshAgent')}</strong><span>{t('sandbox.gitCredSshAgentHelp')}</span></span>
    <span className="field-help-tooltip-item"><strong>{t('sandbox.gitCredHost')}</strong><span>{t('sandbox.gitCredHostHelp')}</span></span>
  </FieldHelp>
}

function SandboxOverviewHelp() {
  const { t } = useI18n()
  return <FieldHelp label={t('sandbox.overviewHelpAria')}>
    <span className="field-help-tooltip-desc">{t('sandbox.overviewHelp')}</span>
    <span className="field-help-tooltip-desc">{t('sandbox.scopeNote')}</span>
  </FieldHelp>
}

function SandboxExtraReadHelp() {
  const { t } = useI18n()
  return <FieldHelp label={t('sandbox.extraReadHelpAria')}>
    <span className="field-help-tooltip-desc">{t('sandbox.extraReadHelp')}</span>
  </FieldHelp>
}

function SandboxExtraWriteHelp() {
  const { t } = useI18n()
  return <FieldHelp label={t('sandbox.extraWriteHelpAria')}>
    <span className="field-help-tooltip-desc">{t('sandbox.extraWriteHelp')}</span>
  </FieldHelp>
}

function SandboxSanitizeEnvHelp() {
  const { t } = useI18n()
  return <FieldHelp label={t('sandbox.sanitizeEnvHelpAria')}>
    <span className="field-help-tooltip-desc">{t('sandbox.sanitizeEnvHelp')}</span>
  </FieldHelp>
}

function SandboxOverridesHelp() {
  const { t } = useI18n()
  return <FieldHelp label={t('sandbox.overridesHelpAria')}>
    <span className="field-help-tooltip-desc">{t('sandbox.overridesHint')}</span>
  </FieldHelp>
}

export function SandboxBaselineBanner({ policy, status }: { policy: SandboxPolicy; status?: SandboxStatus }) {
  const { t } = useI18n()
  const state = policy.enabled ? t('sandbox.baselineEnabled') : t('sandbox.baselineDisabled')
  const fs = policy.filesystemMode === 'workspace-strict' ? t('sandbox.fsShortStrict') : t('sandbox.fsShortWrite')
  const net = policy.networkMode === 'on' ? t('sandbox.baselineNetworkOn') : t('sandbox.baselineNetworkOff')
  return <div className="sandbox-status-banner">
    <Shield size={15} aria-hidden="true" />
    <span>
      <strong>{t('sandbox.baselineLabel')}</strong>{' '}
      {`${state} · ${fs} · ${net}`}
    </span>
    {status && <span className="memory-status-pill sandbox-banner-pill" data-status={status.available ? 'ready' : 'error'}>
      {status.available ? t('sandbox.statusReady') : t('sandbox.statusUnavailable')}
    </span>}
  </div>
}

export type ScopeOverrideDraft = {
  mode: ScopeModeChoice
  filesystem: ScopeFilesystemChoice
  network: ScopeNetworkChoice
  gitCredentials: ScopeGitCredentialsChoice
  extraReadText: string
  extraWriteText: string
}

export function draftFromOverride(override?: SandboxScopeOverride): ScopeOverrideDraft {
  return {
    mode: scopeEnabledChoice(override),
    filesystem: scopeFilesystemChoice(override),
    network: scopeNetworkChoice(override),
    gitCredentials: scopeGitCredentialsChoice(override),
    extraReadText: pathsToText(override?.extraReadPaths),
    extraWriteText: pathsToText(override?.extraWritePaths),
  }
}

export function overrideFromDraft(draft: ScopeOverrideDraft): SandboxScopeOverride | null {
  return cleanSandboxOverride({
    ...(draft.mode === 'on' ? { enabled: true } : draft.mode === 'off' ? { enabled: false } : {}),
    ...(draft.filesystem !== 'inherit' ? { filesystemMode: draft.filesystem } : {}),
    ...(draft.network !== 'inherit' ? { networkMode: draft.network } : {}),
    ...(draft.gitCredentials !== 'inherit' ? { gitCredentials: draft.gitCredentials } : {}),
    extraReadPaths: textToPaths(draft.extraReadText),
    extraWritePaths: textToPaths(draft.extraWriteText),
  })
}

export function SandboxScopeOverrideFields({
  draft,
  onChange,
  disabled,
}: {
  draft: ScopeOverrideDraft
  onChange: (next: ScopeOverrideDraft) => void
  disabled?: boolean
}) {
  const { t } = useI18n()
  const extraReadId = useId()
  const extraWriteId = useId()
  const isDisabledOverride = draft.mode === 'off'
  return <div className="sandbox-scope-fields">
    <div className="turn-limit-fields">
      <div className="control-form-field">
        <span className="control-form-label">{t('sandbox.modeLabel')}</span>
        <Select ariaLabel={t('sandbox.modeLabel')} value={draft.mode} disabled={disabled}
          onChange={value => onChange({ ...draft, mode: value as ScopeModeChoice })}>
          <option value="inherit">{t('sandbox.modeInherit')}</option>
          <option value="on">{t('sandbox.modeForceOn')}</option>
          <option value="off">{t('sandbox.modeDisable')}</option>
        </Select>
      </div>
      <div className="control-form-field">
        <span className="control-form-label field-label-with-help">{t('sandbox.networkLabel')}<SandboxNetworkHelp /></span>
        <Select ariaLabel={t('sandbox.networkLabel')} value={draft.network} disabled={disabled || isDisabledOverride}
          onChange={value => onChange({ ...draft, network: value as ScopeNetworkChoice })}>
          <option value="inherit">{t('sandbox.netInherit')}</option>
          <option value="off">{t('sandbox.netShortOff')}</option>
          <option value="on">{t('sandbox.netShortOn')}</option>
        </Select>
      </div>
    </div>
    <div className="turn-limit-fields">
      <div className="control-form-field">
        <span className="control-form-label field-label-with-help">{t('sandbox.filesystemLabel')}<SandboxFilesystemHelp /></span>
        <Select ariaLabel={t('sandbox.filesystemLabel')} value={draft.filesystem} disabled={disabled || isDisabledOverride}
          onChange={value => onChange({ ...draft, filesystem: value as ScopeFilesystemChoice })}>
          <option value="inherit">{t('sandbox.fsInherit')}</option>
          <option value="workspace-write">{t('sandbox.fsShortWrite')}</option>
          <option value="workspace-strict">{t('sandbox.fsShortStrict')}</option>
        </Select>
      </div>
      <div className="control-form-field">
        <span className="control-form-label field-label-with-help">{t('sandbox.gitCredLabel')}<SandboxGitCredentialsHelp /></span>
        <Select ariaLabel={t('sandbox.gitCredLabel')} value={draft.gitCredentials} disabled={disabled || isDisabledOverride}
          onChange={value => onChange({ ...draft, gitCredentials: value as ScopeGitCredentialsChoice })}>
          <option value="inherit">{t('sandbox.gitCredInherit')}</option>
          <option value="off">{t('sandbox.gitCredOff')}</option>
          <option value="ssh-agent">{t('sandbox.gitCredSshAgent')}</option>
          <option value="host">{t('sandbox.gitCredHost')}</option>
        </Select>
      </div>
    </div>
    <div className="turn-limit-fields">
      <div className="control-form-field">
        <span className="control-form-label field-label-with-help">
          <label htmlFor={extraReadId}>{t('sandbox.extraReadLabel')}</label>
          <SandboxExtraReadHelp />
        </span>
        <textarea id={extraReadId} className="textarea" rows={2} placeholder="/opt/datasets"
          value={draft.extraReadText} disabled={disabled || isDisabledOverride}
          onChange={event => onChange({ ...draft, extraReadText: event.target.value })} />
      </div>
      <div className="control-form-field">
        <span className="control-form-label field-label-with-help">
          <label htmlFor={extraWriteId}>{t('sandbox.extraWriteLabel')}</label>
          <SandboxExtraWriteHelp />
        </span>
        <textarea id={extraWriteId} className="textarea" rows={2} placeholder="~/Library/Caches/npm"
          value={draft.extraWriteText} disabled={disabled || isDisabledOverride}
          onChange={event => onChange({ ...draft, extraWriteText: event.target.value })} />
      </div>
    </div>
  </div>
}

export function SandboxSettingsSection({
  policy: initialPolicy,
  status: initialStatus,
  workspaces,
  profiles,
  changed,
}: {
  policy: SandboxPolicy
  status: SandboxStatus
  workspaces: Workspace[]
  profiles: AgentProfile[]
  changed: () => void
}) {
  const { t } = useI18n()
  const headingId = useId()
  const hintId = useId()
  const sanitizeEnvId = useId()
  const extraReadId = useId()
  const extraWriteId = useId()
  const [enabled, setEnabled] = useState(initialPolicy.enabled)
  const [backend, setBackend] = useState<SandboxBackendId>(initialPolicy.backend)
  const [filesystemMode, setFilesystemMode] = useState<SandboxFilesystemMode>(initialPolicy.filesystemMode)
  const [networkMode, setNetworkMode] = useState<SandboxNetworkMode>(initialPolicy.networkMode)
  const [gitCredentials, setGitCredentials] = useState<SandboxGitCredentialsMode>(initialPolicy.gitCredentials ?? 'off')
  const [sanitizeEnv, setSanitizeEnv] = useState(initialPolicy.sanitizeEnv)
  const [extraReadText, setExtraReadText] = useState(() => pathsToText(initialPolicy.extraReadPaths))
  const [extraWriteText, setExtraWriteText] = useState(() => pathsToText(initialPolicy.extraWritePaths))
  const [workspaceOverrides, setWorkspaceOverrides] = useState<Record<string, SandboxScopeOverride>>(
    () => ({ ...initialPolicy.workspaceOverrides }),
  )
  const [profileOverrides, setProfileOverrides] = useState<Record<string, SandboxScopeOverride>>(
    () => ({ ...initialPolicy.profileOverrides }),
  )
  const [status, setStatus] = useState<SandboxStatus>(initialStatus)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [savedFlag, setSavedFlag] = useState(false)
  const [error, setError] = useState('')
  const [testResult, setTestResult] = useState<SandboxTestResult>()
  const [addingOverride, setAddingOverride] = useState(false)
  const [newOverrideTarget, setNewOverrideTarget] = useState('')

  useEffect(() => {
    setEnabled(initialPolicy.enabled)
    setBackend(initialPolicy.backend)
    setFilesystemMode(initialPolicy.filesystemMode)
    setNetworkMode(initialPolicy.networkMode)
    setGitCredentials(initialPolicy.gitCredentials ?? 'off')
    setSanitizeEnv(initialPolicy.sanitizeEnv)
    setExtraReadText(pathsToText(initialPolicy.extraReadPaths))
    setExtraWriteText(pathsToText(initialPolicy.extraWritePaths))
    setWorkspaceOverrides({ ...initialPolicy.workspaceOverrides })
    setProfileOverrides({ ...initialPolicy.profileOverrides })
    setStatus(initialStatus)
  }, [initialPolicy, initialStatus])

  const activeWorkspaceIds = Object.keys(workspaceOverrides).filter(id => Boolean(cleanSandboxOverride(workspaceOverrides[id])))
  const profilesById = new Map(profiles.map(profile => [profile.id, profile]))
  const activeProfiles = Object.entries(profileOverrides).flatMap(([id, override]) => {
    const profile = profilesById.get(id)
    return profile && cleanSandboxOverride(override) ? [profile] : []
  })
  const activeOverrideCount = activeWorkspaceIds.length + activeProfiles.length

  const availableWorkspaces = workspaces.filter(ws => !activeWorkspaceIds.includes(ws.id))
  const availableProfiles = profiles.filter(profile => !cleanSandboxOverride(profileOverrides[profile.id]))
  const canAddMoreOverrides = availableWorkspaces.length > 0 || availableProfiles.length > 0

  function buildPayload(): SandboxPolicy {
    return {
      enabled,
      backend,
      filesystemMode,
      networkMode,
      gitCredentials,
      extraReadPaths: textToPaths(extraReadText),
      extraWritePaths: textToPaths(extraWriteText),
      sanitizeEnv,
      workspaceOverrides,
      profileOverrides,
    }
  }

  function addSelectedOverride() {
    if (!newOverrideTarget) return
    const [kind, ...rest] = newOverrideTarget.split(':')
    const id = rest.join(':')
    if (!id) return
    const starter: SandboxScopeOverride = { enabled: !enabled }
    if (kind === 'workspace') {
      setWorkspaceOverrides(current => ({ ...current, [id]: starter }))
    } else if (kind === 'profile') {
      setProfileOverrides(current => ({ ...current, [id]: starter }))
    }
    setNewOverrideTarget('')
    setAddingOverride(false)
    setSavedFlag(false)
  }

  async function save() {
    setSaving(true)
    setError('')
    setSavedFlag(false)
    try {
      const response = await api.setSandboxSettings(buildPayload())
      setEnabled(response.policy.enabled)
      setBackend(response.policy.backend)
      setFilesystemMode(response.policy.filesystemMode)
      setNetworkMode(response.policy.networkMode)
      setGitCredentials(response.policy.gitCredentials)
      setSanitizeEnv(response.policy.sanitizeEnv)
      setExtraReadText(pathsToText(response.policy.extraReadPaths))
      setExtraWriteText(pathsToText(response.policy.extraWritePaths))
      setWorkspaceOverrides({ ...response.policy.workspaceOverrides })
      setProfileOverrides({ ...response.policy.profileOverrides })
      setStatus(response.status)
      setSavedFlag(true)
      changed()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setSaving(false)
    }
  }

  async function runTest() {
    setTesting(true)
    setError('')
    setSavedFlag(false)
    try {
      const result = await api.testSandbox(buildPayload())
      setTestResult(result)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setTesting(false)
    }
  }

  const localizedStatusDetail = localizeSandboxStatusDetail(status, t)
  const testSummaryText = testResult
    ? testResult.ok
      ? t('sandbox.testPassedAll', {
        count: testResult.checks.length,
        backend: testResult.backend === 'macos-seatbelt' ? t('sandbox.backendMacOsFull') : (testResult.backend ?? ''),
      })
      : t('sandbox.testFailed')
    : ''

  return <div className="sandbox-settings">
    <form className="control-form sandbox-settings-group" aria-labelledby={headingId}
      onSubmit={event => { event.preventDefault(); void save() }}>
      <div className="memory-section-head">
        <div>
          <div className="field-label-with-help">
            <h2 id={headingId}>{t('sandbox.heading')}</h2>
            <SandboxOverviewHelp />
          </div>
          <p className="control-muted" id={hintId}>{t('sandbox.description')}</p>
        </div>
        <span className="memory-status-pill" data-status={status.available ? 'ready' : 'error'}>
          {status.available ? t('sandbox.statusReady') : t('sandbox.statusUnavailable')}
        </span>
      </div>

      <div className="sandbox-status-banner">
        <Shield size={15} aria-hidden="true" />
        <span>
          <strong>{status.activeBackend ? t('sandbox.backendMacOs') : t('sandbox.noActiveBackend')}</strong>
          {' · '}
          {localizedStatusDetail}
        </span>
      </div>

      <label className="aux-toggle-label settings-toggle-row">
        <input className="toggle toggle-sm" type="checkbox" role="switch" aria-describedby={hintId}
          checked={enabled} disabled={saving || testing}
          onChange={event => { setEnabled(event.target.checked); setSavedFlag(false) }} />
        <span>{t('sandbox.enableByDefault')}</span>
      </label>

      {enabled && !status.available && (
        <p className="sandbox-warning" role="alert">
          {t('sandbox.unavailableWarning', { platform: status.platform })}
        </p>
      )}

      <div className="turn-limit-fields">
        <div className="control-form-field">
          <span className="control-form-label field-label-with-help">{t('sandbox.backendLabel')}<SandboxBackendHelp /></span>
          <Select ariaLabel={t('sandbox.backendLabel')} value={backend} disabled={saving || testing}
            onChange={value => { setBackend(value as SandboxBackendId); setSavedFlag(false) }}>
            <option value="auto">{t('sandbox.backendAutoOption')}</option>
            <option value="macos-seatbelt">{t('sandbox.backendMacOs')}</option>
          </Select>
        </div>
        <div className="control-form-field">
          <span className="control-form-label field-label-with-help">{t('sandbox.networkLabel')}<SandboxNetworkHelp /></span>
          <Select ariaLabel={t('sandbox.networkLabel')} value={networkMode} disabled={saving || testing}
            onChange={value => { setNetworkMode(value as SandboxNetworkMode); setSavedFlag(false) }}>
            <option value="off">{t('sandbox.networkOffOption')}</option>
            <option value="on">{t('sandbox.networkOnOption')}</option>
          </Select>
        </div>
      </div>

      <div className="turn-limit-fields">
        <div className="control-form-field">
          <span className="control-form-label field-label-with-help">{t('sandbox.filesystemLabel')}<SandboxFilesystemHelp /></span>
          <Select ariaLabel={t('sandbox.filesystemLabel')} value={filesystemMode} disabled={saving || testing}
            onChange={value => { setFilesystemMode(value as SandboxFilesystemMode); setSavedFlag(false) }}>
            <option value="workspace-write">{t('sandbox.fsWorkspaceWriteOption')}</option>
            <option value="workspace-strict">{t('sandbox.fsWorkspaceStrictOption')}</option>
          </Select>
        </div>
        <div className="control-form-field">
          <span className="control-form-label field-label-with-help">{t('sandbox.gitCredLabel')}<SandboxGitCredentialsHelp /></span>
          <Select ariaLabel={t('sandbox.gitCredLabel')} value={gitCredentials} disabled={saving || testing}
            onChange={value => { setGitCredentials(value as SandboxGitCredentialsMode); setSavedFlag(false) }}>
            <option value="off">{t('sandbox.gitCredOff')}</option>
            <option value="ssh-agent">{t('sandbox.gitCredSshAgent')}</option>
            <option value="host">{t('sandbox.gitCredHost')}</option>
          </Select>
        </div>
      </div>

      {status.sshAgent && gitCredentials === 'ssh-agent' && (
        <p className={status.sshAgent.available && status.sshAgent.identities > 0 ? 'control-muted' : 'sandbox-warning'} role="status">
          {!status.sshAgent.available
            ? t('sandbox.sshAgentUnavailable')
            : status.sshAgent.identities > 0
              ? t('sandbox.sshAgentReady', { count: status.sshAgent.identities })
              : t('sandbox.sshAgentEmpty')}
        </p>
      )}

      <div className="field-label-with-help">
        <label className="check-field" htmlFor={sanitizeEnvId}>
          <input id={sanitizeEnvId} className="checkbox checkbox-sm" type="checkbox" checked={sanitizeEnv} disabled={saving || testing}
            onChange={event => { setSanitizeEnv(event.target.checked); setSavedFlag(false) }} />
          <span>{t('sandbox.sanitizeEnvLabel')}</span>
        </label>
        <SandboxSanitizeEnvHelp />
      </div>

      <div className="turn-limit-fields">
        <div className="control-form-field">
          <span className="control-form-label field-label-with-help">
            <label htmlFor={extraReadId}>{t('sandbox.extraReadLabel')}</label>
            <SandboxExtraReadHelp />
          </span>
          <textarea id={extraReadId} className="textarea" rows={2} placeholder="/opt/datasets"
            value={extraReadText} disabled={saving || testing}
            onChange={event => { setExtraReadText(event.target.value); setSavedFlag(false) }} />
        </div>
        <div className="control-form-field">
          <span className="control-form-label field-label-with-help">
            <label htmlFor={extraWriteId}>{t('sandbox.extraWriteLabel')}</label>
            <SandboxExtraWriteHelp />
          </span>
          <textarea id={extraWriteId} className="textarea" rows={2} placeholder="~/Library/Caches/npm"
            value={extraWriteText} disabled={saving || testing}
            onChange={event => { setExtraWriteText(event.target.value); setSavedFlag(false) }} />
        </div>
      </div>

      <div className="sandbox-overrides-block">
        <div className="sandbox-overrides-header">
          <div>
            <div className="field-label-with-help">
              <h3>{t('sandbox.overridesHeading', { count: activeOverrideCount })}</h3>
              <SandboxOverridesHelp />
            </div>
          </div>
          {canAddMoreOverrides && !addingOverride && (
            <button className="btn btn-sm btn-ghost" type="button" disabled={saving || testing}
              onClick={() => setAddingOverride(true)}>
              <Plus size={14} aria-hidden="true" /> {t('sandbox.addOverride')}
            </button>
          )}
        </div>

        {addingOverride && (
          <div className="sandbox-add-override-row">
            <Select size="sm" ariaLabel={t('sandbox.addOverride')}
              value={newOverrideTarget} disabled={saving || testing}
              onChange={setNewOverrideTarget}>
              <option value="">{t('sandbox.addOverrideTargetPlaceholder')}</option>
              {availableWorkspaces.length > 0 && (
                <optgroup label={t('sandbox.addOverrideWorkspacesGroup')}>
                  {availableWorkspaces.map(ws => (
                    <option key={ws.id} value={`workspace:${ws.id}`}>{ws.label}</option>
                  ))}
                </optgroup>
              )}
              {availableProfiles.length > 0 && (
                <optgroup label={t('sandbox.addOverrideProfilesGroup')}>
                  {availableProfiles.map(prof => (
                    <option key={prof.id} value={`profile:${prof.id}`}>{prof.name}</option>
                  ))}
                </optgroup>
              )}
            </Select>
            <button className="btn btn-sm" type="button" disabled={!newOverrideTarget || saving || testing}
              onClick={addSelectedOverride}>{t('sandbox.addOverrideConfirm')}</button>
            <button className="btn btn-sm btn-ghost" type="button"
              onClick={() => { setAddingOverride(false); setNewOverrideTarget('') }}>{t('common.cancel')}</button>
          </div>
        )}

        {activeOverrideCount === 0 ? (
          <p className="control-muted sandbox-overrides-empty">{t('sandbox.overridesEmpty')}</p>
        ) : (
          <div className="sandbox-override-list">
            {activeWorkspaceIds.map(wsId => {
              const override = workspaceOverrides[wsId]
              const label = workspaces.find(item => item.id === wsId)?.label ?? wsId
              return <div className="sandbox-override-row" key={`ws:${wsId}`}>
                <div className="sandbox-override-identity">
                  <span className="sandbox-scope-tag">{t('sandbox.scopeWorkspace')}</span>
                  <span className="sandbox-override-name" title={label}>{label}</span>
                </div>
                <div className="sandbox-override-controls">
                  <Select size="sm" ariaLabel={t('sandbox.modeAriaWorkspace', { name: label })}
                    value={scopeEnabledChoice(override)} disabled={saving || testing}
                    onChange={value => {
                      setWorkspaceOverrides(current => updateOverrideMap(current, wsId, { mode: value as ScopeModeChoice }))
                      setSavedFlag(false)
                    }}>
                    <option value="inherit">{t('sandbox.modeInherit')}</option>
                    <option value="on">{t('sandbox.modeForceOn')}</option>
                    <option value="off">{t('sandbox.modeDisable')}</option>
                  </Select>
                  <Select size="sm" ariaLabel={t('sandbox.networkAriaWorkspace', { name: label })}
                    value={scopeNetworkChoice(override)} disabled={saving || testing}
                    onChange={value => {
                      setWorkspaceOverrides(current => updateOverrideMap(current, wsId, { network: value as ScopeNetworkChoice }))
                      setSavedFlag(false)
                    }}>
                    <option value="inherit">{t('sandbox.netInherit')}</option>
                    <option value="off">{t('sandbox.netShortOff')}</option>
                    <option value="on">{t('sandbox.netShortOn')}</option>
                  </Select>
                  <button className="btn btn-ghost icon-button" type="button"
                    aria-label={t('sandbox.resetOverrideAria', { name: label })} title={t('sandbox.resetOverride')}
                    disabled={saving || testing}
                    onClick={() => {
                      setWorkspaceOverrides(current => {
                        const next = { ...current }
                        delete next[wsId]
                        return next
                      })
                      setSavedFlag(false)
                    }}>
                    <RotateCcw size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            })}

            {activeProfiles.map(({ id: profId, name }) => {
              const override = profileOverrides[profId]
              return <div className="sandbox-override-row" key={`prof:${profId}`}>
                <div className="sandbox-override-identity">
                  <span className="sandbox-scope-tag">{t('sandbox.scopeProfile')}</span>
                  <span className="sandbox-override-name" title={name}>{name}</span>
                </div>
                <div className="sandbox-override-controls">
                  <Select size="sm" ariaLabel={t('sandbox.modeAriaProfile', { name })}
                    value={scopeEnabledChoice(override)} disabled={saving || testing}
                    onChange={value => {
                      setProfileOverrides(current => updateOverrideMap(current, profId, { mode: value as ScopeModeChoice }))
                      setSavedFlag(false)
                    }}>
                    <option value="inherit">{t('sandbox.modeInherit')}</option>
                    <option value="on">{t('sandbox.modeForceOn')}</option>
                    <option value="off">{t('sandbox.modeDisable')}</option>
                  </Select>
                  <Select size="sm" ariaLabel={t('sandbox.networkAriaProfile', { name })}
                    value={scopeNetworkChoice(override)} disabled={saving || testing}
                    onChange={value => {
                      setProfileOverrides(current => updateOverrideMap(current, profId, { network: value as ScopeNetworkChoice }))
                      setSavedFlag(false)
                    }}>
                    <option value="inherit">{t('sandbox.netInherit')}</option>
                    <option value="off">{t('sandbox.netShortOff')}</option>
                    <option value="on">{t('sandbox.netShortOn')}</option>
                  </Select>
                  <button className="btn btn-ghost icon-button" type="button"
                    aria-label={t('sandbox.resetOverrideAria', { name })} title={t('sandbox.resetOverride')}
                    disabled={saving || testing}
                    onClick={() => {
                      setProfileOverrides(current => {
                        const next = { ...current }
                        delete next[profId]
                        return next
                      })
                      setSavedFlag(false)
                    }}>
                    <RotateCcw size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            })}
          </div>
        )}
      </div>

      {testResult && (
        <div className="sandbox-test-results" role="region" aria-label={t('sandbox.testResultsAria')}>
          <p className="sandbox-test-summary" role="status" data-ok={String(testResult.ok)}>{testSummaryText}</p>
          <ul>
            {testResult.checks.map(check => {
              const localized = localizeSandboxCheck(check, t)
              return <li key={check.name} data-passed={String(check.passed)}>
                {check.passed ? <CheckCircle2 size={14} aria-hidden="true" /> : <XCircle size={14} aria-hidden="true" />}
                <span><strong>{localized.name}:</strong> {localized.detail}</span>
              </li>
            })}
          </ul>
        </div>
      )}

      {error && <p role="alert">{error}</p>}
      <div className="control-actions">
        <span role="status">{savedFlag ? t('sandbox.savedNote') : ''}</span>
        <button className="btn" type="button" disabled={saving || testing} onClick={() => void runTest()}>
          {testing ? t('sandbox.testingButton') : t('sandbox.testButton')}
        </button>
        <button className="btn btn-primary" type="submit" disabled={saving || testing}>
          {saving ? t('sandbox.savingButton') : t('sandbox.saveButton')}
        </button>
      </div>
    </form>
  </div>
}
