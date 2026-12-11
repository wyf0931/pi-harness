import { useCallback, useState } from 'react'
import { ChevronDown, Puzzle, RefreshCw, Search } from 'lucide-react'
import type { PiExtensionCompatibility } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText, useLoad } from './control-ui.tsx'

const compatibilityLabels: Record<PiExtensionCompatibility, string> = {
  compatible: 'Compatible',
  partial: 'Partial (TUI skipped)',
  'tui-only': 'TUI-only',
  error: 'Load error',
}

export function ExtensionsPage({ workspace }: { workspace: string }) {
  const load = useCallback(() => controls.extensions(workspace), [workspace])
  const { data, setData, error, setError } = useLoad(load)
  const [query, setQuery] = useState('')
  const [reloading, setReloading] = useState(false)

  const items = data?.filter(item =>
    `${item.name} ${item.description} ${item.source} ${item.tools.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()))

  async function reload() {
    setReloading(true)
    setError('')
    try {
      setData(await controls.reloadExtensions(workspace))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setReloading(false)
    }
  }

  return <div className="control-list">
    <div className="control-heading">
      <h2>Available extensions</h2>
      <div className="control-actions">
        <label className="control-search">
          <Search size={15} />
          <input aria-label="Search extensions" placeholder="Search extensions" value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
        <button className="btn btn-ghost btn-sm" type="button" disabled={reloading}
          onClick={() => void reload()}>
          <RefreshCw size={14} aria-hidden="true" /> {reloading ? 'Reloading…' : 'Reload'}
        </button>
      </div>
    </div>
    <p className="control-muted">
      Discovered from Pi home, installed Pi packages, and workspace .pi/extensions. Choose which extensions an agent uses in Profiles.
    </p>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p className="control-muted" role="status">Loading extensions…</p>}
    {items?.length === 0 && <p className="control-empty">No matching extensions</p>}
    {items && items.length > 0 && <div className="control-grid">
      {items.map(extension => <article className="control-card profile-card" key={extension.id} data-compatibility={extension.compatibility}>
        <div className="control-row">
          <Puzzle size={16} aria-hidden="true" />
          <h3 className="grow">{extension.name}</h3>
        </div>
        <p className="control-muted">
          {extension.source}
          {extension.version ? ` · v${extension.version}` : ''}
          {' · '}{compatibilityLabels[extension.compatibility]}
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
  </div>
}
