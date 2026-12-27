import { useEffect, useRef, useState } from 'react'
import { Download, Eye, FileText, Folder, FolderOpen, MessageSquare, MessageSquarePlus, Search } from 'lucide-react'
import type { ArtifactPreview, ArtifactSummary, Workspace } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { revealInFinder, useDesktopApp } from './desktop.ts'
import { errorText, Overlay, useLoad } from './control-ui.tsx'
import { EmptyState } from './EmptyState.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { SelectMenu } from './SelectMenu.tsx'
import { SkeletonList } from './Skeleton.tsx'
import { useToast } from './Toast.tsx'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

import { ArtifactContents, formatSize } from './ArtifactContents.tsx'
const downloadUrl = (id: number) => '/api/artifacts/' + id + '/download'
const PAGE_SIZE = 10

type LibraryKindFilter = 'all' | 'docs' | 'code' | 'media'
const LIBRARY_KIND_FILTERS: readonly { id: LibraryKindFilter; labelKey: MessageKey }[] = [
  { id: 'all', labelKey: 'library.filterAll' },
  { id: 'docs', labelKey: 'library.filterDocs' },
  { id: 'code', labelKey: 'library.filterCode' },
  { id: 'media', labelKey: 'library.filterMedia' },
] as const

function matchesLibraryKind(item: ArtifactSummary, kind: LibraryKindFilter): boolean {
  if (kind === 'all') return true
  if (kind === 'code') return item.kind === 'code'
  if (kind === 'media') return item.kind === 'image'
  return item.kind !== 'code' && item.kind !== 'image'
}

function pageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1)
  const pages = new Set([1, total, current - 1, current, current + 1].filter(n => n >= 1 && n <= total))
  const sorted = [...pages].sort((a, b) => a - b)
  const items: Array<number | 'ellipsis'> = []
  for (const [index, value] of sorted.entries()) {
    if (index > 0 && value - sorted[index - 1] > 1) items.push('ellipsis')
    items.push(value)
  }
  return items
}

function readLibraryFilters() {
  const params = new URLSearchParams(location.search)
  const page = Number(params.get('libraryPage'))
  const rawKind = params.get('libraryKind')
  const kind: LibraryKindFilter = rawKind === 'docs' || rawKind === 'code' || rawKind === 'media' ? rawKind : 'all'
  return {
    workspace: params.get('workspace') ?? '',
    query: params.get('libraryQuery') ?? '',
    kind,
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  }
}

function writeLibraryFilters(filters: ReturnType<typeof readLibraryFilters>) {
  const url = new URL(location.href)
  for (const [key, value] of Object.entries({
    workspace: filters.workspace,
    libraryQuery: filters.query,
    libraryKind: filters.kind === 'all' ? '' : filters.kind,
    libraryPage: filters.page > 1 ? String(filters.page) : '',
  })) {
    if (value) url.searchParams.set(key, value)
    else url.searchParams.delete(key)
  }
  if (url.href !== location.href) history.replaceState(history.state, '', url)
}

export function ArtifactsPage({ openSession, workspaces, startChat }: { openSession: (id: number) => void; workspaces: Workspace[]; startChat?: () => void }) {
  const { t, formatDateTime } = useI18n()
  const desktop = useDesktopApp()
  const { data, error, setError } = useLoad(controls.artifacts)
  const [filters, setFilters] = useState(readLibraryFilters)
  const [missingWorkspaceNotice, setMissingWorkspaceNotice] = useState(false)
  const { query, kind, page } = filters
  const missingWorkspace = !!filters.workspace && !workspaces.some(item => item.id === filters.workspace)
  const workspace = missingWorkspace ? '' : filters.workspace
  const [preview, setPreview] = useState<ArtifactPreview>()
  const [loading, setLoading] = useState(false)
  const topRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const needle = query.trim().toLowerCase()
  const scoped = workspace ? data?.filter(item => item.workspace === workspace) : data
  const byKind = scoped?.filter(item => matchesLibraryKind(item, kind))
  const visible = byKind?.filter(item =>
    [item.title, item.sessionTitle, item.path, item.workspaceLabel].some(value => value?.toLowerCase().includes(needle)))
  const total = visible?.length ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const currentPage = Math.min(missingWorkspace ? 1 : page, totalPages)
  const startIndex = (currentPage - 1) * PAGE_SIZE
  const paged = visible?.slice(startIndex, startIndex + PAGE_SIZE)

  useEffect(() => {
    function sync() {
      setFilters(readLibraryFilters())
      setMissingWorkspaceNotice(false)
    }
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  useEffect(() => {
    if (!missingWorkspace) return
    const fallback = { workspace: '', query, kind, page: 1 }
    writeLibraryFilters(fallback)
    setFilters(fallback)
    setMissingWorkspaceNotice(true)
  }, [missingWorkspace, query, kind])

  function updateFilters(next: typeof filters) {
    writeLibraryFilters(next)
    setFilters(next)
    scrollRef.current?.scrollTo({ top: 0 })
    topRef.current?.scrollIntoView({ block: 'start' })
  }

  function goToPage(next: number) {
    updateFilters({ ...filters, page: Math.max(1, Math.min(next, totalPages)) })
  }

  async function view(id: number) {
    setError('')
    setLoading(true)
    try { setPreview(await controls.artifact(id)) }
    catch (cause) { setError(errorText(cause)) }
    finally { setLoading(false) }
  }

  async function openFolder(id: number) {
    setError('')
    try { await revealInFinder(await controls.artifactLocation(id)) }
    catch (cause) { setError(errorText(cause)) }
  }

  return <div ref={topRef} className="control-list">
    <div className="control-heading library-heading">
      <h2>{t('library.heading')}</h2>
      <div className="library-filters">
        <div className="trace-filter-group library-kind-filter" role="group" aria-label={t('library.filterGroupAria')}>
          {LIBRARY_KIND_FILTERS.map(option => {
            const count = scoped ? scoped.filter(item => matchesLibraryKind(item, option.id)).length : 0
            return <button key={option.id} type="button" className="trace-filter-btn"
              data-active={kind === option.id} aria-pressed={kind === option.id}
              onClick={() => updateFilters({ ...filters, kind: option.id, page: 1 })}>
              {t(option.labelKey)}{scoped ? ` (${count})` : ''}
            </button>
          })}
        </div>
        <label className="control-search"><Search size={15} aria-hidden="true" /><input
          aria-label={t('library.searchPlaceholder')} placeholder={t('library.searchPlaceholder')}
          value={query} onChange={event => updateFilters({ ...filters, query: event.target.value, page: 1 })} /></label>
        <SelectMenu ariaLabel={t('sidebar.workspaceLabel')} icon={<Folder size={15} aria-hidden="true" />}
          value={workspace} groups={[{ options: [{ value: '', label: t('library.allWorkspaces') },
            ...workspaces.map(item => ({ value: item.id, label: item.label }))] }]}
          onSelect={value => {
            setMissingWorkspaceNotice(false)
            updateFilters({ ...filters, workspace: value, page: 1 })
          }} />
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <SkeletonList count={4} layout="rows" label={t('common.loading')} />}
    {(missingWorkspace || missingWorkspaceNotice) && <p role="status" className="control-muted">{t('library.workspaceRemoved')}</p>}
    {total === 0 && data && ((workspace || needle || kind !== 'all')
      ? <EmptyState
        icon={<Search size={20} />}
        title={workspace && !scoped?.length ? t('library.emptyWorkspace') : t('library.emptySearch')}
        description={t('empty.libraryDesc')}
        primaryAction={{
          label: t('empty.clearFilters'),
          variant: 'secondary',
          onClick: () => updateFilters({ workspace: '', query: '', kind: 'all', page: 1 }),
        }}
      />
      : <EmptyState
        icon={<FileText size={22} />}
        title={t('empty.libraryTitle')}
        description={t('empty.libraryDesc')}
        primaryAction={startChat ? {
          label: t('empty.startChat'),
          icon: <MessageSquarePlus size={15} aria-hidden="true" />,
          onClick: startChat,
        } : undefined}
      />)}
    {!!paged?.length && <>
      <div ref={scrollRef} className="collection-table-scroll" role="region" aria-label={t('library.scrollAria')} tabIndex={0}>
        <table className="table collection-table" aria-label={t('library.heading')}>
          <thead><tr>
            <th scope="col">{t('common.name')}</th><th scope="col">{t('sidebar.workspaceLabel')}</th><th scope="col">{t('library.colCreated')}</th>
            <th scope="col">{t('library.colSize')}</th><th scope="col">{t('common.actions')}</th>
          </tr></thead>
          <tbody>{paged.map(item => <tr key={item.id}>
            <th scope="row"><span>{item.title}</span>{item.path && item.path !== item.title &&
              <p className="control-muted">{item.path}</p>}</th>
            <td>{item.workspaceLabel ?? t('sidebar.unavailableWorkspace')}</td>
            <td>{item.createdAt === undefined ? '—' : <time dateTime={new Date(item.createdAt).toISOString()}>
              {formatDateTime(item.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}</time>}</td>
            <td>{formatSize(item.size)}</td>
            <td><div className="control-actions collection-actions">
              <button className="btn btn-ghost icon-button" type="button" aria-label={t('library.previewAria', { title: item.title })}
                title={t('common.preview')} disabled={loading} onClick={() => void view(item.id)}><Eye size={15} aria-hidden="true" /></button>
              {desktop && item.source === 'file' && item.path
                ? <button className="btn btn-ghost icon-button" type="button" aria-label={t('library.openFolderAria', { title: item.title })}
                  title={t('common.openFolder')} onClick={() => void openFolder(item.id)}><FolderOpen size={15} aria-hidden="true" /></button>
                : <a className="btn btn-ghost icon-button" href={downloadUrl(item.id)} download
                  aria-label={t('library.downloadAria', { title: item.title })} title={t('common.download')}><Download size={15} aria-hidden="true" /></a>}
              <button className="btn btn-ghost icon-button" type="button" aria-label={t('library.openSourceChatAria', { title: item.title })}
                title={t('library.openSourceChat')} onClick={() => openSession(item.sessionId)}><MessageSquare size={15} aria-hidden="true" /></button>
            </div></td>
          </tr>)}</tbody>
        </table>
      </div>
      {total > PAGE_SIZE && <nav className="deliverables-pagination" aria-label={t('library.paginationAria')}>
        <span className="control-muted deliverables-page-summary">
          {t('library.showingRange', { start: startIndex + 1, end: Math.min(startIndex + PAGE_SIZE, total), total })}
        </span>
        <div className="join">
          <button type="button" className="join-item btn btn-sm" aria-label={t('library.previousPageAria')}
            disabled={currentPage <= 1} onClick={() => goToPage(currentPage - 1)}>{t('library.previous')}</button>
          {pageNumbers(currentPage, totalPages).map((item, index) => item === 'ellipsis'
            ? <span key={`ellipsis-${index}`} className="join-item btn btn-sm btn-disabled" aria-hidden="true">…</span>
            : <button key={item} type="button"
              className={`join-item btn btn-sm${item === currentPage ? ' btn-active' : ''}`}
              aria-current={item === currentPage ? 'page' : undefined}
              onClick={() => goToPage(item)}>{item}</button>)}
          <button type="button" className="join-item btn btn-sm" aria-label={t('library.nextPageAria')}
            disabled={currentPage >= totalPages} onClick={() => goToPage(currentPage + 1)}>{t('library.next')}</button>
        </div>
      </nav>}
    </>}
    {preview && <ArtifactDialog preview={preview} close={() => setPreview(undefined)} openSession={openSession} />}
  </div>
}

export function ArtifactDialog({ preview, close, openSession }: {
  preview: ArtifactPreview; close: () => void; openSession?: (id: number) => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const desktop = useDesktopApp()
  const { copy, status } = useClipboardFeedback()
  const [actionError, setActionError] = useState('')
  const { text } = preview
  const openFolder = async () => {
    setActionError('')
    try { await revealInFinder(await controls.artifactLocation(preview.id)) }
    catch (cause) { setActionError(errorText(cause)) }
  }

  return <Overlay title={preview.title} close={close} className="artifact-dialog">
    {preview.path && <p className="control-muted artifact-path">{t('library.snapshotFromWrite', { path: preview.path })}</p>}
    {preview.kind === 'image' ? <img className="max-w-full" src={'/api/artifacts/' + preview.id + '/image'} alt={preview.title} />
      : text === undefined ? <p>{t('library.previewUnavailable')}</p> :
      <>
        {preview.excerpt && <p className="control-muted">{t('library.previewExcerpt')}</p>}
        <ArtifactContents kind={preview.kind} name={preview.path ?? preview.title} text={text} />
      </>}
    <div className="control-actions dialog-actions">
      <span role="status">{status === 'copied' ? t('common.copied') : ''}</span>
      {status === 'failed' && <span role="alert">{t('library.copyPreviewFailed')}</span>}
      {actionError && <span role="alert">{actionError}</span>}
      {text !== undefined && <button className="btn btn-ghost" type="button" onClick={async () => {
        const ok = await copy(text)
        if (ok) toast.success(t('common.copied'))
        else toast.error(t('library.copyPreviewFailed'))
      }}>{t('common.copy')}</button>}
      {desktop && preview.source === 'file' && preview.path
        ? <button className="btn btn-ghost" type="button" onClick={() => void openFolder()}>
          <FolderOpen size={15} aria-hidden="true" />{t('common.openFolder')}</button>
        : <a className="btn btn-ghost" href={downloadUrl(preview.id)} download>{t('common.download')}</a>}
      {openSession && <button className="btn btn-primary" type="button"
        onClick={() => { close(); openSession(preview.sessionId) }}>{t('library.openChat')}</button>}
    </div>
  </Overlay>
}
