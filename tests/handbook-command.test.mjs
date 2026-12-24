import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function sseReply(response, model, delta, finishReason, usage) {
  const frame = (part, reason, extra = {}) => 'data: ' + JSON.stringify({
    id: 'fixture-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta: part, finish_reason: reason }],
    ...extra,
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', ...delta }, null) +
    frame({}, finishReason, usage ? { usage } : {}) +
    'data: [DONE]\n\n',
  )
}

test('Built-in /handbook command is listed, protected from override, expands with goal, and appears in SlashMenu', { timeout: 45_000 }, async () => {
  const temporary = await fixture()
  await writeFile(join(temporary.paths[0], 'README.md'), '# Demo RAG App\n')
  let browser
  let capturedPrompt = ''
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const userMsg = body.messages.findLast(m => m.role === 'user')
    const toolResults = body.messages.filter(m => m.role === 'tool')
    const usage = { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 }
    if (toolResults.length === 0) {
      capturedPrompt = String(userMsg?.content ?? '')
      return sseReply(response, body.model, {
        tool_calls: [{
          index: 0,
          id: 'call_write_handbook',
          type: 'function',
          function: {
            name: 'write',
            arguments: JSON.stringify({
              path: 'HANDBOOK.md',
              content: '# Handbook\n\n## Goal\nDemo RAG MVP\n',
            }),
          },
        }],
      }, 'tool_calls', usage)
    }
    return sseReply(response, body.model, { content: 'HANDBOOK_READY: HANDBOOK.md written.' }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const { workspaces } = await json(host, '/settings')
    const workspaceId = workspaces[0].id

    // 1. /handbook is registered as built-in
    const list = await json(host, `/commands?workspace=${encodeURIComponent(workspaceId)}`)
    const handbook = list.find(item => item.name === 'handbook')
    assert.ok(handbook, 'expected built-in /handbook command')
    assert.equal(handbook.source, 'built-in')
    assert.match(handbook.description, /HANDBOOK\.md/)

    // 2. Custom command cannot shadow built-in /handbook
    const conflict = await fetch(`${host.url}/api/commands/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspace: workspaceId,
        command: {
          name: 'handbook',
          description: 'shadow',
          source: 'prompt',
          body: 'override',
        },
      }),
    })
    assert.equal(conflict.status, 409)

    // 3. Running /handbook with goal expands the prompt and writes HANDBOOK.md
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Handbook Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-hb', name: 'Mock HB', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Handbook Mock').id
    const model = { provider, modelId: 'mock-hb' }

    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaceId, model },
    })
    await json(host, '/commands/run', {
      status: 202,
      body: {
        sessionId: session.id,
        name: 'handbook',
        args: 'Build local hybrid RAG MVP',
        requestId: randomUUID(),
        files: [],
      },
    })
    const done = await eventUntil(host, session.id, frame =>
      !frame.busy && frame.messages.some(m => m.kind === 'assistant'),
    'handbook command settled')
    assert.match(done.messages.findLast(m => m.kind === 'assistant').text, /HANDBOOK_READY/)
    assert.match(capturedPrompt, /Scan the workspace first/)
    assert.match(capturedPrompt, /Build local hybrid RAG MVP/)
    const written = await readFile(join(temporary.paths[0], 'HANDBOOK.md'), 'utf8')
    assert.match(written, /Demo RAG MVP/)

    // 4. SlashMenu shows /handbook autocomplete in Chrome
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    await page.getByRole('textbox', { name: 'Message' }).fill('/hand')
    await page.getByRole('listbox').getByText('/handbook', { exact: false }).waitFor()
  } finally {
    await browser?.close()
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
