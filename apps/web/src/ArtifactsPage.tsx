import { lazy, Suspense, useState } from 'react'
import { Download, Eye, MessageSquare, Search } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { ArtifactPreview } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText, Overlay, useLoad } from './control-ui.tsx'

const ArtifactCode = lazy(() => import('./ArtifactCode.tsx'))
const ArtifactCsv = lazy(() => import('./ArtifactCsv.tsx'))
const downloadUrl = (id: number) => '/api/artifacts/' + id + '/download'

function formatSize(size: number | undefined) {
  if (size === undefined) return '—'
  if (size < 1024) return size + ' B'
  if (size < 1024 ** 2) return (size / 1024).toFixed(1) + ' KiB'
  return (size / 1024 ** 2).toFixed(1) + ' MiB'
}

export function ArtifactsPage({ openSession }: { openSession: (id: number) => void }) {
  const { data, error, setError } = useLoad(controls.artifacts)
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState<ArtifactPreview>()
  const [loading, setLoading] = useState(false)
  const needle = query.trim().toLowerCase()
  const visible = data?.filter(item =>
    [item.title, item.sessionTitle, item.path, item.workspaceLabel].some(value => value?.toLowerCase().includes(needle)))

  async function view(id: number) {
    setError('')
    setLoading(true)
    try { setPreview(await controls.artifact(id)) }
    catch (cause) { setError(errorText(cause)) }
    finally { setLoading(false) }
  }

  return <div className="control-list">
    <div className="control-heading">
      <h2>Chat deliverables</h2>
      <label className="control-search"><Search size={15} /><input aria-label="Search deliverables" placeholder="Search deliverables"
        value={query} onChange={event => setQuery(event.target.value)} /></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {visible?.length === 0 && <p className="control-empty">{needle ? 'No matching deliverables.' : 'No chat deliverables yet.'}</p>}
    {!!visible?.length && <div className="collection-table-scroll" role="region" aria-label="Scroll chat deliverables" tabIndex={0}>
      <table className="table collection-table" aria-label="Chat deliverables">
        <thead><tr>
          <th scope="col">Name</th><th scope="col">Workspace</th><th scope="col">Created</th>
          <th scope="col">Size</th><th scope="col">Actions</th>
        </tr></thead>
        <tbody>{visible.map(item => <tr key={item.id}>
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
    </div>}
    {preview && <ArtifactDialog preview={preview} close={() => setPreview(undefined)} openSession={openSession} />}
  </div>
}

export function ArtifactDialog({ preview, close, openSession }: {
  preview: ArtifactPreview; close: () => void; openSession?: (id: number) => void
}) {
  const [copyStatus, setCopyStatus] = useState('')
  const { text } = preview
  async function copy() {
    if (text === undefined) return
    try {
      await navigator.clipboard.writeText(text)
      setCopyStatus('Copied')
    } catch { setCopyStatus('Could not copy the preview.') }
  }

  return <Overlay title={preview.title} close={close} className="artifact-dialog">
    {preview.path && <p className="control-muted artifact-path">{preview.path} · Snapshot from the write</p>}
    {text === undefined ? <p>Preview is unavailable for this file type. Download the file to open it locally.</p> :
      <>
        {preview.excerpt && <p className="control-muted">Showing a preview of up to 60,000 characters.</p>}
        <div className="artifact-content" tabIndex={0} role="region" aria-label="Preview content">
          <Suspense fallback={<p role="status">Loading preview…</p>}>
            {preview.kind === 'markdown' ? <div className="markdown">
              <Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']}>{text}</Markdown>
            </div> : preview.kind === 'code' ? <ArtifactCode name={preview.path ?? preview.title} text={text} />
              : preview.kind === 'csv' ? <ArtifactCsv text={text} />
                : <pre className="skill-preview">{text}</pre>}
          </Suspense>
        </div>
      </>}
    <div className="control-actions dialog-actions">
      <span role="status">{copyStatus}</span>
      {text !== undefined && <button className="btn btn-ghost" type="button" onClick={() => void copy()}>Copy</button>}
      <a className="btn btn-ghost" href={downloadUrl(preview.id)} download>Download</a>
      {openSession && <button className="btn btn-primary" type="button"
        onClick={() => { close(); openSession(preview.sessionId) }}>Open chat</button>}
    </div>
  </Overlay>
}
