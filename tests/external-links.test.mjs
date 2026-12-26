import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function sseReply(response, model, text) {
  const frame = (delta, finishReason) => 'data: ' + JSON.stringify({
    id: 'ext-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', content: text }, null) +
    frame({}, 'stop') +
    'data: [DONE]\n\n',
  )
}

test('#209: external HTTP/HTTPS links open via open_external_url in Desktop mode and target=_blank in browser without hijacking the app', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model } = JSON.parse(Buffer.concat(chunks))
    return sseReply(
      response,
      model,
      'Repo published: https://github.com/wyf0931/minfadian-rag and local app: http://127.0.0.1:8024/demo',
    )
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'ExtLink Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-ext', name: 'Mock Ext', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'ExtLink Mock').id
    const model = { provider, modelId: 'mock-ext' }
    const { workspaces } = await json(host, '/settings')

    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, model },
    })
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Give me the links', requestId: randomUUID() },
    })
    await eventUntil(host, session.id, frame =>
      !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final),
    'assistant reply ready')

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.addInitScript(() => {
      window.__openedExternalUrls = []
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          if (cmd === 'open_external_url') {
            window.__openedExternalUrls.push(args?.url)
            return null
          }
          if (cmd === 'update_status') return null
          return null
        },
      }
    })
    await page.goto(`${host.url}/?session=${session.id}`)

    const ghLink = page.locator('a[href="https://github.com/wyf0931/minfadian-rag"]')
    const localLink = page.locator('a[href="http://127.0.0.1:8024/demo"]')
    await ghLink.waitFor()
    await localLink.waitFor()

    assert.equal(await ghLink.getAttribute('target'), '_blank')
    assert.equal(await ghLink.getAttribute('rel'), 'noopener noreferrer')
    assert.equal(await localLink.getAttribute('target'), '_blank')

    const urlBefore = page.url()
    await ghLink.click()
    await localLink.click()
    assert.equal(page.url(), urlBefore, 'Clicking external links must NOT navigate the main app window')
    const opened = await page.evaluate(() => window.__openedExternalUrls)
    assert.deepEqual(opened, [
      'https://github.com/wyf0931/minfadian-rag',
      'http://127.0.0.1:8024/demo',
    ])
  } finally {
    await browser?.close()
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
