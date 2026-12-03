import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const fence = (source, language = 'mermaid') => ['```' + language, source, '```'].join('\n')

test('Chrome previews assistant Mermaid diagrams through streaming, stop, and restored history', { timeout: 50_000 }, async () => {
  const working = await fixture()
  const dev = process.env.PI_MERMAID_TEST_DEV === '1'
  const flow = 'flowchart LR\n  A[An intentionally wide first step] --> B[An intentionally wide second step] --> C[An intentionally wide third step]'
  const sequence = 'sequenceDiagram\n  Alice->>Bob: Hello\n'
  const mindmap = 'mindmap\n  root((市政府办公厅<br/>正局级·行政编制100名))\n    综合政务\n      秘书处\n    内部保障\n      财务处'
  const partial = 'flowchart LR\n  StopHere['
  const external = 'https://mermaid-fixture.invalid/diagram-resource'
  const html = 'flowchart TD\n  A["<img src=\'' + external + '\' onerror=\'window.diagramRan=1\'> <script>window.diagramRan=1</script>"] --> B\n  click B href "' + external + '"'
  const directive = '%%{init: {"securityLevel":"loose"}}%%\n' + html
  const frontmatter = '---\nconfig:\n  securityLevel: loose\n---\n' + html
  const remoteImage = 'flowchart TD\n  A@{ img: "' + external + '", label: "External image", w: 40, h: 40 } --> B'
  const oversized = 'flowchart TD\n%% ' + 'x'.repeat(20_001)
  const finished = ['Completed reply', fence(flow), fence(sequence), fence(html), fence(directive),
    fence(frontmatter), fence(remoteImage), fence('flowchart TD\n  A['), fence('pie\n  "One": 1'),
    fence(oversized), fence(mindmap), fence('const ordinary = true', 'js'), 'After the diagrams'].join('\n\n')
  let finishReply
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model, messages } = JSON.parse(Buffer.concat(chunks))
    const interrupted = messages.findLast(message => message.role === 'user').content.includes('Interrupt')
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const frame = (delta, finish_reason = null) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-mermaid', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n'
    const opening = interrupted ? '```mermaid\n' + partial : finished.slice(0, finished.indexOf(' -->'))
    response.write(frame({ role: 'assistant', content: opening }))
    if (!interrupted) finishReply = () => response.end(
      frame({ content: finished.slice(opening.length) }) + frame({}, 'stop') + 'data: [DONE]\n\n')
  })
  let browser
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    let host = await working.start({ dev })
    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Mermaid fixture', api: 'openai-completions', baseUrl: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
      models: [{ id: 'fixture', name: 'Mermaid fixture', contextWindow: 8192, maxTokens: 1024 }],
    } })
    const provider = catalog.providers.find(item => item.name === 'Mermaid fixture').id
    const makeSession = () => json(host, '/sessions', { status: 201, body: { model: { provider, modelId: 'fixture' } } })
    const session = await makeSession()
    const interrupted = await makeSession()
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ colorScheme: 'light', viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
    page.setDefaultTimeout(8000)
    const externalRequests = []
    await page.context().route('https://mermaid-fixture.invalid/**', route => {
      externalRequests.push(route.request().url())
      return route.abort()
    })
    const renderer = page.locator('iframe[title="Mermaid renderer"]')
    const open = id => page.goto(host.url + '?session=' + id)
    await open(session.id)
    const send = (id, text) => json(host, '/sessions/' + id + '/messages', { status: 202, body: { requestId: randomUUID(), text } })
    await send(session.id, 'Show diagrams')
    const diagrams = page.getByRole('group', { name: 'Mermaid diagram' })
    const live = diagrams.first()
    await live.getByText('Preview available after generation.').waitFor()
    assert.equal(await diagrams.getByRole('img').count(), 0)
    assert.equal(await renderer.count(), 0)
    await live.getByRole('button', { name: 'Source', exact: true }).press('Enter')
    assert.match(await live.locator('code').textContent(), /flowchart LR/)
    finishReply()

    const preview = index => diagrams.nth(index).getByRole('img', { name: 'Mermaid diagram preview' })
    await preview(0).waitFor()
    await preview(1).waitFor()
    await preview(2).waitFor()
    const inspectSvg = image => image.evaluate(async element => {
      const svg = await (await fetch(element.src)).text()
      const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
      return {
        labels: Array.from(parsed.querySelectorAll('text'), node => node.textContent).join(' '),
        activeMarkup: parsed.querySelectorAll('script, image, foreignObject, [onerror], [onclick]').length,
      }
    })
    assert.match((await inspectSvg(preview(0))).labels, /intentionally\s*wide\s*first step/)
    assert.match((await inspectSvg(preview(1))).labels, /Hello/)
    assert.equal((await inspectSvg(preview(2))).activeMarkup, 0)
    await preview(9).waitFor()
    const mindmapSvg = await preview(9).evaluate(async image => (await (await fetch(image.src)).text()))
    assert.match(mindmapSvg, /市政府办公厅/)
    assert.match(mindmapSvg, /正局级·行政编制100名/)
    assert.equal(await renderer.count(), 1)
    assert.equal(await renderer.getAttribute('sandbox'), 'allow-scripts')
    assert.match(await renderer.getAttribute('srcdoc'), /mermaid\.min/)
    await page.getByText('After the diagrams', { exact: true }).waitFor()
    assert.equal(await page.locator('pre code.language-js').textContent(), 'const ordinary = true\n')
    const showSource = index => diagrams.nth(index).getByRole('button', { name: 'Source', exact: true }).press('Enter')
    await showSource(1)
    assert.equal(await diagrams.nth(1).locator('code').textContent(), sequence)
    await diagrams.nth(1).getByRole('button', { name: 'Copy source' }).press('Enter')
    await diagrams.nth(1).getByText('Copied', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), sequence)
    assert.equal(await preview(0).count(), 1)

    for (const index of [3, 4, 5, 6, 7, 8]) {
      const diagram = diagrams.nth(index)
      await diagram.getByRole('status').filter({ hasText: /View the source/ }).waitFor()
      await showSource(index)
      await diagram.getByRole('button', { name: 'Copy source' }).waitFor()
    }
    assert.equal(await diagrams.nth(3).locator('code').textContent(), directive)
    assert.equal(await diagrams.nth(4).locator('code').textContent(), frontmatter)
    assert.equal(await diagrams.nth(8).locator('code').textContent(), oversized)
    assert.equal(await diagrams.nth(2).locator('a, script, foreignObject').count(), 0)
    assert.equal(await page.evaluate(() => window.diagramRan), undefined)
    assert.deepEqual(externalRequests, [])

    await page.setViewportSize({ width: 375, height: 740 })
    const viewport = diagrams.first().getByRole('region', { name: 'Diagram preview' })
    assert.ok(await viewport.evaluate(el => el.scrollWidth > el.clientWidth))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
    const zoomControls = diagrams.first().getByRole('group', { name: 'Diagram zoom' })
    const zoomOut = zoomControls.getByRole('button', { name: 'Zoom out' })
    const zoomIn = zoomControls.getByRole('button', { name: 'Zoom in' })
    const zoomLevel = zoomControls.getByLabel('Zoom level')
    const beforeZoom = await preview(0).evaluate(image => ({ width: image.width, src: image.src }))
    await zoomOut.press('Enter')
    assert.equal(await zoomLevel.textContent(), '80%')
    assert.ok(await preview(0).evaluate(image => image.width) < beforeZoom.width)
    await zoomIn.click()
    await zoomIn.press('Space')
    assert.equal(await zoomLevel.textContent(), '125%')
    assert.ok(await preview(0).evaluate(image => image.width) > beforeZoom.width)
    assert.equal(await preview(0).getAttribute('src'), beforeZoom.src)
    assert.equal(await diagrams.nth(9).getByLabel('Zoom level').textContent(), '100%')
    for (let index = 0; index < 6; index++) await zoomOut.click()
    assert.ok(await viewport.evaluate(el => el.scrollWidth === el.clientWidth))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
    const light = await preview(0).evaluate(async image => ({
      url: image.src, svg: await (await fetch(image.src)).text(),
    }))
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForFunction(src => {
      const image = document.querySelector('img[alt="Mermaid diagram preview"]')
      return image?.complete && image.naturalWidth > 0 && image.src !== src
    }, light.url)
    const dark = await preview(0).evaluate(async image => (await fetch(image.src)).text())
    const diagramColors = svg => svg.match(/fill:#[a-f0-9]{3,8}/gi)
    assert.ok(diagramColors(light.svg)?.length)
    assert.notDeepEqual(diagramColors(dark), diagramColors(light.svg))

    // Change sessions in the SPA while the previous renderer still has a frame and image URLs.
    await page.evaluate(id => {
      history.pushState({}, '', '?session=' + id)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, interrupted.id)
    await send(interrupted.id, 'Interrupt this diagram')
    await live.getByText('Preview available after generation.').waitFor()
    await showSource(0)
    assert.equal(await live.locator('code').textContent(), partial)
    await page.getByRole('button', { name: 'Stop generation' }).click()
    await page.getByText('Generation stopped.', { exact: true }).waitFor()
    assert.equal(await live.locator('code').textContent(), partial)
    assert.equal(await live.getByRole('img').count(), 0)

    await host.stop()
    host = await working.start({ dev })
    await open(interrupted.id)
    await live.locator('code').waitFor()
    assert.equal(await live.locator('code').textContent(), partial)
    await open(session.id)
    await preview(0).waitFor()
    await preview(1).waitFor()
    await preview(9).waitFor()
    assert.deepEqual(externalRequests, [])
  } finally {
    await browser?.close()
    await working.close()
    endpoint.closeAllConnections()
    endpoint.close()
  }
})
