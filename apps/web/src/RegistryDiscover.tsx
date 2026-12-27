import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { AlertTriangle, ArrowUpCircle, BookOpen, Check, Download, Globe, Plug, Plus, Puzzle, RefreshCw, Search, ShieldAlert, Terminal, Trash2, UserRound, UsersRound } from 'lucide-react'
import type {
  RegistryAgentDependency,
  RegistryCatalogEntry,
  RegistryCatalogResponse,
  RegistryDependencySelection,
  RegistryInstallScope,
  RegistryResourceKind,
  RegistrySource,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DeleteDialog, DialogActions, errorText, fieldValue, Overlay } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'
import { SkeletonList } from './Skeleton.tsx'
import { useToast } from './Toast.tsx'

export const KIND_KEYS: Record<RegistryResourceKind, { singular: MessageKey; plural: MessageKey }> = {
  skill: { singular: 'registry.kindSkill', plural: 'registry.kindSkills' },
  command: { singular: 'registry.kindCommand', plural: 'registry.kindCommands' },
  mcp: { singular: 'registry.kindMcp', plural: 'registry.kindMcps' },
  extension: { singular: 'registry.kindExtension', plural: 'registry.kindExtensions' },
  agent: { singular: 'registry.kindAgent', plural: 'registry.kindAgents' },
  team: { singular: 'registry.kindTeam', plural: 'registry.kindTeams' },
}

export function KindIcon({ kind }: { kind: RegistryResourceKind }) {
  if (kind === 'skill') return <BookOpen size={16} aria-hidden="true" />
  if (kind === 'command') return <Terminal size={16} aria-hidden="true" />
  if (kind === 'mcp') return <Plug size={16} aria-hidden="true" />
  if (kind === 'extension') return <Puzzle size={16} aria-hidden="true" />
  if (kind === 'team') return <UsersRound size={16} aria-hidden="true" />
  return <UserRound size={16} aria-hidden="true" />
}

export function useRegistryDiscover({
  kind,
  workspace,
  query,
  onQueryChange,
  revision = 0,
  onChanged,
  enabled = true,
}: {
  kind: RegistryResourceKind
  workspace?: string
  query?: string
  onQueryChange?: (value: string) => void
  revision?: number
  onChanged: () => void | Promise<void>
  enabled?: boolean
}) {
  const { locale, t } = useI18n()
  const toast = useToast()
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

  const load = useCallback(async (search = effectiveQuery) => {
    if (!enabled) return
    setLoading(true)
    setError('')
    try {
      setCatalog(await controls.registryCatalog(kind, search, workspace))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }, [enabled, kind, effectiveQuery, workspace])

  useEffect(() => {
    if (enabled) void load()
  }, [enabled, load, revision])

  async function executeConfirm(
    entry: RegistryCatalogEntry,
    mode: 'install' | 'upgrade',
    options: { force: boolean; allowUnresolvedDependencies?: boolean; dependencySelections?: RegistryDependencySelection[] },
  ) {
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
        const separator = locale === 'zh-CN' ? '、' : ', '
        const count = (depKind: string) => bound.filter(dep => dep.kind === depKind).length
        const skills = count('skill')
        const mcps = count('mcp')
        const extensions = count('extension')
        if (skills > 0) summaryParts.push(t('registry.depSummarySkills', { count: skills }))
        if (mcps > 0) summaryParts.push(t('registry.depSummaryMcp', { count: mcps }))
        if (extensions > 0) summaryParts.push(t('registry.depSummaryExtension', { count: extensions }))
        if (summaryParts.length > 0) {
          let notice = t(mode === 'upgrade' ? 'registry.upgradedWithDeps' : 'registry.installedWithDeps', {
            name: noticeName,
            version: result.version,
            summary: summaryParts.join(separator),
          })
          if (dependencies?.requiredEnv.length) {
            notice += ' ' + t('registry.requiredEnvNote', { vars: dependencies.requiredEnv.join(', ') })
          }
          if (dependencies?.skipped.length) {
            notice += ' ' + t('registry.skippedDepsNote', { deps: dependencies.skipped.map(dep => dep.name).join(', ') })
          }
          setNotice(notice)
        }
      }
      if (summaryParts.length === 0) {
        if (result.warnings?.length) {
          setNotice(t(mode === 'upgrade' ? 'registry.upgradedNoticeWithNotes' : 'registry.installedNoticeWithNotes', {
            name: noticeName,
            version: result.version,
            notes: result.warnings.join(' '),
          }))
        } else {
          setNotice(t(mode === 'upgrade' ? 'registry.upgradedNotice' : 'registry.installedNotice', {
            name: noticeName,
            version: result.version,
          }))
        }
      }
      await onChanged()
      await load()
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

  async function executeUninstall(entry: RegistryCatalogEntry) {
    setBusyId(entry.id)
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
      await load()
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

  return {
    kind,
    workspace,
    catalog,
    loading,
    error,
    notice,
    confirming,
    setConfirming,
    uninstalling,
    setUninstalling,
    managingSources,
    setManagingSources,
    busyId,
    effectiveQuery,
    setEffectiveQuery,
    load,
    executeConfirm,
    executeUninstall,
    onChanged,
  }
}

export type RegistryDiscoverController = ReturnType<typeof useRegistryDiscover>

export function RegistryDiscoverToolbar({ controller }: { controller: RegistryDiscoverController }) {
  const { t } = useI18n()
  const { kind, effectiveQuery, setEffectiveQuery, loading, load, setManagingSources } = controller
  const pluralLabel = t(KIND_KEYS[kind].plural)
  return <>
    <label className="control-search">
      <Search size={15} />
      <input aria-label={t('registry.searchPlaceholder', { kind: pluralLabel })}
        placeholder={t('registry.searchPlaceholder', { kind: pluralLabel })}
        value={effectiveQuery}
        onChange={event => setEffectiveQuery(event.target.value)} />
    </label>
    <button className="btn btn-ghost btn-sm" type="button" onClick={() => setManagingSources(true)}>
      <Globe size={14} aria-hidden="true" /> {t('registry.registriesButton')}
    </button>
    <button className="btn btn-ghost btn-sm" type="button" disabled={loading} onClick={() => void load()}>
      <RefreshCw size={14} aria-hidden="true" /> {loading ? t('common.reloading') : t('common.reload')}
    </button>
  </>
}

export function RegistryDiscover({ controller }: { controller: RegistryDiscoverController }) {
  const { t } = useI18n()
  const {
    kind,
    catalog,
    loading,
    error,
    notice,
    confirming,
    setConfirming,
    uninstalling,
    setUninstalling,
    managingSources,
    setManagingSources,
    busyId,
    load,
    executeConfirm,
    executeUninstall,
  } = controller
  const pluralLabel = t(KIND_KEYS[kind].plural)
  const displayName = (name: string) => kind === 'command' ? `/${name}` : name

  return <div className="registry-discover">
    {error && <p role="alert" className="control-message">{error}</p>}
    {notice && <p role="status" className="control-muted">{notice}</p>}
    {catalog?.warnings.map(warning => (
      <p key={warning} role="status" className="registry-warning-banner">
        <AlertTriangle size={14} aria-hidden="true" />
        <span>{t('skills.registryWarning', { warning })}</span>
      </p>
    ))}

    {loading && !catalog && <SkeletonList count={4} label={t('registry.loadingRegistries', { kind: pluralLabel })} />}
    {catalog && catalog.entries.length === 0 && (
      <p className="control-empty">{t('registry.empty', { kind: pluralLabel })}</p>
    )}

    {catalog && catalog.entries.length > 0 && <div className="control-grid">
      {catalog.entries.map(entry => <article key={entry.id} className="control-card surface-card skill-discover-card">
        <div className="control-card-head">
          <KindIcon kind={kind} />
          <strong>{displayName(entry.name)}</strong>
          <span className="skill-discover-badge" data-kind={entry.sourceKind}>{entry.source}</span>
        </div>
        {entry.description && <p className="control-card-desc">{entry.description}</p>}
        <div className="registry-meta-row">
          <span className="control-muted">v{entry.version}</span>
          {entry.repo && <span className="registry-source-repo">{entry.repo}</span>}
          {entry.maintainer && <span className="control-muted">· {t('skills.byMaintainer', { name: entry.maintainer })}</span>}
          {entry.locallyModified && <span className="plugin-meta-tag">{t('registry.modifiedLocally')}</span>}
          {entry.installedNewer && <span className="plugin-meta-tag">{t('registry.installedNewer', { version: entry.installedVersion ?? '' })}</span>}
        </div>
        {entry.sameNameConflict && !entry.installed && (
          <p className="control-muted registry-conflict-hint">
            {entry.sameNameConflict.managed
              ? t('registry.sameNameConflictHint', {
                source: entry.sameNameConflict.installRef ?? entry.sameNameConflict.source ?? t('registry.unknownSource'),
              })
              : t('registry.localSameNameConflictHint', { path: entry.sameNameConflict.path })}
          </p>
        )}
        {entry.dependencies && entry.dependencies.length > 0 && !entry.installed && (
          <p className="control-muted registry-deps-hint">
            {t('registry.recommendedDepsAuto', { count: entry.dependencies.length })}
            {entry.dependencies.some(dep => dep.status === 'unresolved' || dep.status === 'ambiguous' || dep.status === 'conflict')
              ? ' ' + t('registry.depsNeedsReview', {
                count: entry.dependencies.filter(dep => dep.status === 'unresolved' || dep.status === 'ambiguous' || dep.status === 'conflict').length,
              })
              : ''}
          </p>
        )}
        <div className="skill-discover-footer">
          <code className="control-muted registry-install-ref" title={entry.installRef}>{entry.installRef}</code>
          {entry.installed ? <div className="skill-discover-actions">
            {entry.upgradeAvailable ? (
              <button className="btn btn-primary btn-xs" type="button"
                disabled={busyId === entry.id}
                onClick={() => setConfirming({ entry, mode: 'upgrade' })}>
                <ArrowUpCircle size={13} aria-hidden="true" />{t('registry.upgradeTo', { version: entry.version })}
              </button>
            ) : (
              <span className="skill-installed-tag">
                <Check size={13} aria-hidden="true" />
                {entry.installedVersion ? `v${entry.installedVersion}` : t('common.installed')}
              </span>
            )}
            <button className="btn btn-ghost btn-xs destructive-trigger" type="button"
              disabled={busyId === entry.id}
              onClick={() => setUninstalling(entry)}>
              {busyId === entry.id ? t('common.removing') : t('common.uninstall')}
            </button>
          </div> : <button className="btn btn-primary btn-xs" type="button"
            disabled={busyId === entry.id}
            onClick={() => setConfirming({ entry, mode: 'install' })}>
            <Download size={13} aria-hidden="true" />{t('registry.installAction')}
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
      confirm={options => executeConfirm(confirming.entry, confirming.mode, options)}
    />}

    {uninstalling && <DeleteDialog
      title={t('registry.uninstallTitle', { name: displayName(uninstalling.name) })}
      description={kind === 'agent'
        ? t('registry.uninstallDescAgent', { name: uninstalling.name })
        : kind === 'team'
          ? t('registry.uninstallDescTeam', { name: uninstalling.name })
          : kind === 'skill'
            ? t('registry.uninstallDescSkill', { name: uninstalling.name, reference: uninstalling.installRef })
            : t('registry.uninstallDescGeneric', { name: uninstalling.name, kind: pluralLabel })}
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

export function RegistryConfirmDialog({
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
  confirm: (options: { force: boolean; allowUnresolvedDependencies?: boolean; dependencySelections?: RegistryDependencySelection[] }) => Promise<void>
}) {
  const { t } = useI18n()
  const [forceOverwrite, setForceOverwrite] = useState(false)
  const [allowUnresolved, setAllowUnresolved] = useState(false)
  const [selections, setSelections] = useState<Record<string, RegistryDependencySelection>>({})
  const [error, setError] = useState('')
  const dependencies = entry.dependencies ?? []
  const dependencyKey = (dep: RegistryAgentDependency) => `${dep.kind}:${dep.name}`
  const hasDecision = dependencies.some(dep => dep.status === 'unresolved' || dep.status === 'conflict')
    || dependencies.some(dep => dep.status === 'ambiguous' && !selections[dependencyKey(dep)])
  const conflict = mode === 'install' ? entry.sameNameConflict : undefined
  const conflictSource = conflict?.managed
    ? (conflict.installRef ?? conflict.source ?? t('registry.unknownSource'))
    : undefined
  const needsForce = mode === 'upgrade'
    ? Boolean(entry.locallyModified || entry.installedNewer)
    : Boolean(conflict)
  const displayName = kind === 'command' ? `/${entry.name}` : entry.name
  const title = mode === 'upgrade'
    ? t('registry.confirmUpgradeTitle', { name: displayName })
    : t('registry.confirmInstallTitle', { name: displayName })

  async function submit() {
    setError('')
    try {
      await confirm({
        force: forceOverwrite,
        ...(allowUnresolved ? { allowUnresolvedDependencies: true } : {}),
        ...(Object.keys(selections).length ? { dependencySelections: Object.values(selections) } : {}),
      })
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
        <div><dt>{t('registry.metaSource')}</dt><dd>{entry.source} ({entry.sourceKind})</dd></div>
        {entry.maintainer && <div><dt>{t('registry.metaMaintainer')}</dt><dd>{entry.maintainer}</dd></div>}
        <div>
          <dt>{t('registry.metaVersion')}</dt>
          <dd>{mode === 'upgrade' && entry.installedVersion ? `v${entry.installedVersion} → v${entry.version}` : `v${entry.version}`}</dd>
        </div>
        <div><dt>{t('registry.metaReference')}</dt><dd><code>{entry.installRef}</code></dd></div>
        <div><dt>{t('registry.metaDestination')}</dt><dd><code>{entry.destination}</code></dd></div>
      </dl>

      {dependencies.length > 0 && (
        <div className="registry-dependency-list" role="status">
          <p className="control-muted">{t('registry.depsTitle')}</p>
          {(['skill', 'mcp', 'extension'] as const).map(depKind => {
            const group = dependencies.filter(dep => dep.kind === depKind)
            if (group.length === 0) return null
            const groupKey = depKind === 'skill' ? 'registry.depsGroupSkills' : depKind === 'mcp' ? 'registry.depsGroupMcp' : 'registry.depsGroupExtensions'
            return <div key={depKind} className="registry-dependency-group">
              <strong>{t(groupKey)}</strong>
              <ul>
                {group.map(dep => {
                  const key = dependencyKey(dep)
                  const selected = selections[key]
                  return <li key={key} className="registry-dependency-item" data-status={selected ? 'available' : dep.status}>
                    <span className="registry-dependency-name">{dep.name}</span>
                    {dep.status === 'installed' && <span className="control-muted">{t('registry.depStatusInstalled')}</span>}
                    {dep.status === 'available' && <span className="control-muted">{t('registry.depStatusAvailable', { source: dep.source ?? t('registry.unknownSource') })}</span>}
                    {dep.status === 'ambiguous' && <div className="registry-dependency-choice">
                      <span className="control-muted">{t('registry.depStatusAmbiguous')}</span>
                      <Select ariaLabel={t('registry.depChooseSource')} value={selected ? String(dep.candidates?.findIndex(candidate => candidate.installRef === selected.installRef && candidate.sourceId === selected.sourceId && candidate.sourceKind === selected.sourceKind) ?? -1) : ''}
                        onChange={value => {
                          const next = { ...selections }
                          if (value === '') delete next[key]
                          else {
                            const candidate = dep.candidates?.[Number(value)]
                            if (candidate) next[key] = { kind: dep.kind, name: dep.name, sourceId: candidate.sourceId, sourceKind: candidate.sourceKind, installRef: candidate.installRef, version: candidate.version }
                          }
                          setSelections(next)
                        }}>
                        <option value="">{t('registry.depSkipOption')}</option>
                        {(dep.candidates ?? []).map((candidate, index) => <option key={`${candidate.installRef}:${index}`} value={String(index)}>{candidate.installRef} ({candidate.source})</option>)}
                      </Select>
                    </div>}
                    {(dep.status === 'unresolved' || (dep.status === 'ambiguous' && !selected)) && (
                      <span className="control-muted">{t('registry.depStatusUnresolved', { reason: dep.reason ?? t('registry.unknownSource') })}</span>
                    )}
                    {dep.status === 'conflict' && (
                      <span className="control-muted">{t('registry.depStatusConflict', { source: dep.existingSource ?? t('registry.unknownSource') })}</span>
                    )}
                    {dep.requiredEnv && dep.requiredEnv.length > 0 && (
                      <span className="control-muted">{t('registry.depRequiresEnv', { vars: dep.requiredEnv.join(', ') })}</span>
                    )}
                  </li>
                })}
              </ul>
            </div>
          })}
          {hasDecision && <label className="registry-force-check">
            <input type="checkbox" className="checkbox checkbox-sm" checked={allowUnresolved}
              onChange={event => setAllowUnresolved(event.target.checked)} />
            <span>{t('registry.allowUnresolvedDeps')}</span>
          </label>}
        </div>
      )}

      {conflict && (
        <div className="registry-warning-banner" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            {conflict.managed
              ? t('registry.sameNameConflictHint', { source: conflictSource ?? t('registry.unknownSource') })
              : t('registry.localSameNameConflictHint', { path: conflict.path })}
          </span>
        </div>
      )}

      {needsForce && (
        <label className="registry-force-check">
          <input type="checkbox" className="checkbox checkbox-sm" checked={forceOverwrite}
            onChange={event => setForceOverwrite(event.target.checked)} />
          <span>
            {mode === 'install'
              ? conflict?.managed
                ? t('registry.forceOverwriteSameName', { source: conflictSource ?? t('registry.unknownSource') })
                : t('registry.forceOverwriteLocalSameName', { path: conflict?.path ?? entry.destination })
              : entry.locallyModified
                ? t('registry.forceOverwriteLocal')
                : t('registry.forceDowngrade', { installed: entry.installedVersion ?? '', next: entry.version })}
          </span>
        </label>
      )}

      <div className="registry-preview-wrap">
        <p className="control-muted">{t('registry.contentPreviewLabel')}</p>
        <pre className="skill-preview">{entry.preview}</pre>
      </div>

      {error && <p role="alert" className="control-message">{error}</p>}

      <div className="control-actions dialog-actions">
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={close}>{t('common.cancel')}</button>
        <button className="btn btn-primary" type="button" disabled={busy || (needsForce && !forceOverwrite) || (hasDecision && !allowUnresolved)}
          onClick={() => void submit()}>
          {busy
            ? (mode === 'upgrade' ? t('registry.upgrading') : t('skills.installing'))
            : (mode === 'upgrade' ? t('registry.confirmUpgrade') : t('registry.confirmInstall'))}
        </button>
      </div>
    </div>
  </Overlay>
}

export function RegistrySourcesDialog({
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
  const { t } = useI18n()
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

  return <Overlay title={t('registry.manageTitle', { kind: t(KIND_KEYS[kind].plural) })} close={async () => { await saved() }} busy={busy}>
    <div className="control-form">
      {supportsWorkspaceScope && (
        <div className="control-form-field">
          <span className="control-form-label">{t('registry.installScope')}</span>
          <Select ariaLabel={t('registry.installScope')} value={scope} disabled={busy}
            onChange={value => void persist(items, value === 'workspace' ? 'workspace' : 'user')}>
            <option value="user">{t('registry.scopeUser')}</option>
            <option value="workspace">{t('registry.scopeWorkspace')}</option>
          </Select>
        </div>
      )}

      <div className="registry-sources-list">
        {items.map(source => <div key={source.id} className="registry-source-row">
          <div className="registry-source-info">
            <strong>{source.name}</strong>
            <span className="control-muted">{source.url ?? t('registry.builtinOffline')}</span>
          </div>
          <div className="control-actions">
            <input type="checkbox" className="toggle toggle-sm" role="switch"
              aria-label={t('registry.enableSourceAria', { name: source.name })}
              checked={source.enabled} disabled={busy}
              onChange={event => void persist(items.map(item => item.id === source.id ? { ...item, enabled: event.target.checked } : item))} />
            {source.kind === 'custom' && (
              <button className="btn btn-ghost icon-button destructive-trigger" type="button"
                aria-label={t('registry.removeSourceAria', { name: source.name })} disabled={busy}
                onClick={() => void persist(items.filter(item => item.id !== source.id))}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>)}
      </div>

      {adding ? <form className="control-form" onSubmit={addCustom}>
        <label>{t('registry.registryName')}<input className="input" name="name" required maxLength={120} placeholder={t('registry.registryNamePlaceholder')} /></label>
        <label>{t('registry.indexUrl')}<input className="input" name="url" type="url" required maxLength={2048} placeholder="https://example.com/registry.json" /></label>
        <DialogActions action="Add" close={() => setAdding(false)} busy={busy} />
      </form> : (
        <div className="control-actions dialog-actions">
          <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden="true" /> {t('registry.addCustomRegistry')}
          </button>
          <button className="btn btn-primary btn-sm" type="button" disabled={busy} onClick={() => void saved()}>
            {t('registry.done')}
          </button>
        </div>
      )}

      {error && <p role="alert" className="control-message">{error}</p>}
    </div>
  </Overlay>
}
