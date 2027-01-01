import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { AlertTriangle, ArrowUpCircle, Ban, BookOpen, CheckCircle2, ChevronDown, Download, Plug, Plus, Puzzle, ShieldAlert, Terminal, Trash2, UserRound, UsersRound } from 'lucide-react'
import type {
  RegistryAgentDependency,
  RegistryCatalogEntry,
  RegistryCatalogResponse,
  RegistryDependencySelection,
  RegistryInstallResult,
  RegistryInstallScope,
  RegistryResourceKind,
  RegistrySource,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DialogActions, errorText, fieldValue, Overlay } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

export const KIND_KEYS: Record<RegistryResourceKind, { singular: MessageKey; plural: MessageKey; filter: MessageKey }> = {
  agent: { singular: 'registry.kindAgent', plural: 'registry.kindAgents', filter: 'discover.filterAgents' },
  team: { singular: 'registry.kindTeam', plural: 'registry.kindTeams', filter: 'discover.filterTeams' },
  skill: { singular: 'registry.kindSkill', plural: 'registry.kindSkills', filter: 'discover.filterSkills' },
  mcp: { singular: 'registry.kindMcp', plural: 'registry.kindMcps', filter: 'discover.filterMcp' },
  extension: { singular: 'registry.kindExtension', plural: 'registry.kindExtensions', filter: 'discover.filterExtensions' },
  command: { singular: 'registry.kindCommand', plural: 'registry.kindCommands', filter: 'discover.filterCommands' },
}

export function registryDisplayName(kind: RegistryResourceKind, name: string) {
  return kind === 'command' ? `/${name}` : name
}

export function KindIcon({ kind }: { kind: RegistryResourceKind }) {
  if (kind === 'skill') return <BookOpen size={16} aria-hidden="true" />
  if (kind === 'command') return <Terminal size={16} aria-hidden="true" />
  if (kind === 'mcp') return <Plug size={16} aria-hidden="true" />
  if (kind === 'extension') return <Puzzle size={16} aria-hidden="true" />
  if (kind === 'team') return <UsersRound size={16} aria-hidden="true" />
  return <UserRound size={16} aria-hidden="true" />
}

export function formatRegistryActionNotice({
  kind,
  mode,
  noticeName,
  result,
  locale,
  t,
}: {
  kind: RegistryResourceKind
  mode: 'install' | 'upgrade'
  noticeName: string
  result: RegistryInstallResult
  locale: string
  t: (key: MessageKey, params?: Record<string, string | number>) => string
}): string {
  void kind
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
      return notice
    }
  }
  if (result.warnings?.length) {
    return t(mode === 'upgrade' ? 'registry.upgradedNoticeWithNotes' : 'registry.installedNoticeWithNotes', {
      name: noticeName,
      version: result.version,
      notes: result.warnings.join(' '),
    })
  }
  return t(mode === 'upgrade' ? 'registry.upgradedNotice' : 'registry.installedNotice', {
    name: noticeName,
    version: result.version,
  })
}

export function RegistryCatalogCard({
  kind,
  entry,
  busy,
  showKindBadge = false,
  onInstall,
  onUpgrade,
  onUninstall,
}: {
  kind: RegistryResourceKind
  entry: RegistryCatalogEntry
  busy: boolean
  showKindBadge?: boolean
  onInstall: () => void
  onUpgrade: () => void
  onUninstall: () => void
}) {
  const { t } = useI18n()
  const reviewCount = entry.dependencies?.filter(
    dep => dep.status === 'unresolved' || dep.status === 'ambiguous' || dep.status === 'conflict',
  ).length ?? 0

  return (
    <article className="control-card surface-card skill-discover-card" data-resource-kind={kind}>
      <div className="control-card-head">
        <KindIcon kind={kind} />
        <strong>{registryDisplayName(kind, entry.name)}</strong>
        {showKindBadge && <span className="discover-kind-badge">{t(KIND_KEYS[kind].singular)}</span>}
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
          <span>{t('registry.depsCountCompact', { count: entry.dependencies.length })}</span>
          {reviewCount > 0 && (
            <span className="registry-deps-review-flag">
              {' · '}
              <AlertTriangle size={12} aria-hidden="true" />
              {t('registry.depsNeedsReviewCompact', { count: reviewCount })}
            </span>
          )}
        </p>
      )}
      <div className="skill-discover-footer">
        <code className="control-muted registry-install-ref" title={entry.installRef}>{entry.installRef}</code>
        {entry.installed ? (
          <div className="skill-discover-actions">
            {entry.upgradeAvailable ? (
              <button
                className="btn btn-primary btn-xs"
                type="button"
                disabled={busy}
                onClick={onUpgrade}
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
              disabled={busy}
              onClick={onUninstall}
            >
              {busy ? t('common.removing') : t('common.uninstall')}
            </button>
          </div>
        ) : (
          <button
            className="btn btn-primary btn-xs"
            type="button"
            disabled={busy}
            onClick={onInstall}
          >
            <Download size={13} aria-hidden="true" />{t('registry.installAction')}
          </button>
        )}
      </div>
    </article>
  )
}

function formatPreviewMeta(preview: string) {
  const lines = preview.length === 0 ? 0 : preview.split(/\r?\n/).length
  const bytes = new TextEncoder().encode(preview).length
  const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(bytes >= 10_240 ? 0 : 1)} KB`
  return { lines, size }
}

function TruncatedMetaValue({ label, fullText, children }: { label: string; fullText: string; children: ReactNode }) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  return (
    <button
      type="button"
      className="registry-meta-value"
      title={fullText}
      aria-label={`${label}: ${fullText}`}
      aria-expanded={expanded}
      data-expanded={expanded ? 'true' : undefined}
      onClick={() => setExpanded(current => !current)}
    >
      <span className="registry-meta-value-text" title={fullText}>{children}</span>
      <span className="sr-only">{t('registry.expandFullValueAria', { label })}</span>
    </button>
  )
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
  const installedCount = dependencies.filter(dep => dep.status === 'installed').length
  const autoCount = dependencies.filter(dep => dep.status === 'available' || (dep.status === 'ambiguous' && selections[dependencyKey(dep)])).length
  const reviewCount = dependencies.filter(dep => dep.status === 'unresolved' || dep.status === 'conflict' || (dep.status === 'ambiguous' && !selections[dependencyKey(dep)])).length
  const depSummaryParts = [
    t('registry.depsMetaSummary', { total: dependencies.length }),
    installedCount > 0 ? t('registry.depsInstalledCount', { count: installedCount }) : '',
    autoCount > 0 ? t('registry.depsAutoCount', { count: autoCount }) : '',
    reviewCount > 0 ? t('registry.depsNeedsReviewCompact', { count: reviewCount }) : '',
  ].filter(Boolean)
  const previewMeta = formatPreviewMeta(entry.preview)
  const conflict = mode === 'install' ? entry.sameNameConflict : undefined
  const conflictSource = conflict?.managed
    ? (conflict.installRef ?? conflict.source ?? t('registry.unknownSource'))
    : undefined
  const needsForce = mode === 'upgrade'
    ? Boolean(entry.locallyModified || entry.installedNewer)
    : Boolean(conflict)
  const displayName = registryDisplayName(kind, entry.name)
  const title = mode === 'upgrade'
    ? t('registry.confirmUpgradeTitle', { name: displayName })
    : t('registry.confirmInstallTitle', { name: displayName })
  const sourceText = `${entry.source} (${entry.sourceKind})`
  const versionText = mode === 'upgrade' && entry.installedVersion ? `v${entry.installedVersion} → v${entry.version}` : `v${entry.version}`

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
        <div>
          <dt>{t('registry.metaSource')}</dt>
          <dd><TruncatedMetaValue label={t('registry.metaSource')} fullText={sourceText}>{sourceText}</TruncatedMetaValue></dd>
        </div>
        {entry.maintainer && <div>
          <dt>{t('registry.metaMaintainer')}</dt>
          <dd><TruncatedMetaValue label={t('registry.metaMaintainer')} fullText={entry.maintainer}>{entry.maintainer}</TruncatedMetaValue></dd>
        </div>}
        <div>
          <dt>{t('registry.metaVersion')}</dt>
          <dd><TruncatedMetaValue label={t('registry.metaVersion')} fullText={versionText}>{versionText}</TruncatedMetaValue></dd>
        </div>
        <div>
          <dt>{t('registry.metaReference')}</dt>
          <dd><TruncatedMetaValue label={t('registry.metaReference')} fullText={entry.installRef}><code>{entry.installRef}</code></TruncatedMetaValue></dd>
        </div>
        <div className={entry.maintainer ? 'registry-meta-wide' : undefined}>
          <dt>{t('registry.metaDestination')}</dt>
          <dd><TruncatedMetaValue label={t('registry.metaDestination')} fullText={entry.destination}><code>{entry.destination}</code></TruncatedMetaValue></dd>
        </div>
      </dl>

      {dependencies.length > 0 && (
        <div className="registry-dependency-list" role="status">
          <div className="registry-dependency-header">
            <span className="registry-dependency-title">{t('registry.depsTitle')}</span>
            <span className="control-muted registry-dependency-summary">{depSummaryParts.join(' · ')}</span>
          </div>
          {(['skill', 'mcp', 'extension'] as const).map(depKind => {
            const group = dependencies.filter(dep => dep.kind === depKind)
            if (group.length === 0) return null
            const groupKey = depKind === 'skill' ? 'registry.depsGroupSkills' : depKind === 'mcp' ? 'registry.depsGroupMcp' : 'registry.depsGroupExtensions'
            return <div key={depKind} className="registry-dependency-group">
              <strong className="registry-dependency-group-label">{t(groupKey)}</strong>
              <ul className="registry-dependency-grid">
                {group.map(dep => {
                  const key = dependencyKey(dep)
                  const selected = selections[key]
                  const effectiveStatus = selected ? 'available' : dep.status
                  const hasEnv = Boolean(dep.requiredEnv && dep.requiredEnv.length > 0)
                  const isActionable = dep.status === 'ambiguous' || dep.status === 'unresolved' || dep.status === 'conflict' || hasEnv
                  const statusTip = effectiveStatus === 'installed'
                    ? t('registry.depStatusInstalled')
                    : effectiveStatus === 'available'
                      ? t('registry.depStatusAvailable', { source: selected ? (dep.candidates?.find(c => c.installRef === selected.installRef && c.sourceId === selected.sourceId)?.source ?? t('registry.unknownSource')) : (dep.source ?? t('registry.unknownSource')) })
                      : effectiveStatus === 'ambiguous'
                        ? t('registry.depStatusAmbiguous')
                        : effectiveStatus === 'conflict'
                          ? t('registry.depStatusConflict', { source: dep.existingSource ?? t('registry.unknownSource') })
                          : t('registry.depStatusUnresolved', { reason: dep.reason ?? t('registry.unknownSource') })
                  return <li key={key} className="registry-dependency-item" data-status={effectiveStatus} data-wide={isActionable ? 'true' : undefined}>
                    <div className="registry-dependency-row">
                      <span className="registry-dep-status-icon" data-status={effectiveStatus} title={statusTip} aria-label={statusTip}>
                        {effectiveStatus === 'installed' && <CheckCircle2 size={14} aria-hidden="true" />}
                        {effectiveStatus === 'available' && <Download size={14} aria-hidden="true" />}
                        {effectiveStatus === 'ambiguous' && <AlertTriangle size={14} aria-hidden="true" />}
                        {effectiveStatus === 'unresolved' && <AlertTriangle size={14} aria-hidden="true" />}
                        {effectiveStatus === 'conflict' && <Ban size={14} aria-hidden="true" />}
                      </span>
                      <span className="registry-dependency-name" title={`${dep.name} — ${statusTip}`}>{dep.name}</span>
                      {effectiveStatus === 'available' && !isActionable && (
                        <span className="registry-dep-pill" data-status="available" title={statusTip}>{t('registry.depStatusAutoCompact')}</span>
                      )}
                      {effectiveStatus === 'ambiguous' && (
                        <span className="registry-dep-pill" data-status="ambiguous">{t('registry.depStatusAmbiguousCompact')}</span>
                      )}
                      {effectiveStatus === 'unresolved' && (
                        <span className="registry-dep-pill" data-status="unresolved">{t('registry.depStatusUnresolvedCompact')}</span>
                      )}
                      {effectiveStatus === 'conflict' && (
                        <span className="registry-dep-pill" data-status="conflict">{t('registry.depStatusConflictCompact')}</span>
                      )}
                    </div>
                    {dep.status === 'ambiguous' && <div className="registry-dependency-choice">
                      <span className="control-muted registry-dependency-detail">{t('registry.depStatusAmbiguous')}</span>
                      <Select size="sm" ariaLabel={t('registry.depChooseSource')} value={selected ? String(dep.candidates?.findIndex(candidate => candidate.installRef === selected.installRef && candidate.sourceId === selected.sourceId && candidate.sourceKind === selected.sourceKind) ?? -1) : ''}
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
                    {dep.status === 'unresolved' && (
                      <span className="control-muted registry-dependency-detail">{t('registry.depStatusUnresolved', { reason: dep.reason ?? t('registry.unknownSource') })}</span>
                    )}
                    {dep.status === 'conflict' && (
                      <span className="control-muted registry-dependency-detail">{t('registry.depStatusConflict', { source: dep.existingSource ?? t('registry.unknownSource') })}</span>
                    )}
                    {hasEnv && (
                      <span className="registry-dependency-env">{t('registry.depRequiresEnv', { vars: dep.requiredEnv!.join(', ') })}</span>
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

      <details className="surface-disclosure registry-preview-disclosure">
        <summary className="surface-disclosure-summary registry-preview-summary">
          <span className="surface-disclosure-heading">
            <span>{t('registry.previewDisclosureTitle')}</span>
            <span className="control-muted">{t('registry.previewMeta', { lines: previewMeta.lines, size: previewMeta.size })}</span>
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="surface-disclosure-body registry-preview-body">
          <pre className="skill-preview">{entry.preview}</pre>
        </div>
      </details>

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
  initialKind,
  catalogs,
  availableKinds,
  allowKindSwitch = false,
  saved,
}: {
  initialKind: RegistryResourceKind
  catalogs: Partial<Record<RegistryResourceKind, RegistryCatalogResponse>>
  availableKinds: readonly RegistryResourceKind[]
  allowKindSwitch?: boolean
  saved: (changed: boolean) => Promise<void>
}) {
  const { t } = useI18n()
  const [selectedKind, setSelectedKind] = useState<RegistryResourceKind>(initialKind)
  const [drafts, setDrafts] = useState<Partial<Record<RegistryResourceKind, { sources: RegistrySource[]; installScope: RegistryInstallScope }>>>({})
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [changed, setChanged] = useState(false)
  const [error, setError] = useState('')

  const currentCatalog = catalogs[selectedKind]
  const currentDraft = drafts[selectedKind]
  const items = currentDraft?.sources ?? currentCatalog?.sources ?? []
  const scope = currentDraft?.installScope ?? currentCatalog?.installScope ?? 'user'
  const supportsWorkspaceScope = selectedKind === 'skill' || selectedKind === 'extension'

  useEffect(() => {
    setAdding(false)
    setError('')
  }, [selectedKind])

  async function persist(nextSources: RegistrySource[], nextScope: RegistryInstallScope = scope) {
    setBusy(true)
    setError('')
    try {
      await controls.saveRegistrySources(selectedKind, nextSources, supportsWorkspaceScope ? nextScope : undefined)
      setDrafts(current => ({
        ...current,
        [selectedKind]: { sources: nextSources, installScope: nextScope },
      }))
      setChanged(true)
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

  const title = allowKindSwitch
    ? t('registry.manageAllTitle')
    : t('registry.manageTitle', { kind: t(KIND_KEYS[selectedKind].plural) })

  return <Overlay title={title} close={async () => { await saved(changed) }} busy={busy}>
    <div className="control-form">
      {allowKindSwitch && availableKinds.length > 1 && (
        <div className="control-form-field">
          <span className="control-form-label">{t('registry.resourceType')}</span>
          <Select
            ariaLabel={t('registry.resourceType')}
            value={selectedKind}
            disabled={busy}
            onChange={value => setSelectedKind(value as RegistryResourceKind)}
          >
            {availableKinds.map(kindOption => (
              <option key={kindOption} value={kindOption}>{t(KIND_KEYS[kindOption].filter)}</option>
            ))}
          </Select>
        </div>
      )}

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
          <button className="btn btn-primary btn-sm" type="button" disabled={busy} onClick={() => void saved(changed)}>
            {t('registry.done')}
          </button>
        </div>
      )}

      {error && <p role="alert" className="control-message">{error}</p>}
    </div>
  </Overlay>
}
