import { useRef, useState } from 'react'
import { Download, Eye, MessageSquare, Search } from 'lucide-react'
import type { ArtifactPreview } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText, Overlay, useLoad } from './control-ui.tsx'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

import { ArtifactContents, formatSize } from './ArtifactContents.tsx'
const downloadUrl = (id: number) => '/api/artifacts/' + id + '/download'
const PAGE_SIZE = 10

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

export function ArtifactsPage({ openSession }: { openSession: (id: number) => void }) {
  const { data, error, setError } = useLoad(controls.artifacts)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState<ArtifactPreview>()
  const [loading, setLoading] = useState(false)
  const topRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const needle = query.trim().toLowerCase()
  const visible = data?.filter(item =>
    [item.title, item.sessionTitle, item.path, item.workspaceLabel].some(value => value?.toLowerCase().includes(needle)))
  const total = visible?.length ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const startIndex = (currentPage - 1) * PAGE_SIZE
  const paged = visible?.slice(startIndex, startIndex + PAGE_SIZE)

  function goToPage(next: number) {
    const clamped = Math.max(1, Math.min(next, totalPages))
    setPage(clamped)
    scrollRef.current?.scrollTo({ top: 0 })
    topRef.current?.scrollIntoView({ block: 'start' })
  }

  async function view(id: number) {
    setError('')
    setLoading(true)
    try { setPreview(await controls.artifact(id)) }
    catch (cause) { setError(errorText(cause)) }
    finally { setLoading(false) }
  }

  return <div ref={topRef} className="control-list">
    <div className="control-heading">
      <h2>Chat deliverables</h2>
      <label className="control-search"><Search size={15} /><input aria-label="Search deliverables" placeholder="Search deliverables"
        value={query} onChange={event => { setQuery(event.target.value); setPage(1) }} /></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {total === 0 && data && <p className="control-empty">{needle ? 'No matching deliverables.' : 'No chat deliverables yet.'}</p>}
    {!!paged?.length && <>
      <div ref={scrollRef} className="collection-table-scroll" role="region" aria-label="Scroll chat deliverables" tabIndex={0}>
        <table className="table collection-table" aria-label="Chat deliverables">
          <thead><tr>
            <th scope="col">Name</th><th scope="col">Workspace</th><th scope="col">Created</th>
            <th scope="col">Size</th><th scope="col">Actions</th>
          </tr></thead>
          <tbody>{paged.map(item => <tr key={item.id}>
            <th scope="row"><span>{item.title}</span>{item.path && item.path !== item.title &&
              <p className="control-muted">{item.path}</p>}</th>
            <td>{item.workspaceLabel ?? 'Unavailable workspace'}</td>
            <td>{item.createdAt === undefined ? '—' : <time dateTime={new Date(item.createdAt).toISOString()}>
              {new Date(item.createdAt).toLocaleString()}</time>}</td>
            <td>{formatSize(item.size)}</td>
            <td><div className="control-actions collection-actions">
              <button className="btn btn-ghost icon-button" type="button" aria-label={'Preview ' + item.title}
                title="Preview" disabled={loading} onClick={() => void view(item.id)}><Eye size={15} aria-hidden="true" /></button>
              <a className="btn btn-ghost icon-button" href={downloadUrl(item.id)} download
                aria-label={'Download ' + item.title} title="Download"><Download size={15} aria-hidden="true" /></a>
              <button className="btn btn-ghost icon-button" type="button" aria-label={'Open source chat for ' + item.title}
                title="Open source chat" onClick={() => openSession(item.sessionId)}><MessageSquare size={15} aria-hidden="true" /></button>
            </div></td>
          </tr>)}</tbody>
        </table>
      </div>
      {total > PAGE_SIZE && <nav className="deliverables-pagination" aria-label="Chat deliverables pagination">
        <span className="control-muted deliverables-page-summary">
          Showing {startIndex + 1}–{Math.min(startIndex + PAGE_SIZE, total)} of {total}
        </span>
        <div className="join">
          <button type="button" className="join-item btn btn-sm" aria-label="Previous page"
            disabled={currentPage <= 1} onClick={() => goToPage(currentPage - 1)}>Previous</button>
          {pageNumbers(currentPage, totalPages).map((item, index) => item === 'ellipsis'
            ? <span key={`ellipsis-${index}`} className="join-item btn btn-sm btn-disabled" aria-hidden="true">…</span>
            : <button key={item} type="button"
              className={`join-item btn btn-sm${item === currentPage ? ' btn-active' : ''}`}
              aria-current={item === currentPage ? 'page' : undefined}
              onClick={() => goToPage(item)}>{item}</button>)}
          <button type="button" className="join-item btn btn-sm" aria-label="Next page"
            disabled={currentPage >= totalPages} onClick={() => goToPage(currentPage + 1)}>Next</button>
        </div>
      </nav>}
    </>}
    {preview && <ArtifactDialog preview={preview} close={() => setPreview(undefined)} openSession={openSession} />}
  </div>
}

export function ArtifactDialog({ preview, close, openSession }: {
  preview: ArtifactPreview; close: () => void; openSession?: (id: number) => void
}) {
  const { copy, status } = useClipboardFeedback()
  const { text } = preview

  return <Overlay title={preview.title} close={close} className="artifact-dialog">
    {preview.path && <p className="control-muted artifact-path">{preview.path} · Snapshot from the write</p>}
    {preview.kind === 'image' ? <img className="max-w-full" src={'/api/artifacts/' + preview.id + '/image'} alt={preview.title} />
      : text === undefined ? <p>Preview is unavailable for this file type. Download the file to open it locally.</p> :
      <>
        {preview.excerpt && <p className="control-muted">Showing a preview of up to 60,000 characters.</p>}
        <ArtifactContents kind={preview.kind} name={preview.path ?? preview.title} text={text} />
      </>}
    <div className="control-actions dialog-actions">
      <span role="status">{status === 'copied' ? 'Copied' : ''}</span>
      {status === 'failed' && <span role="alert">Could not copy the preview.</span>}
      {text !== undefined && <button className="btn btn-ghost" type="button" onClick={() => void copy(text)}>Copy</button>}
      <a className="btn btn-ghost" href={downloadUrl(preview.id)} download>Download</a>
      {openSession && <button className="btn btn-primary" type="button"
        onClick={() => { close(); openSession(preview.sessionId) }}>Open chat</button>}
    </div>
  </Overlay>
}
