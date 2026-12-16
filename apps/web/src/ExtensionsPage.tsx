import { useCallback, useState } from 'react'
import { ChevronDown, Eye, EyeOff, Puzzle, RefreshCw, Search } from 'lucide-react'
import type { PiExtensionCompatibility } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText, useLoad } from './control-ui.tsx'
import { RegistryDiscover } from './RegistryDiscover.tsx'

const compatibilityLabels: Record<PiExtensionCompatibility, string> = {
  compatible: 'Compatible',
  partial: 'Partial (TUI skipped)',
  'tui-only': 'TUI-only',
  error: 'Load error',
}

export function ExtensionsPage({ workspace }: { workspace: string }) {
  const load = useCallback(() => controls.extensions(workspace, true), [workspace])
  const { data, setData, error, setError } = useLoad(load)
  const [view, setView] = useState<'installed' | 'discover'>('installed')
  const [query, setQuery] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [pendingId, setPendingId] = useState('')

  const hiddenCount = data?.filter(item => item.hidden).length ?? 0
  const items = data
    ?.filter(item => showHidden || !item.hidden)
    .filter(item =>
      `${item.name} ${item.description} ${item.source} ${item.tools.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()))

  async function reload() {
    setReloading(true)
    setError('')
    try {
      setData(await controls.reloadExtensions(workspace, true))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setReloading(false)
    }
  }

  async function toggleHidden(id: string, hidden: boolean) {
    setPendingId(id)
    setError('')
    try {
      await controls.setExtensionHidden(id, hidden)
      setData(current => current?.map(item => item.id === id ? { ...item, hidden } : item))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setPendingId('')
    }
  }

  return <div className="control-list">
    <div className="control-heading">
      <div className="skills-heading-group">
        <h2>{view === 'discover' ? 'Discover extensions' : 'Available extensions'}</h2>
        <div className="app-tabs" role="tablist" aria-label="Extensions views">
          <button type="button" role="tab" aria-selected={view === 'installed'} onClick={() => setView('installed')}>Installed</button>
          <button type="button" role="tab" aria-selected={view === 'discover'} onClick={() => setView('discover')}>Discover</button>
        </div>
      </div>
      {view === 'installed' && <div className="control-actions">
        <label className="control-search">
          <Search size={15} />
          <input aria-label="Search extensions" placeholder="Search extensions" value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
        <button className="btn btn-ghost btn-sm" type="button" disabled={reloading}
          onClick={() => void reload()}>
          <RefreshCw size={14} aria-hidden="true" /> {reloading ? 'Reloading…' : 'Reload'}
        </button>
        <label className="aux-toggle-label visibility-toggle">
          <input className="toggle toggle-sm" type="checkbox" role="switch"
            aria-label="Show hidden extensions"
            checked={showHidden} onChange={event => setShowHidden(event.target.checked)} />
          <span>Show hidden{hiddenCount > 0 ? ` (${hiddenCount})` : ''}</span>
        </label>
      </div>}
    </div>
    {view === 'discover' ? <RegistryDiscover
      kind="extension"
      workspace={workspace}
      query={query}
      onQueryChange={setQuery}
      onChanged={async () => { setData(await controls.reloadExtensions(workspace, true)) }}
    /> : <>
      <p className="control-muted">
        Discovered from Pi home, installed Pi packages, and workspace .pi/extensions. Choose which extensions an agent uses in Profiles.
      </p>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p className="control-muted" role="status">Loading extensions…</p>}
      {items?.length === 0 && <p className="control-empty">No matching extensions</p>}
      {items && items.length > 0 && <div className="control-grid">
        {items.map(extension => <article className="control-card profile-card" key={extension.id}
          data-compatibility={extension.compatibility} data-hidden={extension.hidden ? 'true' : undefined}>
          <div className="control-row">
            <Puzzle size={16} aria-hidden="true" />
            <h3 className="grow">{extension.name}</h3>
            <button className="btn btn-ghost icon-button card-visibility-action" type="button"
              disabled={pendingId === extension.id}
              aria-label={extension.hidden ? `Show ${extension.name}` : `Hide ${extension.name}`}
              title={extension.hidden ? `Show ${extension.name}` : `Hide ${extension.name}`}
              onClick={() => void toggleHidden(extension.id, !extension.hidden)}>
              {extension.hidden ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
            </button>
          </div>
          <p className="control-muted">
            {extension.source}
            {extension.version ? ` · v${extension.version}` : ''}
            {' · '}{compatibilityLabels[extension.compatibility]}
            {extension.hidden ? ' · Hidden' : ''}
          </p>
          {extension.description && <p className="control-muted">{extension.description}</p>}
          {!extension.error && <p className="control-muted">
            {extension.tools.length} {extension.tools.length === 1 ? 'tool' : 'tools'}
            {' · '}{extension.events.length} {extension.events.length === 1 ? 'hook' : 'hooks'}
            {extension.commands.length > 0 ? ` · ${extension.commands.length} commands` : ''}
          </p>}
          {extension.error && <p role="alert">{extension.error}</p>}
          <details className="profile-details">
            <summary>Details <ChevronDown size={14} aria-hidden="true" /></summary>
            <p className="control-muted">Entry · {extension.entryPath}</p>
            {extension.tools.length > 0 && <p className="control-muted">Tools · {extension.tools.join(', ')}</p>}
            {extension.commands.length > 0 && <p className="control-muted">Commands · {extension.commands.join(', ')}</p>}
            {extension.skippedApis.length > 0 && <p className="control-muted">Skipped TUI/host APIs · {extension.skippedApis.join(', ')}</p>}
          </details>
        </article>)}
      </div>}
    </>}
  </div>
}
