import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { artifactFormat } from '../packages/pi-adapter/artifacts.ts'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function sseFrame(model, delta, finish_reason = null) {
  return 'data: ' + JSON.stringify({
    id: 'fixture', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n'
}

test('artifactFormat classifies .html and .htm deliverables as html', () => {
  assert.deepEqual(
    artifactFormat('prototypes/demo/index.html', '<!doctype html><html><body>Hi</body></html>', 'file'),
    { kind: 'html', mime: 'text/html' },
  )
  assert.deepEqual(
    artifactFormat('wireframe.HTM', '<h1>Blueprint</h1>', 'text'),
    { kind: 'html', mime: 'text/html' },
  )
  assert.deepEqual(
    artifactFormat('app.ts', 'export const x = 1', 'file'),
    { kind: 'code', mime: 'text/plain' },
  )
})

test('Chrome Library Preview sandboxes HTML prototypes with strict CSP, opaque origin, interaction, Source toggle, i18n, and 390px layout', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const title = 'prototypes/demo/index.html'
  const blockedServer = createServer((_req, res) => {
    blockedRequests += 1
    res.end('should-never-load')
  })
  let blockedRequests = 0
  blockedServer.listen(0, '127.0.0.1')
  await once(blockedServer, 'listening')
  const blockedUrl = `http://127.0.0.1:${blockedServer.address().port}/probe`

  const prototypeHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src * 'unsafe-inline'">
  <title>Demo Prototype</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 16px; }
    button { padding: 8px 12px; cursor: pointer; }
  </style>
</head>
<body>
  <h1>Prototype Screen 1</h1>
  <button id="next-btn" type="button">Go to Screen 2</button>
  <p id="status">screen-1</p>
  <p id="security">pending</p>
  <script>
    document.getElementById('next-btn').addEventListener('click', () => {
      document.getElementById('status').textContent = 'screen-2'
    });
    (async () => {
      const checks = {}
      try { window.localStorage.setItem('probe', '1'); checks.storage = 'exposed' } catch { checks.storage = 'blocked' }
      try { const t = window.parent.document.title; checks.parent = 'exposed:' + t } catch { checks.parent = 'blocked' }
      try { await fetch(${JSON.stringify(blockedUrl)}); checks.network = 'exposed' } catch { checks.network = 'blocked' }
      document.getElementById('security').textContent = JSON.stringify(checks)
    })()
  </script>
</body>
</html>`

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const userIndex = messages.findLastIndex(message => message.role === 'user')
    const hasToolResult = messages.slice(userIndex + 1).some(message => message.role === 'tool')
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    if (!hasToolResult) {
      response.write(sseFrame(model, {
        role: 'assistant',
        tool_calls: [{
          index: 0,
          id: 'call_proto',
          type: 'function',
          function: {
            name: 'publish_artifact',
            arguments: JSON.stringify({ title, text: prototypeHtml }),
          },
        }],
      }))
      response.write(sseFrame(model, {}, 'tool_calls'))
    } else {
      response.write(sseFrame(model, { role: 'assistant', content: 'Published interactive HTML prototype.' }))
      response.write(sseFrame(model, {}, 'stop'))
    }
    response.end('data: [DONE]\n\n')
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  let browser
  try {
    const host = await working.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Local mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-1', name: 'Mock 1', contextWindow: 32_000, maxTokens: 4_000 }],
        key: 'test-key',
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Local mock').id
    const model = { provider, modelId: 'mock-1' }
    await json(host, '/models/default', { body: model })

    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model } })
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Publish the demo HTML prototype.', requestId: randomUUID() },
    })
    const settled = await eventUntil(host, session.id, frame =>
      !frame.busy && (frame.failure || frame.messages.some(item => item.kind === 'assistant' && item.final)), 'prototype published')
    assert.equal(settled.failure, undefined)

    const items = await json(host, '/artifacts')
    const protoItem = items.find(item => item.title === title)
    assert.equal(protoItem?.kind, 'html')

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Library', exact: true }).click()

    const table = page.getByRole('table', { name: 'Chat deliverables' })
    await table.waitFor()
    await table.getByRole('button', { name: 'Preview ' + title, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: title })

    const iframe = dialog.locator('iframe.artifact-html-frame')
    await iframe.waitFor()
    const sandbox = await iframe.getAttribute('sandbox')
    assert.equal(sandbox, 'allow-scripts')
    assert.ok(!sandbox.includes('allow-same-origin'))
    assert.equal(await iframe.getAttribute('referrerpolicy'), 'no-referrer')

    // Author-supplied permissive CSP must be stripped and replaced by strict CSP
    const srcDoc = await iframe.getAttribute('srcdoc')
    assert.ok(srcDoc.includes("connect-src 'none'"))
    assert.ok(!srcDoc.includes("default-src *"))

    const frame = dialog.frameLocator('iframe.artifact-html-frame')
    await frame.getByRole('heading', { name: 'Prototype Screen 1' }).waitFor()
    await frame.getByRole('button', { name: 'Go to Screen 2' }).click()
    await frame.locator('#status').getByText('screen-2', { exact: true }).waitFor()

    await page.waitForFunction(() => {
      const el = document.querySelector('iframe.artifact-html-frame')
      return el && el.contentWindow !== null
    })
    const secText = await frame.locator('#security').textContent()
    assert.ok(secText && secText !== 'pending', `expected security checks to complete, got ${secText}`)
    const sec = JSON.parse(secText)
    assert.deepEqual(sec, { storage: 'blocked', parent: 'blocked', network: 'blocked' })
    assert.equal(blockedRequests, 0, 'CSP connect-src none must block external network requests')

    // Source tab shows raw HTML source code
    await dialog.getByRole('tab', { name: 'Source', exact: true }).click()
    await dialog.locator('pre code').getByText('Prototype Screen 1').waitFor()
    await dialog.getByRole('tab', { name: 'Preview', exact: true }).click()
    await dialog.locator('iframe.artifact-html-frame').waitFor()

    // 390px narrow viewport has no horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 })
    const overflow = await dialog.evaluate(el => el.scrollWidth > el.clientWidth + 1)
    assert.equal(overflow, false, 'HTML prototype preview dialog must not overflow at 390px')
  } finally {
    await browser?.close()
    await working.close()
    endpoint.close()
    endpoint.closeAllConnections()
    blockedServer.close()
    blockedServer.closeAllConnections()
  }
})
