import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { ZoomIn, ZoomOut } from 'lucide-react'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

type Preview = { url: string; width: number; height: number } | { error: string }
const renderError = 'Could not render this Mermaid diagram. View the source.'
const zoomLevels = [1, 2, 5, 10, 15, 25, 33, 50, 67, 80, 100, 125, 150, 200, 250, 300]
const darkMode = matchMedia('(prefers-color-scheme: dark)')

function usesDarkMode() {
  const mode = document.documentElement.dataset.appearance
  return mode === 'dark' || (mode !== 'light' && darkMode.matches)
}

function watchDarkMode(update: () => void) {
  const observer = new MutationObserver(update)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-appearance'] })
  darkMode.addEventListener('change', update)
  return () => {
    observer.disconnect()
    darkMode.removeEventListener('change', update)
  }
}

export function MermaidBlock({ source, streaming, interrupted }: {
  source: string
  streaming: boolean
  interrupted: boolean
}) {
  const id = useId()
  const [showSource, setShowSource] = useState(false)
  const [zoomIndex, setZoomIndex] = useState(() => zoomLevels.indexOf(100))
  const zoom = zoomLevels[zoomIndex]
  const [preview, setPreview] = useState<Preview>()
  const { copy, status } = useClipboardFeedback()
  const dark = useSyncExternalStore(watchDarkMode, usesDarkMode)
  const sourceVisible = showSource || interrupted
  const wantsPreview = !sourceVisible && !streaming

  useEffect(() => {
    if (!wantsPreview) return
    const abort = new AbortController()
    let url: string | undefined
    setPreview(undefined)
    async function render() {
      try {
        const { renderMermaid } = await import('./mermaid-renderer.ts')
        const result = await renderMermaid(source, dark, abort.signal)
        if (abort.signal.aborted) return
        if ('error' in result) {
          setPreview(result)
          return
        }
        // SVG loaded as an image is inert: no scripts, navigation or external resources.
        url = URL.createObjectURL(new Blob([result.svg], { type: 'image/svg+xml' }))
        const image = new Image()
        image.src = url
        await image.decode()
        if (!abort.signal.aborted) setPreview({ url, width: result.width, height: result.height })
      } catch {
        if (!abort.signal.aborted) setPreview({ error: renderError })
      }
    }
    void render()
    return () => {
      abort.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [wantsPreview, source, dark])

  return <div role="group" aria-label="Mermaid diagram" className="min-w-0 rounded-field border border-base-300">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 px-2 py-1">
      <div className="join" role="group" aria-label="Diagram view">
        <button type="button" className={'btn btn-xs join-item ' + (!sourceVisible ? 'btn-active' : 'btn-ghost')}
          aria-pressed={!sourceVisible} aria-controls={id} disabled={interrupted} onClick={() => setShowSource(false)}>Preview</button>
        <button type="button" className={'btn btn-xs join-item ' + (sourceVisible ? 'btn-active' : 'btn-ghost')}
          aria-pressed={sourceVisible} aria-controls={id} onClick={() => setShowSource(true)}>Source</button>
      </div>
      {sourceVisible && <div className="flex items-center gap-2">
        <span role="status" className="text-xs">{status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy failed' : ''}</span>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => void copy(source)}>Copy source</button>
      </div>}
    </div>
    <div id={id}>
      {sourceVisible ? <pre className="max-h-96"><code className="language-mermaid">{source}</code></pre>
        : streaming ? <p className="px-3 py-2">Preview available after generation.</p>
        : preview && 'url' in preview ? <>
          <div id={id + '-preview'} role="region" aria-label="Diagram preview" tabIndex={0}
            className="max-h-[32rem] overflow-auto p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
            <img src={preview.url} width={Math.max(1, Math.round(preview.width * zoom / 100))}
              height={Math.max(1, Math.round(preview.height * zoom / 100))}
              alt="Mermaid diagram preview" className="max-w-none" />
          </div>
          <div role="group" aria-label="Diagram zoom" className="flex items-center justify-end gap-1 px-2 pb-1">
            <button type="button" className="btn btn-ghost btn-sm btn-square" aria-label="Zoom out" title="Zoom out"
              aria-controls={id + '-preview'} disabled={zoomIndex === 0}
              onClick={() => setZoomIndex(index => Math.max(0, index - 1))}><ZoomOut size={16} aria-hidden="true" /></button>
            <output aria-label="Zoom level" className="min-w-9 text-center text-xs tabular-nums">{zoom}%</output>
            <button type="button" className="btn btn-ghost btn-sm btn-square" aria-label="Zoom in" title="Zoom in"
              aria-controls={id + '-preview'} disabled={zoomIndex === zoomLevels.length - 1}
              onClick={() => setZoomIndex(index => Math.min(zoomLevels.length - 1, index + 1))}><ZoomIn size={16} aria-hidden="true" /></button>
          </div>
        </>
        : <p role="status" className="px-3 py-2">{preview?.error ?? 'Rendering diagram…'}</p>}
    </div>
  </div>
}
