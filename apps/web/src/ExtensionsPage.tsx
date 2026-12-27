import { useCallback, useState } from 'react'
import { ChevronDown, Compass, Eye, EyeOff, Puzzle, RefreshCw, Search } from 'lucide-react'
import type { PiExtensionCompatibility } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText, useLoad } from './control-ui.tsx'
import { EmptyState } from './EmptyState.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { RegistryDiscover, RegistryDiscoverToolbar, useRegistryDiscover } from './RegistryDiscover.tsx'
import { SkeletonList } from './Skeleton.tsx'

const compatibilityKeys: Record<PiExtensionCompatibility, MessageKey> = {
  compatible: 'extensions.compatible',
  partial: 'extensions.partial',
  'tui-only': 'extensions.tuiOnly',
  unsupported: 'extensions.unsupported',
  error: 'extensions.error',
}

export function ExtensionsPage({ workspace }: { workspace: string }) {
  const { t } = useI18n()
  const load = useCallback(() => controls.extensions(workspace, true), [workspace])
  const { data, setData, error, setError } = useLoad(load)
  const [view, setView] = useState<'installed' | 'discover'>('installed')
  const [query, setQuery] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [pendingId, setPendingId] = useState('')
  const registry = useRegistryDiscover({
    kind: 'extension',
    workspace,
    query,
    onQueryChange: setQuery,
    enabled: view === 'discover',
    onChanged: async () => { setData(await controls.reloadExtensions(workspace, true)) },
  })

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
        <h2>{view === 'discover' ? t('registry.discoverExtensions') : t('extensions.heading')}</h2>
        <div className="app-tabs" role="tablist" aria-label={t('registry.extensionsViewsAria')}>
          <button type="button" role="tab" aria-selected={view === 'installed'} onClick={() => setView('installed')}>{t('skills.tabInstalled')}</button>
          <button type="button" role="tab" aria-selected={view === 'discover'} onClick={() => setView('discover')}>{t('skills.tabDiscover')}</button>
        </div>
      </div>
      {view === 'discover' ? <div className="control-actions">
        <RegistryDiscoverToolbar controller={registry} />
      </div> : <div className="control-actions">
        <label className="control-search">
          <Search size={15} />
          <input aria-label={t('extensions.searchPlaceholder')} placeholder={t('extensions.searchPlaceholder')} value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
        <button className="btn btn-ghost btn-sm" type="button" disabled={reloading}
          onClick={() => void reload()}>
          <RefreshCw size={14} aria-hidden="true" /> {reloading ? t('common.reloading') : t('common.reload')}
        </button>
        <label className="aux-toggle-label visibility-toggle">
          <input className="toggle toggle-sm" type="checkbox" role="switch"
            aria-label={t('extensions.showHiddenAria')} aria-checked={showHidden}
            checked={showHidden} onChange={event => setShowHidden(event.target.checked)} />
          <span>{t('common.showHidden')}{hiddenCount > 0 ? ` (${hiddenCount})` : ''}</span>
        </label>
      </div>}
    </div>
    {view === 'discover' ? <RegistryDiscover controller={registry} /> : <>
    <p className="control-muted">{t('extensions.hint')}</p>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <SkeletonList count={4} label={t('plugins.loadingExtensions')} />}
    {items?.length === 0 && (query.trim()
      ? <EmptyState
        icon={<Search size={20} />}
        title={t('extensions.empty')}
        description={t('empty.extensionsDesc')}
        primaryAction={{ label: t('empty.clearFilters'), variant: 'secondary', onClick: () => setQuery('') }}
      />
      : <EmptyState
        icon={<Puzzle size={22} />}
        title={t('empty.extensionsTitle')}
        description={t('empty.extensionsDesc')}
        primaryAction={{ label: t('empty.browseDiscover'), icon: <Compass size={15} aria-hidden="true" />, onClick: () => setView('discover') }}
      />)}
    {items && items.length > 0 && <div className="control-grid">
      {items.map(extension => <article className="control-card surface-card profile-card" key={extension.id}
        data-compatibility={extension.compatibility} data-hidden={extension.hidden ? 'true' : undefined}>
        <div className="control-row">
          <Puzzle size={16} aria-hidden="true" />
          <h3 className="grow">{extension.name}</h3>
          <button className="btn btn-ghost icon-button card-visibility-action" type="button"
            disabled={pendingId === extension.id}
            aria-label={extension.hidden ? t('extensions.showItem', { name: extension.name }) : t('extensions.hideItem', { name: extension.name })}
            title={extension.hidden ? t('extensions.showItem', { name: extension.name }) : t('extensions.hideItem', { name: extension.name })}
            onClick={() => void toggleHidden(extension.id, !extension.hidden)}>
            {extension.hidden ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
          </button>
        </div>
        <p className="control-muted">
          {extension.source}
          {extension.version ? ` · v${extension.version}` : ''}
          {' · '}{t(compatibilityKeys[extension.compatibility])}
          {extension.hidden ? ` · ${t('common.hidden')}` : ''}
        </p>
        {extension.description && <p className="control-muted">{extension.description}</p>}
        {extension.compatibility === 'unsupported'
          ? <p className="control-muted" role="alert">{t('extensions.unsupportedReason')}</p>
          : extension.error && <p role="alert">{extension.error}</p>}
        <details className="profile-details extension-details">
          <summary className="extension-details-summary">
            {!extension.error && extension.compatibility !== 'unsupported' && <span className="control-muted extension-counts">
              {t('extensions.toolsCount', { count: extension.tools.length })}
              {' · '}{t('extensions.hooksCount', { count: extension.events.length })}
              {extension.commands.length > 0 ? ` · ${t('extensions.commandsCount', { count: extension.commands.length })}` : ''}
            </span>}
            <span className="extension-details-toggle">{t('extensions.details')} <ChevronDown size={14} aria-hidden="true" /></span>
          </summary>
          <p className="control-muted">{t('extensions.entry')} · {extension.entryPath}</p>
          {extension.tools.length > 0 && <p className="control-muted">{t('extensions.tools')} · {extension.tools.join(', ')}</p>}
          {extension.commands.length > 0 && <p className="control-muted">{t('extensions.commands')} · {extension.commands.join(', ')}</p>}
          {extension.skippedApis.length > 0 && <p className="control-muted">{t('extensions.skippedApis')} · {extension.skippedApis.join(', ')}</p>}
        </details>
      </article>)}
    </div>}
    </>}
  </div>
}
