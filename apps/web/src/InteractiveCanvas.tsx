import { lazy, Suspense, useMemo, useState } from 'react'
import { Check, Copy, Download, Maximize2, Monitor, Smartphone } from 'lucide-react'
import { Overlay } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { useToast } from './Toast.tsx'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

const ArtifactCode = lazy(() => import('./ArtifactCode.tsx'))

export const STRICT_CANVAS_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"

export function buildSandboxedCanvasSrcDoc(source: string, format: 'html' | 'svg'): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${STRICT_CANVAS_CSP}">`
  if (format === 'svg') {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${cspMeta}
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 16px;
    min-height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
  }
  svg {
    max-width: 100%;
    max-height: 100%;
    height: auto;
    display: block;
  }
</style>
</head>
<body>${source}</body>
</html>`
  }

  const sanitized = source.replace(
    /<meta\b[^>]*http-equiv\s*=\s*(?:"content-security-policy"|'content-security-policy'|content-security-policy)[^>]*>/gi,
    '',
  )
  if (/<head\b[^>]*>/i.test(sanitized)) {
    return sanitized.replace(/<head\b[^>]*>/i, match => `${match}\n${cspMeta}`)
  }
  if (/^\s*<!doctype\b[^>]*>/i.test(sanitized)) {
    return sanitized.replace(/^\s*<!doctype\b[^>]*>/i, match => `${match}\n${cspMeta}`)
  }
  return `${cspMeta}\n${sanitized}`
}

function downloadFileName(name: string, format: 'html' | 'svg'): string {
  const trimmed = name.trim() || (format === 'svg' ? 'diagram.svg' : 'preview.html')
  const base = trimmed.split('/').pop() || trimmed
  if (format === 'svg') return /\.svg$/i.test(base) ? base : `${base}.svg`
  return /\.html?$/i.test(base) ? base : `${base}.html`
}

export function InteractiveCanvas({
  name,
  format,
  source,
  compact = false,
  inFullscreen = false,
  initialMode = 'preview',
}: {
  name: string
  format: 'html' | 'svg'
  source: string
  compact?: boolean
  inFullscreen?: boolean
  initialMode?: 'preview' | 'source'
}) {
  const { t } = useI18n()
  const toast = useToast()
  const { copy, status } = useClipboardFeedback()
  const [mode, setMode] = useState<'preview' | 'source'>(initialMode)
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop')
  const [fullscreen, setFullscreen] = useState(false)
  const srcDoc = useMemo(() => buildSandboxedCanvasSrcDoc(source, format), [source, format])
  const copied = status === 'copied'

  async function handleCopy() {
    const ok = await copy(source)
    if (ok) toast.success(t('canvas.sourceCopied'))
    else toast.error(t('library.copyPreviewFailed'))
  }

  function handleDownload() {
    const mime = format === 'svg' ? 'image/svg+xml;charset=utf-8' : 'text/html;charset=utf-8'
    const blob = new Blob([source], { type: mime })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = downloadFileName(name, format)
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const canvasBody = (
    <div
      className={`artifact-html interactive-canvas${compact ? ' interactive-canvas--compact' : ''}${inFullscreen ? ' interactive-canvas--fullscreen' : ''}`}
      data-viewport={viewport}
      data-format={format}
    >
      <div className="artifact-html-toolbar interactive-canvas-toolbar">
        <div className="join interactive-canvas-mode" role="tablist" aria-label={t('library.htmlViewModeAria')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'preview'}
            className={`join-item btn btn-sm${mode === 'preview' ? ' btn-active' : ''}`}
            onClick={() => setMode('preview')}
          >
            {t('library.htmlPreviewTab')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'source'}
            className={`join-item btn btn-sm${mode === 'source' ? ' btn-active' : ''}`}
            onClick={() => setMode('source')}
          >
            {t('library.htmlSourceTab')}
          </button>
        </div>

        <div className="interactive-canvas-controls">
          {mode === 'preview' && (
            <div className="join interactive-canvas-viewport" role="group" aria-label={t('canvas.viewportAria')}>
              <button
                type="button"
                className={`join-item btn btn-sm${viewport === 'desktop' ? ' btn-active' : ''}`}
                aria-pressed={viewport === 'desktop'}
                aria-label={t('canvas.viewportDesktop')}
                title={t('canvas.viewportDesktop')}
                onClick={() => setViewport('desktop')}
              >
                <Monitor size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`join-item btn btn-sm${viewport === 'mobile' ? ' btn-active' : ''}`}
                aria-pressed={viewport === 'mobile'}
                aria-label={t('canvas.viewportMobile')}
                title={t('canvas.viewportMobile')}
                onClick={() => setViewport('mobile')}
              >
                <Smartphone size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          <button
            type="button"
            className="btn btn-ghost icon-button interactive-canvas-action"
            aria-label={copied ? t('canvas.sourceCopied') : t('canvas.copySource')}
            title={copied ? t('canvas.sourceCopied') : t('canvas.copySource')}
            onClick={() => void handleCopy()}
          >
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="btn btn-ghost icon-button interactive-canvas-action"
            aria-label={t('canvas.downloadSource')}
            title={t('canvas.downloadSource')}
            onClick={handleDownload}
          >
            <Download size={14} aria-hidden="true" />
          </button>

          {!inFullscreen && (
            <button
              type="button"
              className="btn btn-ghost icon-button interactive-canvas-action"
              aria-label={t('canvas.fullscreen')}
              title={t('canvas.fullscreen')}
              onClick={() => setFullscreen(true)}
            >
              <Maximize2 size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {!compact && <span className="control-muted artifact-html-note">{t('library.htmlSandboxNotice')}</span>}

      {mode === 'preview' ? (
        <div className="interactive-canvas-stage" data-viewport={viewport}>
          <iframe
            className="artifact-html-frame interactive-canvas-frame"
            title={t('library.htmlFrameTitle', { name })}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
          />
        </div>
      ) : (
        <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
          <ArtifactCode name={downloadFileName(name, format)} text={source} />
        </Suspense>
      )}
    </div>
  )

  return (
    <>
      {canvasBody}
      {fullscreen && !inFullscreen && (
        <Overlay
          title={name}
          close={() => setFullscreen(false)}
          className="interactive-canvas-fullscreen-dialog"
        >
          <InteractiveCanvas
            name={name}
            format={format}
            source={source}
            inFullscreen
            initialMode={mode}
          />
        </Overlay>
      )}
    </>
  )
}
