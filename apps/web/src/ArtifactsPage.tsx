import { useState } from 'react'
import { FileText, Search } from 'lucide-react'
import type { ArtifactPreview } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText, Overlay, useLoad } from './control-ui.tsx'

const sources = { text: 'Text deliverable', team: 'Team handoff', file: 'Workspace file' }

export function ArtifactsPage({ openSession }: { openSession: (id: number) => void }) {
  const { data, error, setError } = useLoad(controls.artifacts)
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState<ArtifactPreview>()
  const needle = query.trim().toLowerCase()
  const visible = data?.filter(item => [item.title, item.sessionTitle, item.path].some(value => value?.toLowerCase().includes(needle)))
  return <div className="control-list">
    <div className="control-heading">
      <h2>Chat deliverables</h2>
      <label className="control-search"><Search size={15} /><input aria-label="Search deliverables" placeholder="Search deliverables"
        value={query} onChange={event => setQuery(event.target.value)} /></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {visible?.length === 0 && <p className="control-empty">{needle ? 'No matching deliverables.' : 'No chat deliverables yet.'}</p>}
    {visible?.map(item => <article className="control-card control-row" key={item.id}>
      <FileText size={17} aria-hidden="true" />
      <div className="grow">
        <h3>{item.title}</h3><p className="control-muted">{sources[item.source]} · {item.sessionTitle}</p>
      </div>
      <div className="control-actions control-card-actions">
        <button className="btn btn-ghost" type="button" onClick={async () => {
          setError('')
          try { setPreview(await controls.artifact(item.id)) } catch (cause) { setError(errorText(cause)) }
        }}>Preview<span className="sr-only"> {item.title}</span></button>
        <button className="btn btn-ghost" type="button" onClick={() => openSession(item.sessionId)}>Open chat</button>
      </div>
    </article>)}
    {preview && <ArtifactDialog preview={preview} close={() => setPreview(undefined)} openSession={openSession} />}
  </div>
}

export function ArtifactDialog({ preview, close, openSession }: {
  preview: ArtifactPreview; close: () => void; openSession?: (id: number) => void
}) {
  return <Overlay title={preview.title} close={close}>
    {preview.path && <p className="control-muted">{preview.path} · Snapshot from the write</p>}
    {preview.excerpt && <p className="control-muted">This preview contains the first 60,000 characters.</p>}
    <pre className="skill-preview">{preview.text}</pre>
    {openSession && <div className="control-actions dialog-actions"><button className="btn btn-primary" type="button"
      onClick={() => openSession(preview.sessionId)}>Open chat</button></div>}
  </Overlay>
}
