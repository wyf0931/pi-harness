import { useCallback, useEffect, useState } from 'react'
import { AtSign, ChevronRight, Copy, File, FileCode2, FileText, Folder, FolderOpen, X } from 'lucide-react'
import type { WorkspaceFilePreview, WorkspaceTreeEntry } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { formatSize } from './ArtifactContents.tsx'
import { errorText } from './control-ui.tsx'
import { revealInFinder, useDesktopApp } from './desktop.ts'
import { useI18n } from './i18n/index.ts'
import { InteractiveCanvas } from './InteractiveCanvas.tsx'
import { MarkdownContent } from './MarkdownContent.tsx'
import { SkeletonList } from './Skeleton.tsx'
import { useToast } from './Toast.tsx'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'rs', 'go', 'java', 'kt', 'swift',
  'c', 'h', 'cpp', 'hpp', 'css', 'scss', 'json', 'yaml', 'yml', 'toml', 'sh', 'zsh', 'sql', 'html', 'htm', 'svg',
])

function fileIconFor(name: string) {
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() ?? '' : ''
  if (ext === 'md' || ext === 'markdown' || ext === 'mdx' || ext === 'txt') return FileText
  if (CODE_EXTENSIONS.has(ext)) return FileCode2
  return File
}

export function WorkspaceExplorer({
  workspaceId,
  onMention,
}: {
  workspaceId: string
  onMention?: (relPath: string) => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const desktop = useDesktopApp()
  const { copy } = useClipboardFeedback()

  const [entriesByPath, setEntriesByPath] = useState<Record<string, WorkspaceTreeEntry[]>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [loadingPaths, setLoadingPaths] = useState<Record<string, boolean>>({})
  const [rootError, setRootError] = useState('')
  const [dirErrors, setDirErrors] = useState<Record<string, string>>({})

  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [preview, setPreview] = useState<WorkspaceFilePreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState('')

  const loadDirectory = useCallback(async (relPath: string, signal?: AbortSignal) => {
    setLoadingPaths(current => ({ ...current, [relPath]: true }))
    if (!relPath) setRootError('')
    else setDirErrors(current => {
      if (!(relPath in current)) return current
      const next = { ...current }
      delete next[relPath]
      return next
    })
    try {
      const response = await api.workspaceTree(workspaceId, relPath, signal)
      if (signal?.aborted) return
      setEntriesByPath(current => ({ ...current, [relPath]: response.entries }))
    } catch (cause) {
      if (signal?.aborted) return
      const message = errorText(cause)
      if (!relPath) setRootError(message)
      else setDirErrors(current => ({ ...current, [relPath]: message }))
    } finally {
      if (!signal?.aborted) {
        setLoadingPaths(current => ({ ...current, [relPath]: false }))
      }
    }
  }, [workspaceId])

  useEffect(() => {
    const controller = new AbortController()
    setEntriesByPath({})
    setExpanded({})
    setDirErrors({})
    setSelectedPath(null)
    setPreview(null)
    setPreviewError('')
    void loadDirectory('', controller.signal)
    return () => controller.abort()
  }, [workspaceId, loadDirectory])

  useEffect(() => {
    if (!selectedPath) {
      setPreview(null)
      setPreviewError('')
      setPreviewLoading(false)
      return
    }
    const controller = new AbortController()
    setPreviewLoading(true)
    setPreviewError('')
    setPreview(null)
    api.workspaceFilePreview(workspaceId, selectedPath, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setPreview(result)
      })
      .catch(cause => {
        if (!controller.signal.aborted) setPreviewError(errorText(cause))
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreviewLoading(false)
      })
    return () => controller.abort()
  }, [workspaceId, selectedPath])

  function toggleDir(dirPath: string) {
    const isExpanded = Boolean(expanded[dirPath])
    setExpanded(current => ({ ...current, [dirPath]: !isExpanded }))
    if (!isExpanded && !(dirPath in entriesByPath) && !loadingPaths[dirPath]) {
      void loadDirectory(dirPath)
    }
  }

  async function handleCopyPath(relPath: string) {
    const ok = await copy(relPath)
    if (ok) toast.success(t('explorer.pathCopied'))
    else toast.error(t('library.copyPreviewFailed'))
  }

  async function handleOpenFolder(relPath: string) {
    try {
      await revealInFinder(await api.workspaceFileLocation(workspaceId, relPath))
    } catch (cause) {
      toast.error(errorText(cause))
    }
  }

  function handleMention(relPath: string) {
    onMention?.(relPath)
    toast.success(t('explorer.mentionedPath', { path: relPath }))
  }

  function renderEntries(dirPath: string, depth: number) {
    const items = entriesByPath[dirPath]
    const isLoading = Boolean(loadingPaths[dirPath])
    const dirError = dirErrors[dirPath]

    if (isLoading && !items) {
      return <div className="explorer-loading" style={{ paddingInlineStart: `${12 + depth * 14}px` }}>
        <SkeletonList count={depth === 0 ? 4 : 2} layout="rows" label={t('explorer.loading')} />
      </div>
    }
    if (dirError) {
      return <p className="explorer-error" role="alert" style={{ paddingInlineStart: `${12 + depth * 14}px` }}>{dirError}</p>
    }
    if (!items) return null
    if (items.length === 0) {
      return <p className="control-muted explorer-empty" style={{ paddingInlineStart: `${12 + depth * 14}px` }}>
        {t('explorer.emptyDir')}
      </p>
    }

    return (
      <ul className="explorer-tree-list" role={depth === 0 ? 'tree' : 'group'}>
        {items.map(entry => {
          const isDir = entry.kind === 'dir'
          const isOpen = isDir && Boolean(expanded[entry.path])
          const isSelected = !isDir && selectedPath === entry.path
          const FileIcon = isDir ? (isOpen ? FolderOpen : Folder) : fileIconFor(entry.name)

          return (
            <li key={entry.path} className="explorer-tree-item" role="treeitem" aria-expanded={isDir ? isOpen : undefined} aria-selected={isSelected}>
              <button
                type="button"
                className="explorer-row"
                data-kind={entry.kind}
                data-selected={isSelected ? 'true' : undefined}
                style={{ paddingInlineStart: `${8 + depth * 14}px` }}
                onClick={() => {
                  if (isDir) toggleDir(entry.path)
                  else setSelectedPath(entry.path)
                }}
              >
                <span className="explorer-chevron" data-expanded={isOpen ? 'true' : undefined} aria-hidden="true">
                  {isDir ? <ChevronRight size={13} /> : null}
                </span>
                <FileIcon className="explorer-icon" size={14} aria-hidden="true" />
                <span className="explorer-name" title={entry.path}>{entry.name}</span>
                {!isDir && entry.size !== undefined && (
                  <span className="explorer-size">{formatSize(entry.size)}</span>
                )}
              </button>
              {isDir && isOpen && renderEntries(entry.path, depth + 1)}
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <div className="explorer-panel" data-has-preview={selectedPath ? 'true' : undefined}>
      <div className="explorer-tree-pane" aria-label={t('explorer.treeAria')}>
        {rootError && <p role="alert" className="explorer-error">{rootError}</p>}
        {!rootError && renderEntries('', 0)}
      </div>

      {selectedPath && (
        <section className="explorer-preview-pane" aria-label={t('explorer.previewAria')}>
          <header className="explorer-preview-header">
            <div className="explorer-preview-title">
              <span className="explorer-preview-name" title={selectedPath}>{preview?.name ?? selectedPath.split('/').pop()}</span>
              <span className="explorer-preview-path" title={selectedPath}>{selectedPath}</span>
            </div>
            <div className="explorer-preview-actions">
              {onMention && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm explorer-mention-btn"
                  title={t('explorer.mentionFile')}
                  aria-label={t('explorer.mentionFile')}
                  onClick={() => handleMention(selectedPath)}
                >
                  <AtSign size={13} aria-hidden="true" />
                  <span>{t('explorer.mentionShort')}</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost icon-button"
                title={t('explorer.copyPath')}
                aria-label={t('explorer.copyPath')}
                onClick={() => void handleCopyPath(selectedPath)}
              >
                <Copy size={14} aria-hidden="true" />
              </button>
              {desktop && (
                <button
                  type="button"
                  className="btn btn-ghost icon-button"
                  title={t('common.openFolder')}
                  aria-label={t('common.openFolder')}
                  onClick={() => void handleOpenFolder(selectedPath)}
                >
                  <FolderOpen size={14} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost icon-button"
                title={t('explorer.closePreview')}
                aria-label={t('explorer.closePreview')}
                onClick={() => setSelectedPath(null)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          </header>

          <div className="explorer-preview-body">
            {previewLoading && <SkeletonList count={3} layout="rows" label={t('chat.filesLoadingPreview')} />}
            {previewError && <p role="alert">{previewError}</p>}
            {preview && !previewLoading && (
              <>
                {preview.truncated && (
                  <p className="control-muted explorer-truncated-note">{t('explorer.truncatedNotice')}</p>
                )}
                {preview.binary ? (
                  <p className="control-muted">{t('explorer.binaryFile', { size: formatSize(preview.size) })}</p>
                ) : preview.format === 'markdown' ? (
                  <div className="markdown explorer-markdown">
                    <MarkdownContent text={preview.content ?? ''} />
                  </div>
                ) : preview.format === 'html' || preview.format === 'svg' ? (
                  <InteractiveCanvas
                    name={preview.name}
                    format={preview.format}
                    source={preview.content ?? ''}
                    compact
                  />
                ) : (
                  <pre className="explorer-code-preview"><code>{preview.content ?? ''}</code></pre>
                )}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
