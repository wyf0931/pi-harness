import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { ArrowLeft, ArrowUpRight, Download, Eye, File, FolderOpen } from 'lucide-react'
import type { ChatFile, ChatFilePreview, Session, SessionGitStatus } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { ArtifactContents, formatSize } from './ArtifactContents.tsx'
import { errorText } from './control-ui.tsx'
import { revealInFinder, useDesktopApp } from './desktop.ts'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Slot } from './plugins.tsx'
import { WorkspaceExplorer } from './WorkspaceExplorer.tsx'

const kindLabelKeys: Record<ChatFile['kind'], MessageKey> = {
  markdown: 'chat.fileKind.markdown',
  html: 'chat.fileKind.html',
  svg: 'chat.fileKind.svg',
  text: 'chat.fileKind.text',
  csv: 'chat.fileKind.csv',
  code: 'chat.fileKind.code',
  image: 'chat.fileKind.image',
  unsupported: 'chat.fileKind.unsupported',
}

const fileGroups: readonly { key: ChatFile['group']; labelKey: MessageKey; emptyKey: MessageKey }[] = [
  { key: 'input', labelKey: 'chat.filesInput', emptyKey: 'chat.filesNoInput' },
  { key: 'output', labelKey: 'chat.filesOutput', emptyKey: 'chat.filesNoOutput' },
] as const

const DRAWER_WIDTH_KEY = 'ohmyagent.drawer-width'
const DRAWER_DEFAULT_WIDTH = 380
const DRAWER_MIN_WIDTH = 300
const DRAWER_MAX_WIDTH = 600

function clampDrawerWidth(value: number) {
  return Math.max(DRAWER_MIN_WIDTH, Math.min(DRAWER_MAX_WIDTH, Math.round(value)))
}

function readDrawerWidth() {
  try {
    const parsed = Number(localStorage.getItem(DRAWER_WIDTH_KEY))
    return Number.isFinite(parsed) && parsed > 0 ? clampDrawerWidth(parsed) : DRAWER_DEFAULT_WIDTH
  } catch {
    return DRAWER_DEFAULT_WIDTH
  }
}

export function ChatFiles({ session, id, revision, close, showSource, developerTools, sessionWorktree, workspaceId, onMentionFile, initialTab = 'files', requestedFile, onWorktreeChanged }: {
  session: number
  id: string
  revision: string
  close: () => void
  showSource: (message: string) => Promise<void>
  developerTools?: boolean
  sessionWorktree?: Session['worktree']
  workspaceId?: string
  onMentionFile?: (relPath: string) => void
  initialTab?: 'files' | 'explorer' | 'git'
  requestedFile?: { artifactId?: number; path?: string; title?: string; nonce: number }
  onWorktreeChanged?: () => void
}) {
  const { t } = useI18n()
  const desktop = useDesktopApp()
  const panel = useRef<HTMLDialogElement>(null)
  const backButton = useRef<HTMLButtonElement>(null)
  const returnTo = useRef<string>(null)
  const [files, setFiles] = useState<ChatFile[]>()
  const [listError, setListError] = useState('')
  const [actionError, setActionError] = useState('')
  const [locating, setLocating] = useState(false)
  const [activeTab, setActiveTab] = useState<'files' | 'explorer' | 'git'>(
    initialTab === 'git' && !developerTools ? 'files' : initialTab,
  )
  const [gitStatus, setGitStatus] = useState<SessionGitStatus>()
  const [activeGroup, setActiveGroup] = useState<ChatFile['group']>(requestedFile ? 'output' : 'input')
  const [selected, setSelected] = useState<ChatFile>()
  const [preview, setPreview] = useState<ChatFilePreview>()
  const [drawerWidth, setDrawerWidth] = useState(readDrawerWidth)
  const [resizingDrawer, setResizingDrawer] = useState(false)
  const handledRequestNonce = useRef<number>(0)

  function saveDrawerWidth(width: number) {
    const clamped = clampDrawerWidth(width)
    setDrawerWidth(clamped)
    try { localStorage.setItem(DRAWER_WIDTH_KEY, String(clamped)) } catch { /* ignore */ }
  }

  function resetDrawerWidth() {
    setDrawerWidth(DRAWER_DEFAULT_WIDTH)
    try { localStorage.removeItem(DRAWER_WIDTH_KEY) } catch { /* ignore */ }
  }

  function startDrawerResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || window.innerWidth <= 960) return
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startWidth = drawerWidth
    setResizingDrawer(true)
    const onMove = (moveEvent: PointerEvent) => {
      saveDrawerWidth(startWidth + (startX - moveEvent.clientX))
    }
    const onEnd = () => {
      setResizingDrawer(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }

  function handleDrawerResizeKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowLeft') { event.preventDefault(); saveDrawerWidth(drawerWidth + 10) }
    else if (event.key === 'ArrowRight') { event.preventDefault(); saveDrawerWidth(drawerWidth - 10) }
    else if (event.key === 'Home') { event.preventDefault(); saveDrawerWidth(DRAWER_MAX_WIDTH) }
    else if (event.key === 'End') { event.preventDefault(); saveDrawerWidth(DRAWER_MIN_WIDTH) }
    else if (event.key === 'Enter' || event.key === '0') { event.preventDefault(); resetDrawerWidth() }
  }

  useEffect(() => {
    if (initialTab === 'git' && !developerTools) setActiveTab('files')
    else setActiveTab(initialTab)
  }, [developerTools, initialTab])

  useEffect(() => {
    if (!developerTools) {
      setGitStatus(undefined)
      return
    }
    const controller = new AbortController()
    api.sessionGit(session, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setGitStatus(result)
      })
      .catch(() => {
        if (!controller.signal.aborted) setGitStatus(undefined)
      })
    return () => controller.abort()
  }, [session, revision, developerTools])

  useEffect(() => {
    const dialog = panel.current
    if (!dialog) return
    const narrow = window.matchMedia('(max-width: 960px)')
    const open = () => {
      if (dialog.open) dialog.close()
      if (narrow.matches) dialog.showModal()
      else dialog.show()
      panel.current?.focus()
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
  }, [session, revision, requestedFile?.nonce])

  useEffect(() => {
    if (!requestedFile || requestedFile.nonce === handledRequestNonce.current) return
    setActiveTab('files')
    setActiveGroup('output')
    if (!files) return
    const targetId = requestedFile.artifactId !== undefined ? String(requestedFile.artifactId) : undefined
    const match = files.find(file => file.group === 'output' && (
      (targetId !== undefined && file.id === targetId)
      || (requestedFile.path !== undefined && file.path === requestedFile.path)
      || (requestedFile.title !== undefined && file.title === requestedFile.title)
    ))
    if (match) {
      handledRequestNonce.current = requestedFile.nonce
      setSelected(match)
      setPreview(undefined)
      setActionError('')
    }
  }, [files, requestedFile])

  useEffect(() => {
    if (!selected) {
      if (returnTo.current) document.getElementById(returnTo.current)?.focus({ preventScroll: true })
      return
    }
    backButton.current?.focus()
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
  const diskBacked = (file: ChatFile) => file.group === 'output' && Boolean(file.path)
  async function openFolder(file: ChatFile) {
    setActionError('')
    try { await revealInFinder(await api.chatFileLocation(session, file.id)) }
    catch (cause) { setActionError(errorText(cause)) }
  }
  const groups = fileGroups.map(group => ({ ...group, items: files?.filter(file => file.group === group.key) }))
  const showExplorerTab = Boolean(workspaceId)
  const showGitTab = Boolean(developerTools && (gitStatus?.isGitRepo || sessionWorktree))
  const effectiveTab: 'files' | 'explorer' | 'git' =
    activeTab === 'git' && showGitTab
      ? 'git'
      : activeTab === 'explorer' && showExplorerTab
        ? 'explorer'
        : 'files'
  const showModeTabs = showExplorerTab || showGitTab

  function chooseGroup(group: ChatFile['group']) {
    setActiveGroup(group)
    setActionError('')
  }

  return <dialog id={id} ref={panel} className="chat-files" aria-labelledby={id + '-title'} tabIndex={-1}
    style={{ '--drawer-width': `${drawerWidth}px` } as CSSProperties}
    data-resizing={resizingDrawer ? 'true' : undefined}
    onClick={event => { if (event.target === panel.current) close() }}
    onCancel={event => { event.preventDefault(); close() }}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close() } }}>
    <div
      className="resize-handle drawer-resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('layout.resizeDrawer')}
      aria-valuenow={drawerWidth}
      aria-valuemin={DRAWER_MIN_WIDTH}
      aria-valuemax={DRAWER_MAX_WIDTH}
      tabIndex={0}
      title={t('layout.resizeDrawer')}
      data-active={resizingDrawer ? 'true' : undefined}
      onPointerDown={startDrawerResize}
      onDoubleClick={event => { event.stopPropagation(); resetDrawerWidth() }}
      onKeyDown={handleDrawerResizeKey}
    />
    <header className="chat-files-header">
      {selected && effectiveTab === 'files' && <button ref={backButton} type="button" className="btn btn-ghost icon-button" aria-label={t('chat.filesBack')} title={t('chat.filesBack')}
        onClick={() => { setSelected(undefined); setPreview(undefined); setActionError('') }}><ArrowLeft size={17} aria-hidden="true" /></button>}
      <h2 id={id + '-title'}>
        {selected && effectiveTab === 'files'
          ? selected.title
          : effectiveTab === 'git'
            ? t('git.tabGit')
            : effectiveTab === 'explorer'
              ? t('explorer.tab')
              : t('chat.files')}
      </h2>
      {showModeTabs && !(selected && effectiveTab === 'files') && (
        <div className="app-tabs chat-drawer-mode-tabs" role="tablist" aria-label={t('git.drawerViewsAria')}>
          <button type="button" role="tab" aria-selected={effectiveTab === 'files'} onClick={() => setActiveTab('files')}>
            {t('git.tabFiles')}
          </button>
          {showExplorerTab && (
            <button type="button" role="tab" aria-selected={effectiveTab === 'explorer'} onClick={() => setActiveTab('explorer')}>
              {t('explorer.tab')}
            </button>
          )}
          {showGitTab && (
            <button type="button" role="tab" aria-selected={effectiveTab === 'git'} onClick={() => setActiveTab('git')}>
              {t('git.tabGit')}
            </button>
          )}
        </div>
      )}
    </header>
    {effectiveTab === 'git' ? (
      <Slot name="conversation.git-panel" props={{ sessionId: session, revision, initialStatus: gitStatus, onWorktreeChanged }} />
    ) : effectiveTab === 'explorer' && workspaceId ? (
      <WorkspaceExplorer workspaceId={workspaceId} onMention={onMentionFile} />
    ) : <>
    {selected && current && <div className="chat-files-body">
      {actionError && <p role="alert">{actionError}</p>}
      <div className="chat-file-preview">
        <p className="control-muted">{selected.path ? t('library.snapshotFromWrite', { path: selected.path })
          : selected.group === 'input' ? t('chat.filesUploadedCopy') : t('chat.filesSavedDeliverable')}</p>
        {!current.available && <p role="status">{t('chat.filesUnavailableNotice')}</p>}
        {preview ? <>
          {preview.excerpt && <p className="control-muted">{t('chat.filesExcerptNotice')}</p>}
          {preview.kind === 'image' && preview.image ? <img src={preview.image} alt={preview.title} />
            : preview.kind !== 'image' && preview.text !== undefined
              ? <ArtifactContents kind={preview.kind} name={preview.path ?? preview.title} text={preview.text} compact />
              : <p>{t('chat.filesPreviewUnavailable')}</p>}
        </> : !actionError && <p role="status">{t('chat.filesLoadingPreview')}</p>}
        <div className="chat-file-actions">
          {current.available && (desktop && diskBacked(current)
            ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void openFolder(current)}>
              <FolderOpen size={15} aria-hidden="true" />{t('chat.filesOpenFolderCurrent')}</button>
            : <a className="btn btn-ghost btn-sm" href={download(current)} download>
              <Download size={15} aria-hidden="true" />{selected.path ? t('chat.filesDownloadCurrent') : t('common.download')}</a>)}
          {selected.messageId && <button type="button" className="btn btn-ghost btn-sm" disabled={locating}
            onClick={() => void locate(selected)}>{t('chat.filesGoToSource')}</button>}
        </div>
      </div>
    </div>}
    <div className="app-tabs chat-files-tabs" role="tablist" aria-label={t('chat.filesGroupsAria')} hidden={Boolean(selected)}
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
        tabIndex={activeGroup === group.key ? 0 : -1}
        onClick={() => chooseGroup(group.key)}>
        {t(group.labelKey)}{group.items && <span className="chat-files-count">{group.items.length}</span>}
      </button>)}
    </div>
    {groups.map(({ key, emptyKey, items }) => <section key={key} className="chat-files-body chat-file-group" role="tabpanel"
      id={id + '-' + key + '-panel'} aria-labelledby={id + '-' + key + '-tab'} tabIndex={0}
      hidden={Boolean(selected) || activeGroup !== key}>
      {actionError && <p role="alert">{actionError}</p>}
      {listError && <p role="alert">{listError}</p>}
      {!items && !listError && <p role="status">{t('chat.filesLoading')}</p>}
      {items && (items.length ? <ul>{items.map(file => <li key={file.id} className="chat-file-row">
        <File className="chat-file-icon" size={17} aria-hidden="true" />
        <div className="chat-file-details">
          <span className="chat-file-name" title={file.title}>{file.title}</span>
          <span className="chat-file-meta">{t(kindLabelKeys[file.kind])}{file.size !== undefined && ' · ' + formatSize(file.size)}</span>
          {file.path && file.path !== file.title && <span className="chat-file-meta chat-file-path">{file.path}</span>}
          {!file.available && <span className="chat-file-meta">{t('chat.filesCurrentUnavailable')}</span>}
          {file.kind === 'unsupported' && <span className="chat-file-meta">{t('chat.filesPreviewUnavailableShort')}</span>}
        </div>
        <div className="chat-file-actions">
          <button type="button" className="btn btn-ghost icon-button"
            title={file.kind === 'unsupported' ? t('chat.filesDetails') : t('common.preview')} id={id + '-' + file.id}
            aria-label={file.kind === 'unsupported' ? t('chat.filesDetailsAria', { title: file.title }) : t('library.previewAria', { title: file.title })} onClick={event => {
              returnTo.current = event.currentTarget.id
              setActionError('')
              setSelected(file)
            }}><Eye size={16} aria-hidden="true" /></button>
          {file.available && (desktop && diskBacked(file)
            ? <button type="button" className="btn btn-ghost icon-button" aria-label={t('library.openFolderAria', { title: file.title })}
              title={t('chat.filesOpenFolderCurrent')} onClick={() => void openFolder(file)}><FolderOpen size={16} aria-hidden="true" /></button>
            : <a href={download(file)} download className="btn btn-ghost icon-button"
              aria-label={t('library.downloadAria', { title: file.title })} title={file.path ? t('chat.filesDownloadCurrent') : t('common.download')}><Download size={16} aria-hidden="true" /></a>)}
          {file.messageId && <button type="button" className="btn btn-ghost icon-button" title={t('chat.filesGoToSource')}
            disabled={locating} aria-label={t('chat.filesGoToSourceAria', { title: file.title })}
            onClick={() => void locate(file)}><ArrowUpRight size={16} aria-hidden="true" /></button>}
        </div>
      </li>)}</ul> : <p className="control-muted">{t(emptyKey)}</p>)}
    </section>)}
    </>}
  </dialog>
}
