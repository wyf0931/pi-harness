import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpRight, Download, Eye, File, X } from 'lucide-react'
import type { ChatFile, ChatFilePreview } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { ArtifactContents, formatSize } from './ArtifactContents.tsx'
import { errorText } from './control-ui.tsx'

const kindLabels: Record<ChatFile['kind'], string> = {
  markdown: 'Markdown', text: 'Text', csv: 'CSV', code: 'Code', image: 'Image', unsupported: 'File',
}
const fileGroups = [
  { key: 'input', label: 'Input', empty: 'No uploaded files yet.' },
  { key: 'output', label: 'Output', empty: 'No deliverables yet.' },
] as const

export function ChatFiles({ session, id, revision, close, showSource }: {
  session: number
  id: string
  revision: string
  close: () => void
  showSource: (message: string) => Promise<void>
}) {
  const panel = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const returnTo = useRef<string>(null)
  const [files, setFiles] = useState<ChatFile[]>()
  const [listError, setListError] = useState('')
  const [actionError, setActionError] = useState('')
  const [locating, setLocating] = useState(false)
  const [activeGroup, setActiveGroup] = useState<ChatFile['group']>('input')
  const [selected, setSelected] = useState<ChatFile>()
  const [preview, setPreview] = useState<ChatFilePreview>()

  useEffect(() => {
    const dialog = panel.current
    if (!dialog) return
    const narrow = window.matchMedia('(max-width: 960px)')
    const open = () => {
      if (dialog.open) dialog.close()
      if (narrow.matches) dialog.showModal()
      else dialog.show()
      closeButton.current?.focus()
    }
    open()
    narrow.addEventListener('change', open)
    return () => {
      narrow.removeEventListener('change', open)
      if (dialog.open) dialog.close()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let refreshing = false
    const load = async () => {
      if (refreshing) return
      refreshing = true
      try {
        const items = await api.chatFiles(session, controller.signal)
        if (!controller.signal.aborted) { setFiles(items); setListError('') }
      } catch (cause) {
        if (!controller.signal.aborted) setListError(errorText(cause))
      } finally { refreshing = false }
    }
    void load()
    const timer = window.setInterval(() => void load(), 5000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [session, revision])

  useEffect(() => {
    if (!selected) {
      if (returnTo.current) document.getElementById(returnTo.current)?.focus({ preventScroll: true })
      return
    }
    const controller = new AbortController()
    api.chatFile(session, selected.id, controller.signal).then(value => {
      if (!controller.signal.aborted) setPreview(value)
    }).catch(cause => {
      if (!controller.signal.aborted) setActionError(errorText(cause))
    })
    return () => controller.abort()
  }, [session, selected])

  async function locate(file: ChatFile) {
    if (!file.messageId) return
    setLocating(true)
    setActionError('')
    try { await showSource(file.messageId) }
    catch (cause) { setActionError(errorText(cause)) }
    finally { setLocating(false) }
  }

  const current = selected && (files?.find(file => file.id === selected.id) ?? preview ?? selected)
  const download = (file: ChatFile) => api.chatFileDownload(session, file.id)
  const groups = fileGroups.map(group => ({ ...group, items: files?.filter(file => file.group === group.key) }))

  function chooseGroup(group: ChatFile['group']) {
    setActiveGroup(group)
    setActionError('')
  }

  return <dialog id={id} ref={panel} className="chat-files" aria-labelledby={id + '-title'}
    onCancel={event => { event.preventDefault(); close() }}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close() } }}>
    <header className="chat-files-header">
      {selected && <button type="button" className="btn btn-ghost icon-button" aria-label="Back to chat files" title="Back to chat files"
        onClick={() => { setSelected(undefined); setPreview(undefined); setActionError('') }}><ArrowLeft size={17} aria-hidden="true" /></button>}
      <h2 id={id + '-title'}>{selected ? selected.title : 'Chat files'}</h2>
      <button ref={closeButton} type="button" className="btn btn-ghost icon-button" aria-label="Close chat files" title="Close chat files"
        onClick={close}><X size={18} aria-hidden="true" /></button>
    </header>
    {selected && current && <div className="chat-files-body">
      {actionError && <p role="alert">{actionError}</p>}
      <div className="chat-file-preview">
        <p className="control-muted">{selected.path ? selected.path + ' · Snapshot from the write'
          : selected.group === 'input' ? 'Uploaded copy' : 'Saved deliverable'}</p>
        {!current.available && <p role="status">The current file is unavailable. It may have been moved or deleted.</p>}
        {preview ? <>
          {preview.excerpt && <p className="control-muted">Showing the first 60,000 characters.</p>}
          {preview.kind === 'image' && preview.image ? <img src={preview.image} alt={preview.title} />
            : preview.kind !== 'image' && preview.text !== undefined
              ? <ArtifactContents kind={preview.kind} name={preview.path ?? preview.title} text={preview.text} />
              : <p>Preview is unavailable for this file type.</p>}
        </> : !actionError && <p role="status">Loading preview…</p>}
        <div className="chat-file-actions">
          {current.available && <a className="btn btn-ghost btn-sm" href={download(current)} download>
            <Download size={15} aria-hidden="true" />{selected.path ? 'Download current file' : 'Download'}</a>}
          {selected.messageId && <button type="button" className="btn btn-ghost btn-sm" disabled={locating}
            onClick={() => void locate(selected)}>Go to source</button>}
        </div>
      </div>
    </div>}
    <div className="tabs tabs-border chat-files-tabs" role="tablist" aria-label="File groups" hidden={Boolean(selected)}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const next = event.key === 'Home' ? 'input' : event.key === 'End' ? 'output'
          : activeGroup === 'input' ? 'output' : 'input'
        chooseGroup(next)
        document.getElementById(id + '-' + next + '-tab')?.focus()
      }}>
      {groups.map(group => <button key={group.key} type="button" role="tab" id={id + '-' + group.key + '-tab'}
        aria-controls={id + '-' + group.key + '-panel'} aria-selected={activeGroup === group.key}
        tabIndex={activeGroup === group.key ? 0 : -1} className={activeGroup === group.key ? 'tab tab-active' : 'tab'}
        onClick={() => chooseGroup(group.key)}>
        {group.label}{group.items && <span className="chat-files-count">{group.items.length}</span>}
      </button>)}
    </div>
    {groups.map(({ key, empty, items }) => <section key={key} className="chat-files-body chat-file-group" role="tabpanel"
      id={id + '-' + key + '-panel'} aria-labelledby={id + '-' + key + '-tab'} tabIndex={0}
      hidden={Boolean(selected) || activeGroup !== key}>
      {actionError && <p role="alert">{actionError}</p>}
      {listError && <p role="alert">{listError}</p>}
      {!items && !listError && <p role="status">Loading chat files…</p>}
      {items && (items.length ? <ul>{items.map(file => <li key={file.id} className="chat-file-row">
        <File className="chat-file-icon" size={17} aria-hidden="true" />
        <div className="chat-file-details">
          <span className="chat-file-name" title={file.title}>{file.title}</span>
          <span className="chat-file-meta">{kindLabels[file.kind]}{file.size !== undefined && ' · ' + formatSize(file.size)}</span>
          {file.path && file.path !== file.title && <span className="chat-file-meta">{file.path}</span>}
          {!file.available && <span className="chat-file-meta">Current file unavailable</span>}
          {file.kind === 'unsupported' && <span className="chat-file-meta">Preview unavailable</span>}
        </div>
        <div className="chat-file-actions">
          <button type="button" className="btn btn-ghost icon-button"
            title={file.kind === 'unsupported' ? 'File details' : 'Preview'} id={id + '-' + file.id}
            aria-label={(file.kind === 'unsupported' ? 'File details for ' : 'Preview ') + file.title} onClick={event => {
              returnTo.current = event.currentTarget.id
              setActionError('')
              setSelected(file)
              closeButton.current?.focus()
            }}><Eye size={16} aria-hidden="true" /></button>
          {file.available && <a href={download(file)} download className="btn btn-ghost icon-button"
            aria-label={'Download ' + file.title} title={file.path ? 'Download current file' : 'Download'}><Download size={16} aria-hidden="true" /></a>}
          {file.messageId && <button type="button" className="btn btn-ghost icon-button" title="Go to source"
            disabled={locating} aria-label={'Go to source for ' + file.title}
            onClick={() => void locate(file)}><ArrowUpRight size={16} aria-hidden="true" /></button>}
        </div>
      </li>)}</ul> : <p className="control-muted">{empty}</p>)}
    </section>)}
  </dialog>
}
