import { useId, useState } from 'react'
import { CheckCircle2, Shield, XCircle } from 'lucide-react'
import type {
  AgentProfile,
  SandboxBackendId,
  SandboxFilesystemMode,
  SandboxNetworkMode,
  SandboxPolicy,
  SandboxScopeOverride,
  SandboxStatus,
  SandboxTestResult,
  Workspace,
} from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText } from './control-ui.tsx'

type ScopeModeChoice = 'inherit' | 'on' | 'off'
type ScopeNetworkChoice = 'inherit' | 'off' | 'on'

function pathsToText(paths: readonly string[] | undefined): string {
  return (paths ?? []).join('\n')
}

function textToPaths(raw: string): string[] {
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

function scopeEnabledChoice(override?: SandboxScopeOverride): ScopeModeChoice {
  if (override?.enabled === true) return 'on'
  if (override?.enabled === false) return 'off'
  return 'inherit'
}

function scopeNetworkChoice(override?: SandboxScopeOverride): ScopeNetworkChoice {
  return override?.networkMode ?? 'inherit'
}

function updateOverrideMap(
  current: Record<string, SandboxScopeOverride>,
  id: string,
  patch: Partial<{ mode: ScopeModeChoice; network: ScopeNetworkChoice }>,
): Record<string, SandboxScopeOverride> {
  const existing = current[id] ?? {}
  const mode = patch.mode ?? scopeEnabledChoice(existing)
  const network = patch.network ?? scopeNetworkChoice(existing)
  const nextOverride: SandboxScopeOverride = {
    ...(existing.filesystemMode ? { filesystemMode: existing.filesystemMode } : {}),
    ...(existing.extraReadPaths?.length ? { extraReadPaths: existing.extraReadPaths } : {}),
    ...(existing.extraWritePaths?.length ? { extraWritePaths: existing.extraWritePaths } : {}),
    ...(mode === 'on' ? { enabled: true } : mode === 'off' ? { enabled: false } : {}),
    ...(network !== 'inherit' ? { networkMode: network } : {}),
  }
  const next = { ...current }
  if (Object.keys(nextOverride).length === 0) delete next[id]
  else next[id] = nextOverride
  return next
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
  const headingId = useId()
  const hintId = useId()
  const [enabled, setEnabled] = useState(initialPolicy.enabled)
  const [backend, setBackend] = useState<SandboxBackendId>(initialPolicy.backend)
  const [filesystemMode, setFilesystemMode] = useState<SandboxFilesystemMode>(initialPolicy.filesystemMode)
  const [networkMode, setNetworkMode] = useState<SandboxNetworkMode>(initialPolicy.networkMode)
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
  const [statusNote, setStatusNote] = useState('')
  const [error, setError] = useState('')
  const [testResult, setTestResult] = useState<SandboxTestResult>()

  function buildPayload(): SandboxPolicy {
    return {
      enabled,
      backend,
      filesystemMode,
      networkMode,
      extraReadPaths: textToPaths(extraReadText),
      extraWritePaths: textToPaths(extraWriteText),
      sanitizeEnv,
      workspaceOverrides,
      profileOverrides,
    }
  }

  async function save() {
    setSaving(true)
    setError('')
    setStatusNote('')
    try {
      const response = await api.setSandboxSettings(buildPayload())
      setEnabled(response.policy.enabled)
      setBackend(response.policy.backend)
      setFilesystemMode(response.policy.filesystemMode)
      setNetworkMode(response.policy.networkMode)
      setSanitizeEnv(response.policy.sanitizeEnv)
      setExtraReadText(pathsToText(response.policy.extraReadPaths))
      setExtraWriteText(pathsToText(response.policy.extraWritePaths))
      setWorkspaceOverrides({ ...response.policy.workspaceOverrides })
      setProfileOverrides({ ...response.policy.profileOverrides })
      setStatus(response.status)
      setStatusNote('Saved')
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
    setStatusNote('')
    try {
      const result = await api.testSandbox(buildPayload())
      setTestResult(result)
      setStatusNote(result.ok ? 'Sandbox verified' : result.detail)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setTesting(false)
    }
  }

  return <div className="sandbox-settings">
    <form className="control-form sandbox-settings-group" aria-labelledby={headingId}
      onSubmit={event => { event.preventDefault(); void save() }}>
      <div className="memory-section-head">
        <div>
          <h2 id={headingId}>OS sandbox</h2>
          <p className="control-muted" id={hintId}>
            Isolate built-in shell and file tools (<code>bash</code>, <code>read</code>, <code>write</code>, <code>edit</code>, <code>ls</code>, <code>find</code>, <code>grep</code>) at the OS level alongside Guardrails. When enabled, unavailable backends fail closed without falling back to host execution.
          </p>
        </div>
        <span className="memory-status-pill" data-status={status.available ? 'ready' : 'error'}>
          {status.available ? 'Ready' : 'Unavailable'}
        </span>
      </div>

      <div className="sandbox-status-banner">
        <Shield size={15} aria-hidden="true" />
        <span>
          <strong>{status.activeBackend ? 'macOS Seatbelt' : 'No active backend'}</strong>
          {' · '}
          {status.detail}
        </span>
      </div>

      <label className="aux-toggle-label settings-toggle-row">
        <input className="toggle toggle-sm" type="checkbox" role="switch" aria-describedby={hintId}
          checked={enabled} disabled={saving || testing}
          onChange={event => { setEnabled(event.target.checked); setStatusNote('') }} />
        <span>Enable OS sandbox by default</span>
      </label>

      {enabled && !status.available && (
        <p className="sandbox-warning" role="alert">
          The selected sandbox backend is currently unavailable on {status.platform}. Tool calls will fail closed until a supported backend is available or the sandbox is disabled.
        </p>
      )}

      <div className="turn-limit-fields">
        <label>Sandbox backend
          <select className="select" value={backend} disabled={saving || testing}
            onChange={event => { setBackend(event.target.value as SandboxBackendId); setStatusNote('') }}>
            <option value="auto">Auto (macOS Seatbelt on macOS)</option>
            <option value="macos-seatbelt">macOS Seatbelt (sandbox-exec)</option>
          </select>
        </label>
        <label>Network access
          <select className="select" value={networkMode} disabled={saving || testing}
            onChange={event => { setNetworkMode(event.target.value as SandboxNetworkMode); setStatusNote('') }}>
            <option value="off">Off (recommended — block outbound &amp; inbound network)</option>
            <option value="on">On (allow network access)</option>
          </select>
        </label>
      </div>

      <label>Filesystem boundary
        <select className="select" value={filesystemMode} disabled={saving || testing}
          onChange={event => { setFilesystemMode(event.target.value as SandboxFilesystemMode); setStatusNote('') }}>
          <option value="workspace-write">Workspace write (recommended — write only in active workspace; protect credentials, Host data &amp; sibling workspaces)</option>
          <option value="workspace-strict">Workspace strict (also deny reading $HOME and host /tmp outside active workspace)</option>
        </select>
      </label>

      <label className="check-field">
        <input className="checkbox checkbox-sm" type="checkbox" checked={sanitizeEnv} disabled={saving || testing}
          onChange={event => { setSanitizeEnv(event.target.checked); setStatusNote('') }} />
        <span>Strip API keys and secret environment variables from sandboxed shell commands</span>
      </label>

      <div className="turn-limit-fields">
        <label>Extra readable paths (one absolute or ~/ path per line)
          <textarea className="textarea" rows={2} placeholder="/opt/datasets"
            value={extraReadText} disabled={saving || testing}
            onChange={event => { setExtraReadText(event.target.value); setStatusNote('') }} />
        </label>
        <label>Extra writable paths (one absolute or ~/ path per line)
          <textarea className="textarea" rows={2} placeholder="~/Library/Caches/npm"
            value={extraWriteText} disabled={saving || testing}
            onChange={event => { setExtraWriteText(event.target.value); setStatusNote('') }} />
        </label>
      </div>

      {workspaces.length > 0 && (
        <div className="sandbox-overrides-block">
          <h3>Workspace overrides</h3>
          <p className="control-muted">Override sandbox activation or network policy for individual workspaces.</p>
          <div className="sandbox-override-list">
            {workspaces.map(workspace => {
              const override = workspaceOverrides[workspace.id]
              return <div className="sandbox-override-row" key={workspace.id}>
                <span className="sandbox-override-name">{workspace.label}</span>
                <div className="sandbox-override-controls">
                  <select className="select select-sm" aria-label={`Sandbox mode for workspace ${workspace.label}`}
                    value={scopeEnabledChoice(override)} disabled={saving || testing}
                    onChange={event => {
                      setWorkspaceOverrides(current => updateOverrideMap(current, workspace.id, { mode: event.target.value as ScopeModeChoice }))
                      setStatusNote('')
                    }}>
                    <option value="inherit">Inherit default</option>
                    <option value="on">Force on</option>
                    <option value="off">Disable</option>
                  </select>
                  <select className="select select-sm" aria-label={`Network access for workspace ${workspace.label}`}
                    value={scopeNetworkChoice(override)} disabled={saving || testing}
                    onChange={event => {
                      setWorkspaceOverrides(current => updateOverrideMap(current, workspace.id, { network: event.target.value as ScopeNetworkChoice }))
                      setStatusNote('')
                    }}>
                    <option value="inherit">Network: Inherit</option>
                    <option value="off">Network: Off</option>
                    <option value="on">Network: On</option>
                  </select>
                </div>
              </div>
            })}
          </div>
        </div>
      )}

      {profiles.length > 0 && (
        <div className="sandbox-overrides-block">
          <h3>Profile overrides</h3>
          <p className="control-muted">Profile rules apply on top of global and workspace settings for chats, Teams, and delegated subagents.</p>
          <div className="sandbox-override-list">
            {profiles.map(profile => {
              const override = profileOverrides[profile.id]
              return <div className="sandbox-override-row" key={profile.id}>
                <span className="sandbox-override-name">{profile.name}</span>
                <div className="sandbox-override-controls">
                  <select className="select select-sm" aria-label={`Sandbox mode for profile ${profile.name}`}
                    value={scopeEnabledChoice(override)} disabled={saving || testing}
                    onChange={event => {
                      setProfileOverrides(current => updateOverrideMap(current, profile.id, { mode: event.target.value as ScopeModeChoice }))
                      setStatusNote('')
                    }}>
                    <option value="inherit">Inherit default</option>
                    <option value="on">Force on</option>
                    <option value="off">Disable</option>
                  </select>
                  <select className="select select-sm" aria-label={`Network access for profile ${profile.name}`}
                    value={scopeNetworkChoice(override)} disabled={saving || testing}
                    onChange={event => {
                      setProfileOverrides(current => updateOverrideMap(current, profile.id, { network: event.target.value as ScopeNetworkChoice }))
                      setStatusNote('')
                    }}>
                    <option value="inherit">Network: Inherit</option>
                    <option value="off">Network: Off</option>
                    <option value="on">Network: On</option>
                  </select>
                </div>
              </div>
            })}
          </div>
        </div>
      )}

      {testResult && (
        <div className="sandbox-test-results" role="region" aria-label="Sandbox verification results">
          <p className="sandbox-test-summary" data-ok={String(testResult.ok)}>{testResult.detail}</p>
          <ul>
            {testResult.checks.map(check => (
              <li key={check.name} data-passed={String(check.passed)}>
                {check.passed ? <CheckCircle2 size={14} aria-hidden="true" /> : <XCircle size={14} aria-hidden="true" />}
                <span><strong>{check.name}:</strong> {check.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="control-muted sandbox-boundary-note">
        Scope: isolates built-in tools and child processes launched via <code>bash</code>. LLM API requests, Host storage, MCP servers, and Pi Extensions continue running on the Host process.
      </p>

      {error && <p role="alert">{error}</p>}
      <div className="control-actions">
        <span role="status">{statusNote}</span>
        <button className="btn" type="button" disabled={saving || testing} onClick={() => void runTest()}>
          {testing ? 'Testing…' : 'Test sandbox'}
        </button>
        <button className="btn btn-primary" type="submit" disabled={saving || testing}>
          {saving ? 'Saving…' : 'Save sandbox'}
        </button>
      </div>
    </form>
  </div>
}
