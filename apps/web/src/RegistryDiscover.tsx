import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { AlertTriangle, ArrowUpCircle, BookOpen, Check, Download, Globe, Plug, Plus, Puzzle, RefreshCw, Search, ShieldAlert, Terminal, Trash2, UserRound } from 'lucide-react'
import type {
  RegistryCatalogEntry,
  RegistryCatalogResponse,
  RegistryInstallScope,
  RegistryResourceKind,
  RegistrySource,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DeleteDialog, DialogActions, errorText, fieldValue, Overlay } from './control-ui.tsx'

const KIND_LABELS: Record<RegistryResourceKind, { singular: string; plural: string }> = {
  skill: { singular: 'skill', plural: 'skills' },
  command: { singular: 'command', plural: 'commands' },
  mcp: { singular: 'MCP server', plural: 'MCP servers' },
  extension: { singular: 'extension', plural: 'extensions' },
  agent: { singular: 'agent', plural: 'agents' },
}

function KindIcon({ kind }: { kind: RegistryResourceKind }) {
  if (kind === 'skill') return <BookOpen size={16} aria-hidden="true" />
  if (kind === 'command') return <Terminal size={16} aria-hidden="true" />
  if (kind === 'mcp') return <Plug size={16} aria-hidden="true" />
  if (kind === 'extension') return <Puzzle size={16} aria-hidden="true" />
  return <UserRound size={16} aria-hidden="true" />
}

export function RegistryDiscover({
  kind,
  workspace,
  query,
  onQueryChange,
  revision = 0,
  onChanged,
  hideSearch = false,
}: {
  kind: RegistryResourceKind
  workspace?: string
  query?: string
  onQueryChange?: (value: string) => void
  revision?: number
  onChanged: () => void | Promise<void>
  hideSearch?: boolean
}) {
  const [localQuery, setLocalQuery] = useState('')
  const effectiveQuery = query ?? localQuery
  const setEffectiveQuery = onQueryChange ?? setLocalQuery

  const [catalog, setCatalog] = useState<RegistryCatalogResponse>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirming, setConfirming] = useState<{ entry: RegistryCatalogEntry; mode: 'install' | 'upgrade' }>()
  const [uninstalling, setUninstalling] = useState<RegistryCatalogEntry>()
  const [managingSources, setManagingSources] = useState(false)
  const [busyId, setBusyId] = useState('')

  const labels = KIND_LABELS[kind]

  const load = useCallback(async (search = effectiveQuery) => {
    setLoading(true)
    setError('')
    try {
      setCatalog(await controls.registryCatalog(kind, search, workspace))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }, [kind, effectiveQuery, workspace])

  useEffect(() => {
    void load()
  }, [load, revision])

  async function executeConfirm(entry: RegistryCatalogEntry, mode: 'install' | 'upgrade', force: boolean) {
    setBusyId(entry.id)
    setError('')
    setNotice('')
    try {
      const payload = {
        name: entry.name,
        description: entry.description,
        sourceId: entry.sourceId,
        sourceKind: entry.sourceKind,
        installRef: entry.installRef,
        version: entry.version,
        payload: entry.payload,
        workspace,
      }
      const result = mode === 'upgrade'
        ? await controls.registryUpgrade(kind, { ...payload, force })
        : await controls.registryInstall(kind, { ...payload, overwrite: force })
      setConfirming(undefined)
      if (result.warnings?.length) {
        setNotice(`${mode === 'upgrade' ? 'Upgraded' : 'Installed'} ${entry.name} (${result.version}). Notes: ${result.warnings.join(' ')}`)
      } else {
        setNotice(`${mode === 'upgrade' ? 'Upgraded' : 'Installed'} ${entry.name} (${result.version}).`)
      }
      await onChanged()
      await load()
    } catch (cause) {
      setError(errorText(cause))
      throw cause
    } finally {
      setBusyId('')
    }
  }

  async function executeUninstall(entry: RegistryCatalogEntry) {
    setBusyId(entry.id)
    setError('')
    setNotice('')
    try {
      await controls.registryUninstall(kind, {
        name: entry.name,
        scope: entry.installedScope,
        workspace,
      })
      setUninstalling(undefined)
      setNotice(`Uninstalled ${entry.name}.`)
      await onChanged()
      await load()
    } catch (cause) {
      setError(errorText(cause))
      throw cause
    } finally {
      setBusyId('')
    }
  }

  return <div className="registry-discover">
    <div className="registry-discover-bar">
      <p className="control-muted registry-discover-dest">
        {catalog ? <>Install target: <code>{catalog.installDestination}</code></> : `Loading ${labels.plural} registries…`}
      </p>
      <div className="control-actions">
        {!hideSearch && <label className="control-search">
          <Search size={15} />
          <input aria-label={`Search ${labels.plural}`} placeholder={`Search ${labels.plural}`} value={effectiveQuery}
            onChange={event => setEffectiveQuery(event.target.value)} />
        </label>}
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => setManagingSources(true)}>
          <Globe size={14} aria-hidden="true" /> Registries
        </button>
        <button className="btn btn-ghost btn-sm" type="button" disabled={loading} onClick={() => void load()}>
          <RefreshCw size={14} aria-hidden="true" /> {loading ? 'Reloading…' : 'Reload'}
        </button>
      </div>
    </div>

    {error && <p role="alert" className="control-message">{error}</p>}
    {notice && <p role="status" className="control-muted">{notice}</p>}
    {catalog?.warnings.map(warning => (
      <p key={warning} role="status" className="registry-warning-banner">
        <AlertTriangle size={14} aria-hidden="true" />
        <span>Registry warning: {warning}</span>
      </p>
    ))}

    {loading && !catalog && <p className="control-muted" role="status">Loading {labels.plural} registries…</p>}
    {catalog && catalog.entries.length === 0 && (
      <p className="control-empty">No matching {labels.plural} in enabled registries</p>
    )}

    {catalog && catalog.entries.length > 0 && <div className="control-grid">
      {catalog.entries.map(entry => <article key={entry.id} className="control-card skill-discover-card">
        <div className="control-card-head">
          <KindIcon kind={kind} />
          <strong>{kind === 'command' ? `/${entry.name}` : entry.name}</strong>
          <span className="skill-discover-badge" data-kind={entry.sourceKind}>{entry.source}</span>
        </div>
        {entry.description && <p className="control-card-desc">{entry.description}</p>}
        <div className="registry-meta-row">
          <span className="control-muted">v{entry.version}</span>
          {entry.maintainer && <span className="control-muted">· by {entry.maintainer}</span>}
          {entry.locallyModified && <span className="plugin-meta-tag">Modified locally</span>}
          {entry.installedNewer && <span className="plugin-meta-tag">Installed v{entry.installedVersion} (newer)</span>}
        </div>
        {entry.missingDependencies && entry.missingDependencies.length > 0 && !entry.installed && (
          <p className="control-muted registry-deps-hint">
            Recommended: {entry.missingDependencies.join(', ')}
          </p>
        )}
        <div className="skill-discover-footer">
          <span className="control-muted registry-install-ref" title={entry.installRef}>{entry.installRef}</span>
          {entry.installed ? <div className="skill-discover-actions">
            {entry.upgradeAvailable ? (
              <button className="btn btn-primary btn-xs" type="button"
                disabled={busyId === entry.id}
                onClick={() => setConfirming({ entry, mode: 'upgrade' })}>
                <ArrowUpCircle size={13} aria-hidden="true" />Upgrade to v{entry.version}
              </button>
            ) : (
              <span className="skill-installed-tag">
                <Check size={13} aria-hidden="true" />
                {entry.installedVersion ? `v${entry.installedVersion}` : 'Installed'}
              </span>
            )}
            <button className="btn btn-ghost btn-xs destructive-trigger" type="button"
              disabled={busyId === entry.id}
              onClick={() => setUninstalling(entry)}>
              {busyId === entry.id ? 'Removing…' : 'Uninstall'}
            </button>
          </div> : <button className="btn btn-primary btn-xs" type="button"
            disabled={busyId === entry.id}
            onClick={() => setConfirming({ entry, mode: 'install' })}>
            <Download size={13} aria-hidden="true" />Install
          </button>}
        </div>
      </article>)}
    </div>}

    {confirming && <RegistryConfirmDialog
      kind={kind}
      entry={confirming.entry}
      mode={confirming.mode}
      busy={busyId === confirming.entry.id}
      close={() => setConfirming(undefined)}
      confirm={force => executeConfirm(confirming.entry, confirming.mode, force)}
    />}

    {uninstalling && <DeleteDialog
      title={`Uninstall ${kind === 'command' ? '/' + uninstalling.name : uninstalling.name}?`}
      description={kind === 'agent'
        ? <>Remove <strong>{uninstalling.name}</strong> from Profiles? Existing chats created with this agent remain readable.</>
        : <>Remove <strong>{uninstalling.name}</strong> from your installed {labels.plural}?</>}
      action="Remove"
      close={() => setUninstalling(undefined)}
      remove={() => executeUninstall(uninstalling)}
    />}

    {managingSources && catalog && <RegistrySourcesDialog
      kind={kind}
      sources={catalog.sources}
      installScope={catalog.installScope}
      saved={async () => {
        setManagingSources(false)
        await load()
      }}
    />}
  </div>
}

function RegistryConfirmDialog({
  kind,
  entry,
  mode,
  busy,
  close,
  confirm,
}: {
  kind: RegistryResourceKind
  entry: RegistryCatalogEntry
  mode: 'install' | 'upgrade'
  busy: boolean
  close: () => void
  confirm: (force: boolean) => Promise<void>
}) {
  const [forceOverwrite, setForceOverwrite] = useState(false)
  const [error, setError] = useState('')
  const needsForce = mode === 'upgrade' && Boolean(entry.locallyModified || entry.installedNewer)
  const title = mode === 'upgrade'
    ? `Upgrade ${kind === 'command' ? '/' + entry.name : entry.name}`
    : `Review & install ${kind === 'command' ? '/' + entry.name : entry.name}`

  async function submit() {
    setError('')
    try {
      await confirm(forceOverwrite)
    } catch (cause) {
      setError(errorText(cause))
    }
  }

  return <Overlay title={title} close={close} busy={busy} className="registry-confirm-dialog">
    <div className="registry-confirm-body">
      <div className="registry-security-notice" role="note">
        <ShieldAlert size={16} aria-hidden="true" />
        <span>{entry.securityNotice}</span>
      </div>

      <dl className="registry-confirm-meta">
        <div><dt>Source</dt><dd>{entry.source} ({entry.sourceKind})</dd></div>
        {entry.maintainer && <div><dt>Maintainer</dt><dd>{entry.maintainer}</dd></div>}
        <div>
          <dt>Version</dt>
          <dd>{mode === 'upgrade' && entry.installedVersion ? `v${entry.installedVersion} → v${entry.version}` : `v${entry.version}`}</dd>
        </div>
        <div><dt>Reference</dt><dd><code>{entry.installRef}</code></dd></div>
        <div><dt>Destination</dt><dd><code>{entry.destination}</code></dd></div>
      </dl>

      {entry.missingDependencies && entry.missingDependencies.length > 0 && (
        <div className="registry-warning-banner" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>Missing recommended dependencies (not installed yet): {entry.missingDependencies.join(', ')}. You can still install this agent and add them later.</span>
        </div>
      )}

      {needsForce && (
        <label className="registry-force-check">
          <input type="checkbox" className="checkbox checkbox-sm" checked={forceOverwrite}
            onChange={event => setForceOverwrite(event.target.checked)} />
          <span>
            {entry.locallyModified
              ? 'This resource has local edits. Overwrite my local changes with the registry version.'
              : `Installed version (v${entry.installedVersion}) is newer than v${entry.version}. Force downgrade.`}
          </span>
        </label>
      )}

      <div className="registry-preview-wrap">
        <p className="control-muted">Content to be written:</p>
        <pre className="skill-preview">{entry.preview}</pre>
      </div>

      {error && <p role="alert" className="control-message">{error}</p>}

      <div className="control-actions dialog-actions">
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="btn btn-primary" type="button" disabled={busy || (needsForce && !forceOverwrite)}
          onClick={() => void submit()}>
          {busy ? (mode === 'upgrade' ? 'Upgrading…' : 'Installing…') : (mode === 'upgrade' ? 'Confirm upgrade' : 'Confirm install')}
        </button>
      </div>
    </div>
  </Overlay>
}

function RegistrySourcesDialog({
  kind,
  sources,
  installScope,
  saved,
}: {
  kind: RegistryResourceKind
  sources: RegistrySource[]
  installScope: RegistryInstallScope
  saved: () => Promise<void>
}) {
  const [items, setItems] = useState<RegistrySource[]>(sources)
  const [scope, setScope] = useState<RegistryInstallScope>(installScope)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const supportsWorkspaceScope = kind === 'skill' || kind === 'extension'

  async function persist(nextSources: RegistrySource[], nextScope: RegistryInstallScope = scope) {
    setBusy(true)
    setError('')
    try {
      await controls.saveRegistrySources(kind, nextSources, supportsWorkspaceScope ? nextScope : undefined)
      setItems(nextSources)
      setScope(nextScope)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  function addCustom(event: FormEvent<HTMLFormElement>) {
    const form = capture(event)
    const name = fieldValue(form, 'name')
    const url = fieldValue(form, 'url')
    if (!name || !url) return
    const id = 'custom-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now().toString(36)
    const next: RegistrySource[] = [...items, { id, name, kind: 'custom', url, enabled: true }]
    setAdding(false)
    void persist(next)
  }

  return <Overlay title={`Manage ${KIND_LABELS[kind].plural} registries`} close={async () => { await saved() }} busy={busy}>
    <div className="control-form">
      {supportsWorkspaceScope && (
        <label>
          Install scope
          <select className="select" value={scope} disabled={busy}
            onChange={event => void persist(items, event.target.value === 'workspace' ? 'workspace' : 'user')}>
            <option value="user">User-level (shared across workspaces)</option>
            <option value="workspace">Workspace-level (active workspace only)</option>
          </select>
        </label>
      )}

      <div className="registry-sources-list">
        {items.map(source => <div key={source.id} className="registry-source-row">
          <div className="registry-source-info">
            <strong>{source.name}</strong>
            <span className="control-muted">{source.url ?? 'Built-in offline index'}</span>
          </div>
          <div className="control-actions">
            <input type="checkbox" className="toggle toggle-sm" role="switch"
              aria-label={`Enable ${source.name}`}
              checked={source.enabled} disabled={busy}
              onChange={event => void persist(items.map(item => item.id === source.id ? { ...item, enabled: event.target.checked } : item))} />
            {source.kind === 'custom' && (
              <button className="btn btn-ghost icon-button destructive-trigger" type="button"
                aria-label={`Remove ${source.name}`} disabled={busy}
                onClick={() => void persist(items.filter(item => item.id !== source.id))}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>)}
      </div>

      {adding ? <form className="control-form" onSubmit={addCustom}>
        <label>Registry name<input className="input" name="name" required maxLength={120} placeholder="Team Registry" /></label>
        <label>Index JSON URL<input className="input" name="url" type="url" required maxLength={2048} placeholder="https://example.com/registry.json" /></label>
        <DialogActions action="Add" close={() => setAdding(false)} busy={busy} />
      </form> : (
        <div className="control-actions dialog-actions">
          <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden="true" /> Add custom registry
          </button>
          <button className="btn btn-primary btn-sm" type="button" disabled={busy} onClick={() => void saved()}>
            Done
          </button>
        </div>
      )}

      {error && <p role="alert" className="control-message">{error}</p>}
    </div>
  </Overlay>
}
