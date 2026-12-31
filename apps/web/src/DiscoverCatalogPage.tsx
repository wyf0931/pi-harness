import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowUpCircle, CheckCircle2, Download, Globe, RefreshCw, Search } from 'lucide-react'
import type {
  RegistryCatalogEntry,
  RegistryCatalogResponse,
  RegistryDependencySelection,
  RegistryResourceKind,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DeleteDialog, errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { KIND_KEYS, KindIcon, RegistryConfirmDialog, RegistrySourcesDialog } from './RegistryDiscover.tsx'
import { SkeletonList } from './Skeleton.tsx'
import { useToast } from './Toast.tsx'

type DiscoverFilter = 'all' | RegistryResourceKind

const ALL_KINDS: readonly RegistryResourceKind[] = ['agent', 'team', 'skill', 'mcp', 'extension', 'command']

const FILTER_PILLS: readonly { id: DiscoverFilter; labelKey: MessageKey }[] = [
  { id: 'all', labelKey: 'discover.filterAll' },
  { id: 'agent', labelKey: 'discover.filterAgents' },
  { id: 'team', labelKey: 'discover.filterTeams' },
  { id: 'skill', labelKey: 'discover.filterSkills' },
  { id: 'mcp', labelKey: 'discover.filterMcp' },
  { id: 'extension', labelKey: 'discover.filterExtensions' },
  { id: 'command', labelKey: 'discover.filterCommands' },
]

type UnifiedEntry = {
  kind: RegistryResourceKind
  entry: RegistryCatalogEntry
}

export function DiscoverCatalogPage({
  workspace,
  onChanged,
}: {
  workspace?: string
  onChanged: () => void | Promise<void>
}) {
  const { locale, t } = useI18n()
  const toast = useToast()
  const [filter, setFilter] = useState<DiscoverFilter>('all')
  const [query, setQuery] = useState('')
  const [catalogs, setCatalogs] = useState<Partial<Record<RegistryResourceKind, RegistryCatalogResponse>>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyId, setBusyId] = useState('')
  const [confirming, setConfirming] = useState<{ kind: RegistryResourceKind; entry: RegistryCatalogEntry; mode: 'install' | 'upgrade' }>()
  const [uninstalling, setUninstalling] = useState<{ kind: RegistryResourceKind; entry: RegistryCatalogEntry }>()
  const [managingKind, setManagingKind] = useState<RegistryResourceKind>()

  const loadAll = useCallback(async (search = query) => {
    setLoading(true)
    setError('')
    try {
      const results = await Promise.allSettled(
        ALL_KINDS.map(async kind => [kind, await controls.registryCatalog(kind, search, workspace)] as const),
      )
      const next: Partial<Record<RegistryResourceKind, RegistryCatalogResponse>> = {}
      const errors: string[] = []
      for (const result of results) {
        if (result.status === 'fulfilled') {
          next[result.value[0]] = result.value[1]
        } else {
          errors.push(errorText(result.reason))
        }
      }
      setCatalogs(next)
      if (errors.length === ALL_KINDS.length) setError(errors[0] ?? '')
    } finally {
      setLoading(false)
    }
  }, [query, workspace])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const counts = useMemo(() => {
    const map: Record<DiscoverFilter, number> = {
      all: 0, agent: 0, team: 0, skill: 0, mcp: 0, extension: 0, command: 0,
    }
    for (const kind of ALL_KINDS) {
      const count = catalogs[kind]?.entries.length ?? 0
      map[kind] = count
      map.all += count
    }
    return map
  }, [catalogs])

  const visibleEntries = useMemo<UnifiedEntry[]>(() => {
    const kinds = filter === 'all' ? ALL_KINDS : [filter]
    const list: UnifiedEntry[] = []
    for (const kind of kinds) {
      for (const entry of catalogs[kind]?.entries ?? []) {
        list.push({ kind, entry })
      }
    }
    return list
  }, [catalogs, filter])

  const warnings = useMemo(() => {
    const kinds = filter === 'all' ? ALL_KINDS : [filter]
    const set = new Set<string>()
    for (const kind of kinds) {
      for (const warning of catalogs[kind]?.warnings ?? []) set.add(warning)
    }
    return [...set]
  }, [catalogs, filter])

  async function executeConfirm(
    kind: RegistryResourceKind,
    entry: RegistryCatalogEntry,
    mode: 'install' | 'upgrade',
    options: { force: boolean; allowUnresolvedDependencies?: boolean; dependencySelections?: RegistryDependencySelection[] },
  ) {
    const itemKey = `${kind}:${entry.id}`
    setBusyId(itemKey)
    setError('')
    setNotice('')
    try {
      const payload = {
        name: entry.name,
        description: entry.description,
        sourceId: entry.sourceId,
        sourceKind: entry.sourceKind,
        installRef: entry.installRef,
        ...(entry.maintainer ? { maintainer: entry.maintainer } : {}),
        version: entry.version,
        payload: entry.payload,
        workspace,
        ...(options.allowUnresolvedDependencies ? { allowUnresolvedDependencies: true } : {}),
        ...(options.dependencySelections?.length ? { dependencySelections: options.dependencySelections } : {}),
      }
      const noticeName = kind === 'skill' ? entry.installRef : entry.name
      const result = mode === 'upgrade'
        ? await controls.registryUpgrade(kind, { ...payload, force: options.force })
        : await controls.registryInstall(kind, { ...payload, overwrite: options.force })
      setConfirming(undefined)
      const dependencies = result.dependencies
      const bound = dependencies ? [...dependencies.installed, ...dependencies.reused] : []
      const summaryParts: string[] = []
      if (bound.length > 0) {
        const count = (depKind: string) => bound.filter(dep => dep.kind === depKind).length
        const skills = count('skill')
        const mcps = count('mcp')
        const extensions = count('extension')
        if (skills > 0) summaryParts.push(t('registry.depSummarySkills', { count: skills }))
        if (mcps > 0) summaryParts.push(t('registry.depSummaryMcp', { count: mcps }))
        if (extensions > 0) summaryParts.push(t('registry.depSummaryExtension', { count: extensions }))
      }
      if (summaryParts.length > 0) {
        const separator = locale === 'zh-CN' ? '、' : ', '
        setNotice(t(mode === 'upgrade' ? 'registry.upgradedWithDeps' : 'registry.installedWithDeps', {
          name: noticeName,
          version: result.version,
          summary: summaryParts.join(separator),
        }))
      } else {
        setNotice(t(mode === 'upgrade' ? 'registry.upgradedNotice' : 'registry.installedNotice', {
          name: noticeName,
          version: result.version,
        }))
      }
      await onChanged()
      await loadAll()
      toast.success(t(mode === 'upgrade' ? 'toast.resourceUpgraded' : 'toast.resourceInstalled', { name: noticeName }))
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
      throw cause
    } finally {
      setBusyId('')
    }
  }

  async function executeUninstall(kind: RegistryResourceKind, entry: RegistryCatalogEntry) {
    const itemKey = `${kind}:${entry.id}`
    setBusyId(itemKey)
    setError('')
    setNotice('')
    try {
      await controls.registryUninstall(kind, {
        name: entry.name,
        scope: entry.installedScope,
        ...(kind === 'skill' ? {
          installRef: entry.installRef,
          sourceId: entry.sourceId,
          sourceKind: entry.sourceKind,
        } : {}),
        workspace,
      })
      const uninstalledName = kind === 'skill' ? entry.installRef : entry.name
      setUninstalling(undefined)
      setNotice(t('registry.uninstalledNotice', { name: uninstalledName }))
      await onChanged()
      await loadAll()
      toast.info(t('toast.resourceUninstalled', { name: uninstalledName }))
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
      throw cause
    } finally {
      setBusyId('')
    }
  }

  const loadedAny = Object.keys(catalogs).length > 0
  const displayName = (kind: RegistryResourceKind, name: string) => kind === 'command' ? `/${name}` : name

  return (
    <div className="control-list discover-catalog">
      <div className="control-heading">
        <div>
          <h2>{t('discover.heading')}</h2>
          <p className="control-muted">{t('discover.subtitle')}</p>
        </div>
        <div className="control-actions">
          <label className="control-search">
            <Search size={15} />
            <input
              aria-label={t('discover.searchPlaceholder')}
              placeholder={t('discover.searchPlaceholder')}
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
          </label>
          {filter !== 'all' && catalogs[filter] && (
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setManagingKind(filter)}>
              <Globe size={14} aria-hidden="true" /> {t('registry.registriesButton')}
            </button>
          )}
          <button className="btn btn-ghost btn-sm" type="button" disabled={loading} onClick={() => void loadAll()}>
            <RefreshCw size={14} aria-hidden="true" /> {loading ? t('common.reloading') : t('common.reload')}
          </button>
        </div>
      </div>

      <div className="discover-filter-pills" role="group" aria-label={t('discover.filterAria')}>
        {FILTER_PILLS.map(pill => {
          const active = filter === pill.id
          return (
            <button
              key={pill.id}
              type="button"
              className="btn btn-ghost btn-sm discover-filter-pill"
              aria-pressed={active}
              data-kind={pill.id}
              onClick={() => setFilter(pill.id)}
            >
              <span>{t(pill.labelKey)}</span>
              {loadedAny && <span className="discover-pill-count">{counts[pill.id]}</span>}
            </button>
          )
        })}
      </div>

      {error && <p role="alert" className="control-message">{error}</p>}
      {notice && <p role="status" className="control-muted">{notice}</p>}
      {warnings.map(warning => (
        <p key={warning} role="status" className="registry-warning-banner">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{t('skills.registryWarning', { warning })}</span>
        </p>
      ))}

      {loading && !loadedAny && <SkeletonList count={4} label={t('discover.loading')} />}
      {loadedAny && visibleEntries.length === 0 && (
        <p className="control-empty">{t('discover.empty')}</p>
      )}

      {visibleEntries.length > 0 && (
        <div className="control-grid">
          {visibleEntries.map(({ kind, entry }) => {
            const itemKey = `${kind}:${entry.id}`
            return (
              <article key={itemKey} className="control-card surface-card skill-discover-card" data-resource-kind={kind}>
                <div className="control-card-head">
                  <KindIcon kind={kind} />
                  <strong>{displayName(kind, entry.name)}</strong>
                  <span className="discover-kind-badge">{t(KIND_KEYS[kind].singular)}</span>
                  <span className="skill-discover-badge" data-kind={entry.sourceKind}>{entry.source}</span>
                </div>
                {entry.description && <p className="control-card-desc">{entry.description}</p>}
                <div className="registry-meta-row">
                  <span className="control-muted">v{entry.version}</span>
                  {entry.maintainer && <span className="control-muted">· {t('skills.byMaintainer', { name: entry.maintainer })}</span>}
                  {entry.locallyModified && <span className="plugin-meta-tag">{t('registry.modifiedLocally')}</span>}
                </div>
                <div className="skill-discover-footer">
                  <code className="control-muted registry-install-ref" title={entry.installRef}>{entry.installRef}</code>
                  {entry.installed ? (
                    <div className="skill-discover-actions">
                      {entry.upgradeAvailable ? (
                        <button
                          className="btn btn-primary btn-xs"
                          type="button"
                          disabled={busyId === itemKey}
                          onClick={() => setConfirming({ kind, entry, mode: 'upgrade' })}
                        >
                          <ArrowUpCircle size={13} aria-hidden="true" />{t('registry.upgradeTo', { version: entry.version })}
                        </button>
                      ) : (
                        <span
                          className="skill-installed-tag"
                          data-status="installed"
                          title={entry.installedVersion ? t('registry.installedWithVersionAria', { version: entry.installedVersion }) : t('common.installed')}
                          aria-label={entry.installedVersion ? t('registry.installedWithVersionAria', { version: entry.installedVersion }) : t('common.installed')}
                        >
                          <CheckCircle2 size={13} aria-hidden="true" />
                          {entry.installedVersion ? `v${entry.installedVersion}` : <span className="sr-only">{t('common.installed')}</span>}
                        </span>
                      )}
                      <button
                        className="btn btn-ghost btn-xs destructive-trigger"
                        type="button"
                        disabled={busyId === itemKey}
                        onClick={() => setUninstalling({ kind, entry })}
                      >
                        {busyId === itemKey ? t('common.removing') : t('common.uninstall')}
                      </button>
                    </div>
                  ) : (
                    <button
                      className="btn btn-primary btn-xs"
                      type="button"
                      disabled={busyId === itemKey}
                      onClick={() => setConfirming({ kind, entry, mode: 'install' })}
                    >
                      <Download size={13} aria-hidden="true" />{t('registry.installAction')}
                    </button>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      {confirming && (
        <RegistryConfirmDialog
          kind={confirming.kind}
          entry={confirming.entry}
          mode={confirming.mode}
          busy={busyId === `${confirming.kind}:${confirming.entry.id}`}
          close={() => setConfirming(undefined)}
          confirm={options => executeConfirm(confirming.kind, confirming.entry, confirming.mode, options)}
        />
      )}

      {uninstalling && (
        <DeleteDialog
          title={t('registry.uninstallTitle', { name: displayName(uninstalling.kind, uninstalling.entry.name) })}
          description={
            uninstalling.kind === 'agent'
              ? t('registry.uninstallDescAgent', { name: uninstalling.entry.name })
              : uninstalling.kind === 'team'
                ? t('registry.uninstallDescTeam', { name: uninstalling.entry.name })
                : uninstalling.kind === 'skill'
                  ? t('registry.uninstallDescSkill', { name: uninstalling.entry.name, reference: uninstalling.entry.installRef })
                  : t('registry.uninstallDescGeneric', { name: uninstalling.entry.name, kind: t(KIND_KEYS[uninstalling.kind].plural) })
          }
          action="Remove"
          close={() => setUninstalling(undefined)}
          remove={() => executeUninstall(uninstalling.kind, uninstalling.entry)}
        />
      )}

      {managingKind && catalogs[managingKind] && (
        <RegistrySourcesDialog
          kind={managingKind}
          sources={catalogs[managingKind]!.sources}
          installScope={catalogs[managingKind]!.installScope}
          saved={async () => {
            setManagingKind(undefined)
            await loadAll()
          }}
        />
      )}
    </div>
  )
}
