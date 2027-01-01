import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Globe, RefreshCw, Search } from 'lucide-react'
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
import {
  formatRegistryActionNotice,
  KIND_KEYS,
  RegistryCatalogCard,
  RegistryConfirmDialog,
  registryDisplayName,
  RegistrySourcesDialog,
} from './RegistryDiscover.tsx'
import { SkeletonList } from './Skeleton.tsx'
import { useToast } from './Toast.tsx'

export type DiscoverFilter = 'all' | RegistryResourceKind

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
  initialKind,
  revision = 0,
  onSelectKind,
  onOpenManage,
  onChanged,
}: {
  workspace?: string
  initialKind?: RegistryResourceKind
  revision?: number
  onSelectKind?: (kind: DiscoverFilter) => void
  onOpenManage?: (kind: RegistryResourceKind) => void
  onChanged: () => void | Promise<void>
}) {
  const { locale, t } = useI18n()
  const toast = useToast()
  const [filter, setFilter] = useState<DiscoverFilter>(initialKind ?? 'all')
  const [query, setQuery] = useState('')
  const [catalogs, setCatalogs] = useState<Partial<Record<RegistryResourceKind, RegistryCatalogResponse>>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ text: string; openKind?: RegistryResourceKind }>()
  const [busyId, setBusyId] = useState('')
  const [confirming, setConfirming] = useState<{ kind: RegistryResourceKind; entry: RegistryCatalogEntry; mode: 'install' | 'upgrade' }>()
  const [uninstalling, setUninstalling] = useState<{ kind: RegistryResourceKind; entry: RegistryCatalogEntry }>()
  const [managingSources, setManagingSources] = useState<{ kind: RegistryResourceKind; allowSwitch: boolean }>()
  const requestIdRef = useRef(0)

  useEffect(() => {
    setFilter(initialKind ?? 'all')
  }, [initialKind])

  const loadAll = useCallback(async (search = query) => {
    const requestId = ++requestIdRef.current
    setLoading(true)
    setError('')
    try {
      const results = await Promise.allSettled(
        ALL_KINDS.map(async kind => [kind, await controls.registryCatalog(kind, search, workspace)] as const),
      )
      if (requestId !== requestIdRef.current) return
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
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }, [query, workspace])

  useEffect(() => {
    void loadAll()
  }, [loadAll, revision])

  const availableKinds = useMemo(
    () => ALL_KINDS.filter(kind => Boolean(catalogs[kind])),
    [catalogs],
  )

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

  function chooseFilter(next: DiscoverFilter) {
    setFilter(next)
    onSelectKind?.(next)
  }

  function openSources() {
    if (filter !== 'all' && catalogs[filter]) {
      setManagingSources({ kind: filter, allowSwitch: false })
      return
    }
    const fallbackKind = availableKinds[0] ?? 'skill'
    setManagingSources({ kind: fallbackKind, allowSwitch: true })
  }

  async function executeConfirm(
    kind: RegistryResourceKind,
    entry: RegistryCatalogEntry,
    mode: 'install' | 'upgrade',
    options: { force: boolean; allowUnresolvedDependencies?: boolean; dependencySelections?: RegistryDependencySelection[] },
  ) {
    const itemKey = `${kind}:${entry.id}`
    setBusyId(itemKey)
    setError('')
    setNotice(undefined)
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
      const text = formatRegistryActionNotice({ kind, mode, noticeName, result, locale, t })
      await onChanged()
      await loadAll()
      setNotice({ text, openKind: kind })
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
    setNotice(undefined)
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
      await onChanged()
      await loadAll()
      setNotice({ text: t('registry.uninstalledNotice', { name: uninstalledName }) })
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

  const loadedAny = availableKinds.length > 0
  const searchLabel = filter === 'all'
    ? t('discover.searchPlaceholder')
    : t('registry.searchPlaceholder', { kind: t(KIND_KEYS[filter].plural) })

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
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
          </label>
          {loadedAny && (
            <button className="btn btn-ghost btn-sm" type="button" onClick={openSources}>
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
              onClick={() => chooseFilter(pill.id)}
            >
              <span>{t(pill.labelKey)}</span>
              {loadedAny && <span className="discover-pill-count">{counts[pill.id]}</span>}
            </button>
          )
        })}
      </div>

      {error && <p role="alert" className="control-message">{error}</p>}
      {notice && (
        <div role="status" className="discover-notice-bar">
          <span className="control-muted">{notice.text}</span>
          {notice.openKind && onOpenManage && (
            <button
              className="btn btn-ghost btn-xs discover-notice-action"
              type="button"
              onClick={() => onOpenManage(notice.openKind!)}
            >
              <span>{t('discover.openManage', { kind: t(KIND_KEYS[notice.openKind].filter) })}</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {warnings.map(warning => (
        <p key={warning} role="status" className="registry-warning-banner">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{t('skills.registryWarning', { warning })}</span>
        </p>
      ))}

      {loading && !loadedAny && <SkeletonList count={4} label={t('discover.loading')} />}
      {loadedAny && visibleEntries.length === 0 && (
        <p className="control-empty">
          {filter === 'all'
            ? t('discover.empty')
            : t('registry.empty', { kind: t(KIND_KEYS[filter].plural) })}
        </p>
      )}

      {visibleEntries.length > 0 && (
        <div className="control-grid">
          {visibleEntries.map(({ kind, entry }) => {
            const itemKey = `${kind}:${entry.id}`
            return (
              <RegistryCatalogCard
                key={itemKey}
                kind={kind}
                entry={entry}
                busy={busyId === itemKey}
                showKindBadge={filter === 'all'}
                onInstall={() => setConfirming({ kind, entry, mode: 'install' })}
                onUpgrade={() => setConfirming({ kind, entry, mode: 'upgrade' })}
                onUninstall={() => setUninstalling({ kind, entry })}
              />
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
          title={t('registry.uninstallTitle', { name: registryDisplayName(uninstalling.kind, uninstalling.entry.name) })}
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

      {managingSources && (
        <RegistrySourcesDialog
          initialKind={managingSources.kind}
          catalogs={catalogs}
          availableKinds={availableKinds}
          allowKindSwitch={managingSources.allowSwitch}
          saved={async didChange => {
            setManagingSources(undefined)
            if (didChange) await loadAll()
          }}
        />
      )}
    </div>
  )
}
