import { strict as assert } from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1sAAAAASUVORK5CYII='

function textOf(value) {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value.flatMap(part => part && typeof part === 'object' && part.type === 'text' ? [part.text ?? ''] : []).join('\n')
}

async function startMockModel({ holdOn } = {}) {
  const requests = []
  let replyCounter = 0
  let holdGate = null
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || !request.url?.endsWith('/chat/completions')) {
      response.writeHead(404).end()
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    requests.push(body)
    const userMessages = (body.messages ?? []).filter(item => item.role === 'user').map(item => textOf(item.content))
    const latest = userMessages.at(-1) ?? ''
    if (holdOn && latest.includes(holdOn)) {
      holdGate = Promise.withResolvers()
      response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
      response.write('data: ' + JSON.stringify({
        id: 'hold-mock-' + randomUUID(),
        object: 'chat.completion.chunk',
        model: body.model ?? 'w1-model',
        choices: [{ index: 0, delta: { role: 'assistant', content: 'Working on slow request…' }, finish_reason: null }],
      }) + '\n\n')
      await Promise.race([holdGate.promise, once(request, 'close')])
      if (!response.writableEnded) response.end('data: [DONE]\n\n')
      return
    }
    replyCounter += 1
    const hasTurn1 = userMessages.some(text => text.includes('TURN_ONE_SEED'))
    const reply = `Reply #${replyCounter} [hasTurn1=${hasTurn1}] for: ${latest.slice(0, 80)}`
    const frame = (delta, reason) => 'data: ' + JSON.stringify({
      id: 'w1-mock-' + randomUUID(),
      object: 'chat.completion.chunk',
      model: body.model ?? 'w1-model',
      choices: [{ index: 0, delta, finish_reason: reason }],
    }) + '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
    response.end(frame({ role: 'assistant', content: reply }, null) + frame({}, 'stop') + 'data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    releaseHold: () => holdGate?.resolve(),
    close: () => {
      holdGate?.resolve()
      return new Promise(resolve => server.close(resolve))
    },
  }
}

async function configureMockModel(host, baseUrl) {
  const catalog = await json(host, '/models/custom-provider', {
    body: {
      name: 'W1 Mock Provider',
      api: 'openai-completions',
      baseUrl,
      key: 'test-key-w1',
      models: [{
        id: 'w1-model',
        name: 'W1 Model',
        contextWindow: 32_000,
        maxTokens: 2048,
        input: ['text', 'image'],
      }],
    },
  })
  const provider = catalog.managedProviders.at(-1)
  await json(host, '/models/default', { body: { provider, modelId: 'w1-model' } })
  return { provider, modelId: 'w1-model' }
}

test('GET /api/workspaces/:id/files lists workspace files, ignores build dirs & escaping symlinks, and blocks traversal', async () => {
  const temporary = await fixture()
  try {
    const wsRoot = temporary.paths[0]
    await mkdir(join(wsRoot, 'src/components'), { recursive: true })
    await mkdir(join(wsRoot, 'node_modules/pkg'), { recursive: true })
    await mkdir(join(wsRoot, '.git/objects'), { recursive: true })
    await mkdir(join(wsRoot, 'dist'), { recursive: true })
    await writeFile(join(wsRoot, 'src/components/Composer.tsx'), 'export const Composer = () => null\n')
    await writeFile(join(wsRoot, 'src/app.ts'), 'export const app = 1\n')
    await writeFile(join(wsRoot, 'node_modules/pkg/index.js'), 'module.exports = 1\n')
    await writeFile(join(wsRoot, '.git/objects/secret'), 'git-internal\n')
    await writeFile(join(wsRoot, 'dist/bundle.js'), 'bundle\n')
    const outsideFile = join(temporary.data, 'outside-secret.txt')
    await mkdir(temporary.data, { recursive: true })
    await writeFile(outsideFile, 'do not leak')
    await symlink(outsideFile, join(wsRoot, 'escaped-link.txt'))

    const host = await temporary.start()
    const [workspace] = await json(host, '/workspaces')

    const all = await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/files`)
    assert.ok(Array.isArray(all.files))
    assert.ok(all.files.includes('src/components/Composer.tsx'))
    assert.ok(all.files.includes('src/app.ts'))
    assert.ok(!all.files.some(p => p.startsWith('node_modules/')))
    assert.ok(!all.files.some(p => p.startsWith('.git/')))
    assert.ok(!all.files.some(p => p.startsWith('dist/')))
    assert.ok(!all.files.includes('escaped-link.txt'))

    const filtered = await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/files?q=Composer&limit=5`)
    assert.equal(filtered.files[0], 'src/components/Composer.tsx')
    assert.ok(filtered.files.length <= 5)

    // Path traversal & invalid query rejection
    for (const bad of ['../outside', 'src/../../etc/passwd', '/etc/passwd', 'a\\b']) {
      const response = await fetch(`${host.url}/api/workspaces/${encodeURIComponent(workspace.id)}/files?q=${encodeURIComponent(bad)}`)
      assert.equal(response.status, 400, `expected 400 for query ${bad}`)
    }
    const missingWs = await fetch(`${host.url}/api/workspaces/non-existent-ws/files`)
    assert.equal(missingWs.status, 404)

    // Raised attachment limits: 700 KiB single upload (> old 512 KiB cap) succeeds with 202
    const mock = await startMockModel()
    try {
      const choice = await configureMockModel(host, mock.baseUrl)
      const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model: choice } })
      const largePayload = Buffer.alloc(700 * 1024, 'a').toString('base64')
      await json(host, `/sessions/${session.id}/messages`, {
        status: 202,
        body: {
          text: 'Inspect large attachment',
          requestId: randomUUID(),
          files: [{ name: 'large-log.txt', data: largePayload }],
        },
      })
      await eventUntil(host, session.id, snap => !snap.busy && snap.messages.some(m => m.kind === 'assistant'))
    } finally {
      await mock.close()
    }
  } finally {
    await temporary.close()
  }
})

test('Chrome E2E: W1-1 2-step inline onboarding when unconfigured & Starter chips when configured', { timeout: 90_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start({
      providerEnv: {
        PI_CODING_AGENT_DIR: join(temporary.data, 'empty-pi-agent'),
        QWEN_TOKEN_PLAN_TEAM_CN_API_KEY: '',
        SENSENOVA_API_KEY: '',
        OPENAI_API_KEY: '',
        ANTHROPIC_API_KEY: '',
      },
    })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.addInitScript(() => {
      if (!localStorage.getItem('ohmyagent.locale')) localStorage.setItem('ohmyagent.locale', 'en')
    })
    await page.goto(host.url)

    // Unconfigured state: 2-step onboarding card renders inline
    const onboarding = page.locator('.onboarding-card')
    await onboarding.waitFor({ timeout: 10_000 })
    await onboarding.getByText('Step 1 of 2').waitFor()
    await onboarding.getByRole('button', { name: 'Open Models settings' }).waitFor()

    // Select a built-in provider, enter API key -> advances to Step 2
    const providerCombo = onboarding.getByRole('combobox', { name: 'Provider' })
    await providerCombo.click()
    const firstProviderOption = page.locator('.select-menu-popover [role="option"]').nth(1)
    await firstProviderOption.waitFor()
    await firstProviderOption.click()

    const keyInput = onboarding.locator('input[type="password"]').first()
    await keyInput.waitFor()
    await keyInput.fill('sk-test-onboarding-key-12345')
    await onboarding.getByRole('button', { name: 'Save & choose model' }).click()

    // Step 2: choose default model & start chatting
    await onboarding.getByText('Step 2 of 2').waitFor({ timeout: 10_000 })
    const modelCombo = onboarding.getByRole('combobox', { name: 'Default model' })
    await modelCombo.waitFor()
    await onboarding.getByRole('button', { name: 'Start chatting' }).click()

    // Onboarding dismisses and Starter chips + subtitle appear on the configured canvas
    await onboarding.waitFor({ state: 'hidden', timeout: 10_000 })
    await page.locator('.hero-subtitle').waitFor()
    const starterChips = page.getByRole('group', { name: 'Starter prompts' })
    await starterChips.waitFor()
    const exploreChip = starterChips.getByRole('button', { name: 'Explore this workspace' })
    await exploreChip.click()

    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    assert.match(await composer.inputValue(), /Explore this workspace/i)

    // Narrow 390px layout check
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)
  } finally {
    await browser?.close()
    await temporary.close()
  }
})

test('Chrome E2E: W1-2 drag-drop, paste image, and @ mention autocomplete in Composer', { timeout: 90_000 }, async () => {
  const mock = await startMockModel()
  const temporary = await fixture()
  let browser
  try {
    const wsRoot = temporary.paths[0]
    await mkdir(join(wsRoot, 'docs'), { recursive: true })
    await writeFile(join(wsRoot, 'docs/architecture-guide.md'), '# Architecture\n')

    const host = await temporary.start()
    await configureMockModel(host, mock.baseUrl)

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.addInitScript(() => {
      if (!localStorage.getItem('ohmyagent.locale')) localStorage.setItem('ohmyagent.locale', 'en')
    })
    await page.goto(host.url)

    await chooseOption(page.getByRole('combobox', { name: 'Workspace', exact: true }), 'workspace-one')
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    await composer.waitFor()

    // 1. @file mention autocomplete
    await composer.click()
    await composer.type('Inspect @arch')
    const mentionList = page.getByRole('listbox', { name: 'Context mentions' })
    await mentionList.waitFor({ timeout: 5_000 })
    const fileOption = mentionList.getByRole('option', { name: /docs\/architecture-guide\.md/ })
    await fileOption.waitFor()
    await page.keyboard.press('Enter')
    assert.equal(await composer.inputValue(), 'Inspect @docs/architecture-guide.md ')

    // 2. @skill mention autocomplete
    await page.keyboard.type('@explain')
    await mentionList.waitFor({ timeout: 5_000 })
    const skillOption = mentionList.getByRole('option', { name: /@skill:explain-fixture/ })
    await skillOption.waitFor()
    await skillOption.click()
    assert.equal(await composer.inputValue(), 'Inspect @docs/architecture-guide.md @skill:explain-fixture ')

    // 3. Drag-and-drop file onto Composer
    await page.evaluate(() => {
      const form = document.querySelector('form.composer')
      const dt = new DataTransfer()
      dt.items.add(new File(['hello dropped'], 'dropped-note.txt', { type: 'text/plain' }))
      form.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }))
      form.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
      form.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
    })
    await page.getByRole('button', { name: 'Remove attachment dropped-note.txt' }).waitFor()

    // 4. Paste image via clipboardData
    await page.evaluate(pngBase64 => {
      const textarea = document.querySelector('textarea[aria-label="Message"]')
      const bytes = Uint8Array.from(atob(pngBase64), ch => ch.charCodeAt(0))
      const dt = new DataTransfer()
      dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
      textarea.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
    }, tinyPngBase64)
    await page.locator('.composer-attachment').filter({ hasText: /^pasted-image-\d+\.png$/ }).waitFor()
  } finally {
    await browser?.close()
    await temporary.close()
    await mock.close()
  }
})

test('Chrome E2E: W1-3 earlier turn Copy/Fork, latest Regenerate, user Edit & Resend, and Esc stop hint', { timeout: 90_000 }, async () => {
  const mock = await startMockModel({ holdOn: 'HOLD_FOR_ESC_HINT' })
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    const choice = await configureMockModel(host, mock.baseUrl)
    const [workspace] = (await json(host, '/settings')).workspaces

    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model: choice } })
    await json(host, `/sessions/${session.id}/rename`, { body: { title: 'Multi Turn Chat' } })

    // Turn 1
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'TURN_ONE_SEED first prompt', requestId: randomUUID() },
    })
    await eventUntil(host, session.id, s => !s.busy && s.messages.filter(m => m.kind === 'assistant').length === 1)

    // Turn 2
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'TURN_TWO_ORIGINAL second prompt', requestId: randomUUID() },
    })
    await eventUntil(host, session.id, s => !s.busy && s.messages.filter(m => m.kind === 'assistant').length === 2)

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      permissions: ['clipboard-read', 'clipboard-write'],
    })
    await page.addInitScript(() => {
      if (!localStorage.getItem('ohmyagent.locale')) localStorage.setItem('ohmyagent.locale', 'en')
    })
    await page.goto(`${host.url}/?session=${session.id}`)

    // 1. Earlier assistant turn exposes Copy & Fork actions (outside .assistant-message)
    assert.equal(await page.locator('.assistant-message .reply-actions').count(), 0)
    const earlierActions = page.locator('.reply-actions-earlier')
    await earlierActions.waitFor()
    assert.equal(await earlierActions.count(), 1)
    await earlierActions.getByRole('button', { name: 'Copy reply' }).click()
    await earlierActions.getByRole('button', { name: 'Reply copied' }).waitFor()
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /TURN_ONE_SEED/)
    await earlierActions.getByRole('button', { name: 'Fork into a new chat' }).waitFor()

    // 2. Latest reply has Regenerate button -> forks before turn 2 and generates a fresh reply
    const latestActions = page.locator('.reply-actions:not(.reply-actions-earlier)')
    const regenBtn = latestActions.getByRole('button', { name: 'Regenerate reply' })
    await regenBtn.waitFor()
    await regenBtn.click()
    await page.waitForURL(url => url.searchParams.get('session') !== String(session.id) && Boolean(url.searchParams.get('session')))
    const regenSessionId = Number(new URL(page.url()).searchParams.get('session'))
    await page.getByText(/Reply #3 \[hasTurn1=true\] for: TURN_TWO_ORIGINAL/).waitFor({ timeout: 10_000 })

    // 3. Go back to original session and inline Edit & Resend on Turn 2 user message
    await page.goto(`${host.url}/?session=${session.id}`)
    const secondUserRow = page.locator('.user-message-row').filter({ hasText: 'TURN_TWO_ORIGINAL' })
    await secondUserRow.hover()
    await secondUserRow.getByRole('button', { name: 'Edit message' }).click()
    const editForm = page.locator('.user-message-edit-form')
    const editBox = editForm.getByRole('textbox', { name: 'Edit message text' })
    await editBox.waitFor()
    await editBox.fill('TURN_TWO_EDITED updated prompt')
    await editForm.getByRole('button', { name: 'Save & resend' }).click()

    await page.waitForURL(url => {
      const current = Number(url.searchParams.get('session'))
      return Number.isInteger(current) && current !== session.id && current !== regenSessionId
    })
    await page.getByText(/Reply #4 \[hasTurn1=true\] for: TURN_TWO_EDITED/).waitFor({ timeout: 10_000 })
    // Original session stayed untouched
    const originalSnap = await eventUntil(host, session.id, s => !s.busy)
    assert.equal(originalSnap.messages.some(m => m.text?.includes('TURN_TWO_EDITED')), false)

    // 4. Single Esc while running shows the stop hint pill and auto-clears
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    await composer.fill('HOLD_FOR_ESC_HINT please wait')
    await page.keyboard.press('Enter')
    await page.getByText('Working on slow request…').waitFor({ timeout: 10_000 })

    await page.keyboard.press('Escape')
    const escPill = page.locator('.esc-stop-pill')
    await escPill.waitFor({ timeout: 3_000 })
    assert.equal((await escPill.textContent())?.trim(), 'Press Esc again to stop')

    // Auto-clears after 550ms window
    await escPill.waitFor({ state: 'hidden', timeout: 3_000 })

    // Release mock stream cleanly
    mock.releaseHold()
  } finally {
    await browser?.close()
    await temporary.close()
    await mock.close()
  }
})
