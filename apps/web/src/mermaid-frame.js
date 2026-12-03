// Runs inside the opaque, network-restricted preview frame.
const supportedDiagrams = new Set(['flowchart', 'flowchart-v2', 'sequence', 'mindmap'])
let nextId = 0

window.addEventListener('message', async event => {
  if (event.source !== window.parent || !event.ports[0]) return
  const { source, dark } = event.data
  const [port] = event.ports
  try {
    const mermaid = globalThis.mermaid
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      htmlLabels: false,
      theme: dark ? 'dark' : 'default',
      maxTextSize: 20_000,
      maxEdges: 150,
      flowchart: { useMaxWidth: false },
      sequence: { useMaxWidth: false },
    })
    const type = mermaid.detectType(source)
    if (!supportedDiagrams.has(type)) {
      port.postMessage({ error: 'Preview supports flowcharts, sequence diagrams, and mind maps. View the source.' })
      return
    }
    const { svg } = await mermaid.render('diagram-' + ++nextId, source, document.body)
    const element = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
    const [, , width, height] = (element.getAttribute('viewBox') ?? '').trim().split(/\s+/).map(Number)
    if (element.localName !== 'svg' || !(width > 0 && height > 0 && width <= 16_000 && height <= 16_000)
        || width * height > 16_000_000 || svg.length > 1_000_000) {
      port.postMessage({ error: 'Diagram is too large to preview. View the source.' })
      return
    }
    port.postMessage({ svg, width: Math.ceil(width), height: Math.ceil(height) })
  } catch {
    port.postMessage({ error: 'Could not render this Mermaid diagram. View the source.' })
  } finally {
    document.body.replaceChildren()
    port.close()
  }
})
