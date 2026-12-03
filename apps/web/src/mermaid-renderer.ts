import mermaidAsset from '@mermaid-js/tiny/dist/mermaid.tiny.js?url'
import frameScript from './mermaid-frame.js?raw'

type Preview = { svg: string; width: number; height: number } | { error: string }

let renderer: ReturnType<typeof createRenderer> | undefined
let queue: Promise<unknown> = Promise.resolve()

function createRenderer() {
  const frame = document.createElement('iframe')
  frame.title = 'Mermaid renderer'
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('aria-hidden', 'true')
  frame.referrerPolicy = 'no-referrer'
  frame.tabIndex = -1
  // Layout needs measurable SVG geometry even though the frame is never shown.
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1024px;height:768px;visibility:hidden'
  const nonce = crypto.randomUUID()
  const script = new URL(mermaidAsset, location.href).href
  // The two scripts are trusted assets. Diagram source only enters via MessageChannel.
  frame.srcdoc = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<script nonce="${nonce}" src="${script}"></script>
<body><script nonce="${nonce}">${frameScript}</script></body>`
  const ready = new Promise<void>(resolve => frame.addEventListener('load', () => resolve(), { once: true }))
  document.body.append(frame)
  return { frame, ready }
}

function requestPreview(source: string, dark: boolean) {
  const { frame, ready } = renderer ??= createRenderer()
  return new Promise<Preview>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    const timeout = setTimeout(() => {
      port1.close()
      port2.close()
      frame.remove()
      renderer = undefined
      reject(new Error('Mermaid renderer timed out'))
    }, 10_000)
    port1.onmessage = (event: MessageEvent<Preview>) => {
      clearTimeout(timeout)
      port1.close()
      resolve(event.data)
    }
    void ready.then(() => frame.contentWindow?.postMessage({ source, dark }, '*', [port2]))
  })
}

export async function renderMermaid(source: string, dark: boolean, signal: AbortSignal): Promise<Preview> {
  if (source.length > 20_000 || source.split(/[;\n]/, 301).length > 300) {
    return { error: 'Diagram is too large to preview. View the source.' }
  }
  // Keep site security, theme, layout and CSS settings out of model-authored diagrams.
  if (source.trimStart().startsWith('---') || /%%\s*\{/.test(source)) {
    return { error: 'Diagram configuration is disabled in chat previews. View the source.' }
  }
  const task = queue.then(() => {
    signal.throwIfAborted()
    return requestPreview(source, dark)
  })
  // Mermaid configuration is global within the frame. Serialize renders, and skip obsolete requests.
  queue = task.catch(() => undefined)
  return task
}
