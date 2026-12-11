import { strict as assert } from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

async function createGatedProvider() {
  const gates = new Map()
  const waiting = new Map()
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model, messages } = JSON.parse(Buffer.concat(chunks))
    const user = messages.findLast(message => message.role === 'user')?.content ?? ''
    const match = /GATE:([a-z0-9_-]+)/i.exec(user)
    const key = match?.[1] ?? 'default'
    const frame = (delta, finish_reason = null) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-sidebar-' + key, object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(frame({ role: 'assistant', content: `Working on ${key}… ` }))
    await new Promise(resolve => {
      const done = () => {
        gates.delete(key)
        resolve()
      }
      gates.set(key, done)
      const notify = waiting.get(key)
      if (notify) {
        waiting.delete(key)
        notify()
      }
      request.on('close', done)
    })
    if (!response.writableEnded) {
      response.end(frame({ content: `Done ${key}.` }, 'stop') + 'data: [DONE]\n\n')
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    waitForGate(key) {
      if (gates.has(key)) return Promise.resolve()
      return new Promise(resolve => waiting.set(key, resolve))
    },
    release(key) {
      gates.get(key)?.()
    },
    releaseAll() {
      for (const release of gates.values()) release()
    },
    close() {
      this.releaseAll()
      return new Promise(resolve => server.close(resolve))
    },
  }
}

async function openActivityStream(host) {
  const controller = new AbortController()
  const response = await fetch(host.url + '/api/sessions/events', { signal: controller.signal })
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const frames = []
  let waiters = []
  const pump = (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
          const chunk = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          const line = chunk.split('\n').find(item => item.startsWith('data: '))
          if (!line) continue
          const frame = JSON.parse(line.slice(6))
          frames.push(frame)
          const pending = waiters
          waiters = []
          for (const wake of pending) wake()
        }
      }
    } catch {
      // Closed by test abort.
    }
  })()
  return {
    async until(predicate, label = 'activity frame') {
      const deadline = Date.now() + 10_000
      while (true) {
        const match = frames.findLast(predicate)
        if (match) return match
        const remaining = deadline - Date.now()
        if (remaining <= 0) throw new Error(`Timed out waiting for ${label}; saw ${JSON.stringify(frames)}`)
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), remaining)
          waiters.push(() => { clearTimeout(timer); resolve() })
        })
      }
    },
    async close() {
      controller.abort()
      await pump
    },
  }
}

test('Session list and activity SSE track concurrent running sessions accurately', { timeout: 45_000 }, async () => {
  const temporary = await fixture()
  const providerServer = await createGatedProvider()
  let activity
  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Sidebar status fixture',
        api: 'openai-completions',
        baseUrl: providerServer.baseUrl,
        models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Sidebar status fixture').id
    const [workspace] = await json(host, '/workspaces')
    const create = () => json(host, '/sessions', {
      status: 201, body: { workspace: workspace.id, model: { provider, modelId: 'fixture' } },
    })
    const first = await create()
    const second = await create()

    activity = await openActivityStream(host)
    await activity.until(frame => frame.running.length === 0, 'empty baseline')

    await json(host, `/sessions/${first.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'GATE:api1' } })
    await providerServer.waitForGate('api1')
    await activity.until(frame => frame.running.length === 1 && frame.running[0] === first.id, 'first running')

    const listed = await json(host, '/sessions')
    assert.equal(listed.find(item => item.id === first.id)?.busy, true)
    assert.equal(Boolean(listed.find(item => item.id === second.id)?.busy), false)

    await json(host, `/sessions/${second.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'GATE:api2' } })
    await providerServer.waitForGate('api2')
    const expected = [first.id, second.id].sort((a, b) => a - b)
    await activity.until(frame => JSON.stringify(frame.running) === JSON.stringify(expected), 'both running')

    providerServer.release('api1')
    await activity.until(frame => frame.running.length === 1 && frame.running[0] === second.id, 'only second running')

    await json(host, `/sessions/${second.id}/stop`, { status: 200, body: {} })
    await activity.until(frame => frame.running.length === 0, 'all idle after stop')
  } finally {
    await activity?.close()
    await providerServer.close()
    await temporary.close()
  }
})

test('Chrome sidebar displays running spinners, collapsed rollups, activity pips, and background completion dots', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  const providerServer = await createGatedProvider()
  let browser
  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Sidebar UI fixture',
        api: 'openai-completions',
        baseUrl: providerServer.baseUrl,
        models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Sidebar UI fixture').id
    const [workspace] = await json(host, '/workspaces')
    const createNamed = async title => {
      const created = await json(host, '/sessions', {
        status: 201, body: { workspace: workspace.id, model: { provider, modelId: 'fixture' } },
      })
      return json(host, `/sessions/${created.id}/rename`, { status: 200, body: { title } })
    }
    const alpha = await createNamed('Alpha task')
    const beta = await createNamed('Beta idle')
    const gamma = await createNamed('Gamma task')

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(10_000)

    const wsGroup = page.locator('.workspace-group').filter({
      has: page.locator('.workspace-row').getByRole('button', { name: workspace.label, exact: true }),
    })
    const rowOf = title => wsGroup.locator('.session-record').filter({
      has: page.getByRole('button', { name: title, exact: true }),
    })
    const buttonOf = title => rowOf(title).getByRole('button', { name: title, exact: true })

    await page.goto(`${host.url}/?session=${alpha.id}`)
    await buttonOf('Alpha task').waitFor()
    await buttonOf('Beta idle').waitFor()

    // Idle state: pure text, no spinner, no done dot, no SVG inside session button.
    assert.equal(await buttonOf('Alpha task').locator('.running-spinner, .session-done-dot, svg').count(), 0)
    const idleAlphaTextX = await buttonOf('Alpha task').locator('> span').evaluate(el => el.getBoundingClientRect().x)
    const idleBetaTextX = await buttonOf('Beta idle').locator('> span').evaluate(el => el.getBoundingClientRect().x)
    assert.ok(Math.abs(idleAlphaTextX - idleBetaTextX) < 0.5)

    // 1. Start Alpha task -> spinner appears immediately with zero title horizontal shift.
    await json(host, `/sessions/${alpha.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'GATE:alpha' } })
    await providerServer.waitForGate('alpha')
    const alphaButton = buttonOf('Alpha task')
    await alphaButton.locator('.running-spinner').waitFor()
    assert.equal(await alphaButton.getAttribute('data-running'), 'true')
    assert.equal(await alphaButton.getAttribute('aria-description'), 'Running')
    assert.equal(await alphaButton.getAttribute('title'), 'Alpha task — Running')
    assert.equal(await alphaButton.locator('svg').count(), 0)
    assert.equal(
      await alphaButton.locator('.running-spinner-rotor').evaluate(el => getComputedStyle(el).animationName),
      'running-spinner-rotate',
    )
    const runningAlphaTextX = await alphaButton.locator('> span:last-child').evaluate(el => el.getBoundingClientRect().x)
    assert.ok(Math.abs(runningAlphaTextX - idleAlphaTextX) < 0.5, `Title shifted from ${idleAlphaTextX} to ${runningAlphaTextX}`)

    // 2. Switch to Beta idle -> Alpha keeps spinning in background; pin Alpha without overlapping spinner.
    await buttonOf('Beta idle').click()
    await alphaButton.locator('.running-spinner').waitFor()
    await rowOf('Alpha task').hover()
    const pinBtn = rowOf('Alpha task').getByRole('button', { name: 'Pin chat: Alpha task' })
    await pinBtn.click()
    await rowOf('Alpha task').getByRole('button', { name: 'Pin chat: Alpha task', pressed: true }).waitFor()
    await page.locator('main').hover()
    const spinnerBox = await alphaButton.locator('.running-spinner').boundingBox()
    const titleBox = await alphaButton.locator('> span:last-child').boundingBox()
    const pinBox = await pinBtn.boundingBox()
    assert.ok(spinnerBox.x + spinnerBox.width < titleBox.x, 'Spinner must sit cleanly before title')
    assert.ok(titleBox.x + titleBox.width <= pinBox.x + 1, 'Title must not collide with pin button')

    // 3. Collapse workspace -> workspace rollup shows 1 running, then 2 running when Gamma starts, and yields on hover.
    await wsGroup.getByRole('button', { name: `Collapse ${workspace.label}` }).click()
    const wsRunning = wsGroup.locator('.workspace-running')
    await wsRunning.waitFor()
    assert.equal(await wsRunning.getAttribute('aria-label'), '1 chat running')
    assert.equal(await wsRunning.locator('.running-spinner').count(), 1)

    await json(host, `/sessions/${gamma.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'GATE:gamma' } })
    await providerServer.waitForGate('gamma')
    await page.waitForFunction(
      label => document.querySelector(`.workspace-running[aria-label="${label}"]`) !== null,
      '2 chats running',
    )
    assert.equal(await wsRunning.getAttribute('data-running-count'), '2')
    assert.equal(await wsRunning.locator('.workspace-running-count').textContent(), '2')

    const wsRow = wsGroup.locator('.workspace-row')
    await wsRow.hover()
    assert.equal(await wsRunning.evaluate(el => getComputedStyle(el).opacity), '0')
    assert.equal(await wsRow.locator('.workspace-actions').evaluate(el => getComputedStyle(el).opacity), '1')
    await page.locator('main').hover()
    assert.equal(await wsRunning.evaluate(el => getComputedStyle(el).opacity), '1')

    // 4. Collapse sidebar -> Expand sidebar shows live activity pip; mobile viewport shows pip on Open navigation.
    await page.getByRole('button', { name: 'Collapse sidebar' }).click()
    const expandBtn = page.getByRole('button', { name: 'Expand sidebar' })
    await expandBtn.locator('.sidebar-activity-pip[data-state="running"]').waitFor()
    assert.equal(await expandBtn.getAttribute('data-sidebar-activity'), 'running')
    assert.match(await expandBtn.getAttribute('title') ?? '', /2 chats running/)

    await page.setViewportSize({ width: 390, height: 844 })
    const mobileBtn = page.getByRole('button', { name: 'Open navigation' })
    await mobileBtn.locator('.sidebar-activity-pip[data-state="running"]').waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)

    await page.setViewportSize({ width: 1280, height: 800 })
    await expandBtn.click()
    await wsGroup.getByRole('button', { name: `Expand ${workspace.label}` }).click()

    // 5. Release Alpha while viewing Beta -> Alpha switches to green unread completion dot; clicking clears it.
    providerServer.release('alpha')
    await alphaButton.locator('.session-done-dot').waitFor()
    assert.equal(await alphaButton.locator('.running-spinner').count(), 0)
    assert.equal(await alphaButton.getAttribute('data-running'), null)
    assert.equal(await alphaButton.getAttribute('data-completed'), 'true')
    assert.equal(await alphaButton.getAttribute('aria-description'), 'Completed')
    assert.equal(await buttonOf('Gamma task').locator('.running-spinner').count(), 1)

    await alphaButton.click()
    await alphaButton.locator('.session-done-dot').waitFor({ state: 'hidden' })
    assert.equal(await alphaButton.getAttribute('data-completed'), null)

    // 6. Switch to Gamma while running and release -> active session finishes cleanly WITHOUT unread dot.
    await buttonOf('Gamma task').click()
    await buttonOf('Gamma task').locator('.running-spinner').waitFor()
    providerServer.release('gamma')
    await buttonOf('Gamma task').locator('.running-spinner').waitFor({ state: 'hidden' })
    assert.equal(await buttonOf('Gamma task').getAttribute('data-completed'), null)
    assert.equal(await buttonOf('Gamma task').locator('.session-done-dot').count(), 0)

    // 7. Reload persistence & Stop -> spinner survives reload and clears immediately on Stop.
    await json(host, `/sessions/${alpha.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'GATE:reload' } })
    await providerServer.waitForGate('reload')
    await buttonOf('Beta idle').click()
    await page.reload()
    await buttonOf('Alpha task').locator('.running-spinner').waitFor()
    await buttonOf('Alpha task').click()
    await page.getByRole('button', { name: 'Stop generation' }).click()
    await buttonOf('Alpha task').locator('.running-spinner').waitFor({ state: 'hidden' })

    // 8. Reduced motion disables spin animation while keeping indicator visible.
    const reduced = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
    const reducedPage = await reduced.newPage()
    await json(host, `/sessions/${alpha.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'GATE:reduced' } })
    await providerServer.waitForGate('reduced')
    await reducedPage.goto(`${host.url}/?session=${beta.id}`)
    const reducedSpinner = reducedPage.locator('.session-record').filter({
      has: reducedPage.getByRole('button', { name: 'Alpha task', exact: true }),
    }).locator('.running-spinner')
    await reducedSpinner.waitFor()
    assert.equal(await reducedSpinner.locator('.running-spinner-rotor').evaluate(el => getComputedStyle(el).animationName), 'none')
    assert.ok((await reducedSpinner.boundingBox()).width >= 12)
    providerServer.release('reduced')
    await reduced.close()

    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await providerServer.close()
    await temporary.close()
  }
})
