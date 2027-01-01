import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

async function assertTrashTrigger(page, trigger, red) {
  const paint = () => trigger.evaluate(async element => {
    await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
    const { backgroundColor, color, outlineStyle, outlineOffset } = getComputedStyle(element)
    return { backgroundColor, color, outlineStyle, outlineOffset, ink: getComputedStyle(document.body).color }
  })
  await page.mouse.move(1, 1)
  const idle = await paint()
  assert.equal(idle.color, idle.ink)
  assert.equal(idle.backgroundColor, 'rgba(0, 0, 0, 0)')
  const bounds = await trigger.boundingBox()
  assert.equal(bounds.width, 32)
  assert.equal(bounds.height, 32)
  await trigger.hover()
  const hover = await paint()
  assert.equal(hover.color, red)
  assert.equal(hover.backgroundColor, idle.backgroundColor)
  await page.keyboard.press('Tab')
  await trigger.focus()
  const focus = await paint()
  assert.equal(focus.outlineStyle, 'solid')
  assert.equal(focus.outlineOffset, '-2px')
}

test('Chrome keeps the sidebar and New chat logos at compact sizes', { timeout: 25_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    const logos = [['.brand img', 24], ['.welcome img', 32]]
    for (const [selector, size] of logos) {
      const logo = page.locator(selector)
      await logo.waitFor()
      const { width, height } = await logo.boundingBox()
      assert.deepEqual([width, height], [size, size], selector)
      assert.equal(await logo.getAttribute('width'), String(size))
      assert.equal(await logo.getAttribute('height'), String(size))
    }
  } finally { await browser?.close(); await working.close() }
})

test('Chrome keeps chat header controls inside the available pane with long names', { timeout: 25_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    await json(host, `/workspaces/${workspace.id}/rename`, { body: { label: 'Long research workspace ' + 'W'.repeat(45) } })
    const profile = await json(host, '/profiles', { status: 201, body: {
      name: 'Standardization Researcher ' + 'P'.repeat(40), description: '', instructions: 'Review changes.', skillIds: [], mcpServers: [],
    } })
    const { sandboxPolicy } = await json(host, '/settings')
    await json(host, '/settings/sandbox', { body: { ...sandboxPolicy, enabled: true } })
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, profile: profile.id } })
    await json(host, `/sessions/${session.id}/rename`, { body: { title: '研究论文修改与优化'.repeat(12) } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url + '?session=' + session.id)
    const header = page.locator('.conversation > header')
    await header.locator('.chat-files-toggle').waitFor()
    await header.getByRole('tab', { name: 'Trace' }).waitFor()
    await header.locator('.topbar-sandbox').waitFor()
    const assertFits = async () => {
      const result = await header.evaluate(element => {
        const pane = element.closest('.main-pane').getBoundingClientRect()
        const bounds = element.getBoundingClientRect()
        const controls = [...element.querySelectorAll('button')].map(button => {
          const rect = button.getBoundingClientRect()
          return { name: button.getAttribute('aria-label') || button.textContent, left: rect.left, right: rect.right, width: rect.width }
        })
        const composer = element.parentElement.querySelector('.composer-area').getBoundingClientRect()
        return { paneLeft: pane.left, paneRight: pane.right, headerRight: bounds.right,
          composerCenter: (composer.left + composer.right) / 2, composerWidth: composer.width, controls }
      })
      assert.ok(result.headerRight <= result.paneRight + 1, JSON.stringify(result))
      assert.ok(result.composerWidth <= 912, JSON.stringify(result))
      assert.ok(Math.abs(result.composerCenter - (result.paneLeft + result.paneRight) / 2) <= 1, JSON.stringify(result))
      for (const control of result.controls) {
        assert.ok(control.left >= result.paneLeft && control.right <= result.paneRight && control.width >= 28, JSON.stringify(result))
      }
    }
    for (const width of [1440, 1280, 1024, 800, 711]) {
      await page.setViewportSize({ width, height: 800 })
      await assertFits()
      await page.getByRole('button', { name: 'Collapse sidebar' }).click()
      await assertFits()
      await page.getByRole('button', { name: 'Expand sidebar' }).click()
    }
    await page.setViewportSize({ width: 390, height: 800 })
    await assertFits()
    await header.locator('.chat-files-toggle').click()
    assert.equal(await header.locator('.chat-files-toggle').getAttribute('aria-expanded'), 'true')
  } finally { await browser?.close(); await working.close() }
})

test('sidebar menus and icon buttons use a hover fill and retain an inset keyboard focus ring', { timeout: 25_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.goto(host.url)
    const menu = page.getByRole('button', { name: 'Automations', exact: true })
    const icon = page.getByRole('button', { name: 'Search workspaces and sessions' })
    const tokens = await page.evaluate(() => {
      const probe = document.createElement('span')
      probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none'
      document.body.append(probe)
      probe.style.color = 'var(--accent)'
      const accent = getComputedStyle(probe).color
      probe.style.color = 'var(--muted)'
      const muted = getComputedStyle(probe).color
      probe.style.backgroundColor = 'var(--hover)'
      const hover = getComputedStyle(probe).backgroundColor
      probe.style.backgroundColor = 'var(--selected)'
      const selected = getComputedStyle(probe).backgroundColor
      probe.remove()
      return { accent, muted, hover, selected }
    })
    const paint = locator => locator.evaluate(async element => {
      await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
      const { backgroundColor, borderTopColor, boxShadow, outlineStyle, outlineOffset, outlineColor } = getComputedStyle(element)
      return { backgroundColor, borderTopColor, boxShadow, outlineStyle, outlineOffset, outlineColor }
    })
    const transparent = 'rgba(0, 0, 0, 0)'
    for (const target of [menu, icon]) {
      await target.hover()
      const hover = await paint(target)
      assert.equal(hover.backgroundColor, tokens.hover)
      assert.equal(hover.borderTopColor, transparent)
      assert.equal(hover.outlineStyle, 'none')
      assert.equal(hover.boxShadow, 'none')
    }
    await menu.click()
    await page.mouse.move(700, 300)
    assert.equal(await menu.getAttribute('aria-current'), 'page')
    assert.equal((await paint(menu)).backgroundColor, tokens.selected)
    assert.equal((await paint(menu)).borderTopColor, transparent)
    assert.equal((await paint(menu)).outlineStyle, 'none')

    await page.keyboard.press('Tab')
    assert.equal(await icon.evaluate(element => document.activeElement === element), true)
    const focus = await paint(icon)
    assert.equal(focus.borderTopColor, transparent)
    assert.equal(focus.outlineStyle, 'solid')
    assert.equal(focus.outlineOffset, '-2px')
    assert.equal(focus.outlineColor, tokens.accent)

    const [workspace] = await json(host, '/workspaces')
    const profile = await json(host, '/profiles', { status: 201, body: {
      name: 'Review profile', description: '', instructions: 'Review changes.', skillIds: [], mcpServers: [],
    } })
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, profile: profile.id } })
    await page.goto(host.url + '?session=' + session.id)
    const topbar = page.locator('.conversation > header')
    await topbar.getByText(profile.name, { exact: true }).waitFor()
    const meta = topbar.locator('.topbar-meta')
    assert.deepEqual(await meta.evaluateAll(elements => elements.map(element => {
      const style = getComputedStyle(element)
      return [element.textContent, style.color, style.fontSize, style.gap, style.cursor,
        element.querySelector('svg')?.getAttribute('aria-hidden')]
    })), [[profile.name, tokens.muted, '13px', '6px', 'auto', 'true'],
      [workspace.label, tokens.muted, '13px', '6px', 'auto', 'true']])
    assert.equal(await topbar.locator('.topbar-profile svg.lucide-user-round').count(), 1)
    assert.equal(await topbar.getByRole('button', { name: profile.name, exact: true }).count(), 0)
    assert.equal(await topbar.locator('select').count(), 0)

  } finally { await browser?.close(); await working.close() }
})

test('pointer focus stays ring-free in Chat files and registry dialogs while keyboard focus keeps the ring', { timeout: 60_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const settle = locator => locator.evaluate(async element => {
      await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
    })
    const tokens = () => page.evaluate(() => {
      const probe = document.createElement('span')
      probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none'
      document.body.append(probe)
      probe.style.color = 'var(--accent)'
      const accent = getComputedStyle(probe).color
      probe.style.backgroundColor = 'var(--hover)'
      const hover = getComputedStyle(probe).backgroundColor
      probe.remove()
      return { accent, hover }
    })
    const activeFocus = () => page.evaluate(() => {
      const element = document.activeElement
      const style = getComputedStyle(element)
      return {
        role: element?.getAttribute('role'), text: element?.textContent?.trim().slice(0, 24),
        focusVisible: element?.matches(':focus-visible'), modality: document.documentElement.dataset.inputModality,
        outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineColor: style.outlineColor,
        outlineOffset: style.outlineOffset,
      }
    })

    await page.goto(`${host.url}?page=plugins&tab=discover&kind=skill`)
    await page.getByRole('tab', { name: 'Discover', exact: true }).waitFor()
    const registries = page.getByRole('button', { name: 'Registries', exact: true })
    await registries.waitFor()
    const dialog = page.locator('.control-dialog')
    const { accent } = await tokens()

    await registries.click()
    await dialog.waitFor()
    const openedByPointer = await activeFocus()
    assert.equal(openedByPointer.modality, 'pointer')
    assert.equal(openedByPointer.outlineStyle, 'none')
    assert.equal(await dialog.evaluate(element => getComputedStyle(element).outlineStyle), 'none')
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    await dialog.waitFor({ state: 'hidden' })
    const closedByPointer = await activeFocus()
    assert.equal(closedByPointer.modality, 'pointer')
    assert.equal(closedByPointer.role, null)
    assert.equal(closedByPointer.text, 'Registries')
    assert.equal(closedByPointer.outlineStyle, 'none')
    assert.equal(await page.getByRole('tabpanel', { name: 'Discover' }).evaluate(element => getComputedStyle(element).outlineStyle), 'none')

    await registries.focus()
    await page.keyboard.press('Enter')
    await dialog.waitFor()
    const openedByKeyboard = await activeFocus()
    assert.equal(openedByKeyboard.modality, 'keyboard')
    assert.equal(openedByKeyboard.outlineStyle, 'solid')
    assert.equal(openedByKeyboard.outlineColor, accent)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    const closedByKeyboard = await activeFocus()
    assert.equal(closedByKeyboard.text, 'Registries')
    assert.equal(closedByKeyboard.focusVisible, true)
    assert.equal(closedByKeyboard.outlineStyle, 'solid')
    assert.equal(closedByKeyboard.outlineColor, accent)

    await page.goto(`${host.url}?session=${session.id}`)
    const toggle = page.locator('.chat-files-toggle')
    const panel = page.locator('.chat-files')
    await toggle.waitFor()
    const { hover } = await tokens()
    const togglePaint = () => toggle.evaluate(element => {
      const style = getComputedStyle(element)
      return {
        expanded: element.getAttribute('aria-expanded'), backgroundColor: style.backgroundColor,
        borderTopColor: style.borderTopColor, outlineStyle: style.outlineStyle,
      }
    })

    await toggle.click()
    await page.locator('.chat-files[open]').waitFor()
    await page.mouse.move(1, 1)
    await settle(toggle)
    const openPaint = await togglePaint()
    assert.equal(openPaint.expanded, 'true')
    assert.equal(openPaint.backgroundColor, hover)
    assert.equal(openPaint.borderTopColor, 'rgba(0, 0, 0, 0)')
    assert.equal(openPaint.outlineStyle, 'none')
    assert.equal(await panel.evaluate(element => getComputedStyle(element).outlineStyle), 'none')
    assert.equal(await panel.evaluate(element =>
      getComputedStyle(element).borderLeftColor === getComputedStyle(document.querySelector('.sidebar')).borderRightColor), true)

    await toggle.click()
    await panel.waitFor({ state: 'hidden' })
    await page.mouse.move(1, 1)
    await settle(toggle)
    await page.waitForTimeout(250)
    const closedPaint = await togglePaint()
    assert.equal(closedPaint.expanded, 'false')
    assert.equal(closedPaint.backgroundColor, 'rgba(0, 0, 0, 0)')
    assert.equal(closedPaint.outlineStyle, 'none')

    await toggle.focus()
    await page.keyboard.press('Enter')
    await page.locator('.chat-files[open]').waitFor()
    assert.equal(await panel.evaluate(element => getComputedStyle(element).outlineStyle), 'none')
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.classList.contains('chat-files-toggle'))
    const toggleKeyboard = await toggle.evaluate(element => {
      const style = getComputedStyle(element)
      return { focused: element === document.activeElement, outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth, outlineColor: style.outlineColor }
    })
    assert.equal(toggleKeyboard.focused, true)
    assert.equal(toggleKeyboard.outlineStyle, 'solid')
    assert.equal(toggleKeyboard.outlineWidth, '2px')
    assert.equal(toggleKeyboard.outlineColor, accent)

    for (const palette of ['meta', 'pinterest', 'apple']) {
      await page.evaluate(value => { document.documentElement.dataset.palette = value }, palette)
      const paletteAccent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent'))
      assert.ok(paletteAccent.trim())
      await toggle.click()
      await page.locator('.chat-files[open]').waitFor()
      await settle(toggle)
      assert.equal((await togglePaint()).outlineStyle, 'none', palette)
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
      await page.waitForFunction(() => document.activeElement?.classList.contains('chat-files-toggle'))
      assert.equal((await togglePaint()).outlineStyle, 'solid', palette)
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('.chat-files-toggle').click()
    await page.locator('.chat-files[open]').waitFor()
    assert.equal(await toggle.evaluate(element => getComputedStyle(element).outlineStyle), 'none')
    assert.equal(await panel.evaluate(element => getComputedStyle(element).outlineStyle), 'none')
  } finally { await browser?.close(); await working.close() }
})

test('Chrome sidebar items keep one text color on hover across themes', { timeout: 90_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const selected = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    const other = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    await json(host, `/sessions/${selected.id}/rename`, { body: { title: 'Selected session' } })
    await json(host, `/sessions/${other.id}/rename`, { body: { title: 'Other session' } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ colorScheme: 'light', reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } })
    await page.goto(host.url + '?session=' + selected.id)
    await page.locator('.session-record .session-item.active').waitFor()

    const inspect = locator => locator.evaluate(async element => {
      await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
      const probe = document.createElement('span')
      probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none'
      document.body.append(probe)
      probe.style.color = 'var(--ink)'
      const ink = getComputedStyle(probe).color
      probe.style.color = 'var(--muted)'
      const muted = getComputedStyle(probe).color
      probe.style.backgroundColor = 'var(--hover)'
      const hover = getComputedStyle(probe).backgroundColor
      probe.style.backgroundColor = 'var(--selected)'
      const selectedBackground = getComputedStyle(probe).backgroundColor
      probe.remove()
      const style = getComputedStyle(element)
      const svg = element.querySelector('svg')
      return {
        color: style.color,
        backgroundColor: style.backgroundColor,
        svgColor: svg ? getComputedStyle(svg).color : null,
        ink,
        muted,
        hover,
        selectedBackground,
        selected: element.matches('.active, [aria-current="page"], [aria-pressed="true"]'),
      }
    })

    for (const theme of ['meta', 'pinterest', 'apple']) {
      for (const mode of ['light', 'dark']) {
        await page.evaluate(({ theme, mode }) => {
          localStorage.setItem('ohmyagent.appearance', JSON.stringify({ theme, appearance: mode }))
        }, { theme, mode })
        await page.reload()
        await page.waitForFunction(({ theme, mode }) =>
          document.documentElement.dataset.palette === theme &&
          document.documentElement.dataset.appearance === mode, { theme, mode })
        await page.locator('.session-record .session-item.active').waitFor()

        const targets = [
          ['panel link', page.getByRole('button', { name: 'Automations', exact: true })],
          ['settings entry', page.locator('.sidebar-footer .sidebar-settings-link')],
          ['light mode button', page.locator('.sidebar-color-mode[data-mode="light"]')],
          ['dark mode button', page.locator('.sidebar-color-mode[data-mode="dark"]')],
          ['system mode button', page.locator('.sidebar-color-mode[data-mode="system"]')],
          ['workspace row', page.locator('.workspace-row > .session-item').first()],
          ['session row', page.getByRole('button', { name: 'Other session', exact: true })],
          ['selected session row', page.locator('.session-record .session-item.active')],
        ]

        const heading = await inspect(page.locator('.workspace-section h2').first())
        assert.equal(heading.color, heading.muted, `${theme} ${mode} workspace heading should stay muted`)
        assert.notEqual(heading.muted, heading.ink, `${theme} ${mode} muted token should differ from ink`)

        for (const [label, target] of targets) {
          const context = `${theme} ${mode} ${label}`
          await page.mouse.move(900, 400)
          const idle = await inspect(target)
          assert.equal(idle.color, idle.ink, `${context} idle color`)
          if (idle.svgColor !== null) assert.equal(idle.svgColor, idle.ink, `${context} idle icon color`)
          if (idle.selected) assert.equal(idle.backgroundColor, idle.selectedBackground, `${context} idle selected background`)
          else assert.equal(idle.backgroundColor, 'rgba(0, 0, 0, 0)', `${context} idle background`)

          await target.hover()
          const hover = await inspect(target)
          assert.equal(hover.color, idle.color, `${context} hover must keep text color`)
          if (hover.svgColor !== null) assert.equal(hover.svgColor, idle.svgColor, `${context} hover must keep icon color`)
          assert.equal(hover.backgroundColor,
            idle.selected ? idle.selectedBackground : hover.hover,
            `${context} hover background`)
        }
      }
    }
  } finally { await browser?.close(); await working.close() }
})

test('Chrome model picker requires explicit OpenRouter activation', { timeout: 25_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start({ providerEnv: { OPENROUTER_API_KEY: 'fixture-openrouter-key' } })
    const { providers } = await json(host, '/models')
    const openrouter = providers.find(provider => provider.id === 'openrouter')
    assert.equal(openrouter.configured, true)
    assert.equal(openrouter.enabled, false)
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage()
    await page.goto(host.url)
    const picker = page.getByRole('button', { name: /^Select model/ })
    async function checkPicker(visible) {
      await picker.click()
      const search = page.getByRole('searchbox', { name: 'Search models' })
      await search.fill('OpenRouter')
      if (visible) await page.locator('.model-groups section[aria-label="OpenRouter"]').waitFor()
      else await page.getByText('No matching models.').waitFor()
      await search.press('Escape')
    }
    await checkPicker(false)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Add provider', exact: true }).click()
    await chooseOption(settings.getByRole('combobox', { name: 'Provider', exact: true }), 'openrouter')
    await settings.getByRole('button', { name: 'Add', exact: true }).click()
    await settings.getByRole('button', { name: 'Remove from list OpenRouter' }).waitFor()
    await page.keyboard.press('Escape')
    await checkPicker(true)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'Remove from list OpenRouter' }).click()
    await settings.getByRole('button', { name: 'Remove from list OpenRouter' }).waitFor({ state: 'hidden' })
    await page.keyboard.press('Escape')
    await checkPicker(false)
  } finally { await browser?.close(); await working.close() }
})

test('Chrome saves, streams from, and deletes all three custom provider protocols', { timeout: 40_000 }, async () => {
  const working = await fixture()
  const requests = []
  const endpoint = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const payload = JSON.parse(body)
    requests.push({ path: new URL(request.url, 'http://127.0.0.1').pathname, headers: request.headers, model: payload.model, stream: payload.stream })
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    if (request.url === '/openai/v1/chat/completions') {
      const frame = (delta, finish_reason) => ({
        id: 'chatcmpl-fixture', object: 'chat.completion.chunk', created: 1, model: payload.model,
        choices: [{ index: 0, delta, finish_reason }],
      })
      response.end([
        `data: ${JSON.stringify(frame({ role: 'assistant', content: 'OpenAI fixture reply' }, null))}`,
        `data: ${JSON.stringify(frame({}, 'stop'))}`,
        'data: [DONE]', '',
      ].join('\n\n'))
      return
    }
    if (request.url === '/responses/v1/responses') {
      const item = { type: 'message', id: 'msg_responses', role: 'assistant',
        content: [{ type: 'output_text', text: 'Responses fixture reply', annotations: [] }] }
      const events = [
        { type: 'response.created', response: { id: 'resp_fixture' } },
        { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
        { type: 'response.content_part.added', part: { type: 'output_text', text: '' } },
        { type: 'response.output_text.delta', delta: 'Responses fixture reply' },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response: { id: 'resp_fixture', status: 'completed', output: [item],
          usage: { input_tokens: 1, output_tokens: 4 } } },
      ]
      response.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
      return
    }
    const frames = [
      { type: 'message_start', message: { id: 'msg_fixture', type: 'message', role: 'assistant', model: payload.model,
        content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Anthropic fixture reply' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } },
      { type: 'message_stop' },
    ]
    response.end(frames.map(frame => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join(''))
  })
  let browser
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const base = `http://127.0.0.1:${endpoint.address().port}`
    const cases = [
      { name: 'Local OpenAI', route: '/openai/v1/chat/completions', api: 'openai-completions', model: 'local-openai', reply: 'OpenAI fixture reply' },
      { name: 'Local Anthropic', route: '/anthropic/v1/messages', api: 'anthropic-messages', model: 'local-anthropic',
        reply: 'Anthropic fixture reply', key: 'fixture-secret-key', header: 'fixture-secret-header' },
      { name: 'Local Responses', route: '/responses/v1/responses', api: 'openai-responses',
        model: 'local-responses', reply: 'Responses fixture reply' },
    ]
    let host = await working.start()
    const invalid = { name: 'Invalid configuration', baseUrl: 'invalid URL', api: 'openai-completions',
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 1024 }] }
    for (const overrides of [
      {}, { baseUrl: 'file:///tmp/model' }, { baseUrl: 'https://example.com?key=fixture' },
      { baseUrl: base, models: [] }, { baseUrl: base, models: [...invalid.models, ...invalid.models] },
    ]) {
      await json(host, '/models/custom-provider', { status: 400, body: { ...invalid, ...overrides } })
    }
    assert.ok(!(await json(host, '/models')).providers.some(item => item.custom))
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage()
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })

    for (const provider of cases) {
      await settings.getByRole('button', { name: 'Add custom provider' }).click()
      await settings.getByLabel('Provider name').fill(provider.name)
      await settings.getByLabel('Endpoint URL').fill(base + provider.route)
      await chooseOption(settings.getByLabel('Protocol'), provider.api)
      await settings.getByLabel('Model ID').fill(provider.model)
      await settings.getByLabel('Model name').fill(provider.model)
      await settings.getByLabel('Context window').fill('8192')
      await settings.getByLabel('Max output tokens').fill('1024')
      if (provider.key) {
        await settings.getByLabel('API key (optional)').fill(provider.key)
        await settings.getByText('Advanced settings', { exact: true }).click()
        await settings.getByLabel('Request headers (optional JSON)').fill(JSON.stringify({ 'X-Gateway': provider.header }))
      }
      const saved = page.waitForResponse(response => response.url().endsWith('/api/models/custom-provider'))
      await settings.getByRole('button', { name: 'Save provider' }).click()
      const response = await saved
      assert.equal(response.status(), 200)
      assert.doesNotMatch(await response.text(), /fixture-secret/)
      await settings.getByRole('button', { name: 'Remove provider ' + provider.name }).waitFor()
    }

    await settings.getByRole('button', { name: 'Edit Local Anthropic', exact: true }).click()
    assert.equal(await settings.getByLabel('Model ID').inputValue(), 'local-anthropic')
    assert.equal(await settings.getByLabel('API key (optional)').inputValue(), '')
    await settings.getByRole('button', { name: 'Add model', exact: true }).click()
    const addedModel = settings.getByRole('group', { name: 'Model 2' })
    await addedModel.getByLabel('Model ID').fill('local-anthropic-second')
    await addedModel.getByLabel('Model name').fill('Second Anthropic model')
    await addedModel.getByLabel('Context window').fill('8192')
    await addedModel.getByLabel('Max output tokens').fill('1024')
    await settings.getByRole('button', { name: 'Save provider' }).click()
    await settings.getByRole('button', { name: 'Save provider' }).waitFor({ state: 'hidden' })

    await host.stop()
    host = await working.start()
    const data = await json(host, '/models')
    assert.doesNotMatch(JSON.stringify(data), /fixture-secret/)
    await page.goto(host.url)
    for (const provider of cases) {
      const entry = data.providers.find(item => item.name === provider.name)
      assert.equal(entry.custom.api, provider.api)
      assert.equal(entry.enabled && entry.configured, true)
      assert.equal(entry.stored, Boolean(provider.key))
      const picker = page.getByRole('button', { name: /^Select model/ })
      await picker.click()
      if (provider.key) await page.getByRole('button', { name: 'Second Anthropic model', exact: true }).waitFor()
      await page.getByRole('button', { name: provider.model, exact: true }).click()
      await page.getByRole('textbox', { name: 'Message' }).fill('Hello from the custom provider test')
      await page.getByRole('button', { name: 'Send message', exact: true }).click()
      await page.getByText(provider.reply, { exact: true }).waitFor()
      const request = requests.at(-1)
      assert.equal(request.path, provider.route)
      assert.equal(request.model, provider.model)
      assert.equal(request.stream, true)
      assert.equal(request.headers.authorization, undefined)
      assert.equal(request.headers['x-api-key'], provider.key)
      assert.equal(request.headers['x-gateway'], provider.header)
      await page.getByRole('button', { name: 'New chat', exact: true }).click()
    }

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'Edit Local Responses', exact: true }).click()
    assert.equal(await settings.getByRole('combobox', { name: 'Protocol' }).getAttribute('data-value'), 'openai-responses')
    await settings.getByLabel('Endpoint URL').fill(base + '/responses/v1')
    await settings.getByRole('button', { name: 'Save provider' }).click()
    await settings.getByRole('button', { name: 'Save provider' }).waitFor({ state: 'hidden' })
    assert.equal((await json(host, '/models')).providers.find(item => item.name === 'Local Responses').custom.baseUrl,
      base + '/responses/v1')
    await page.keyboard.press('Escape')

    const custom = data.providers.find(item => item.name === cases[1].name)
    await json(host, '/models/default', { body: { provider: custom.id, modelId: cases[1].model } })
    await json(host, '/models/provider', { body: { provider: 'deepseek', fields: { key: 'fixture-secret-deepseek' }, add: true } })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    for (const provider of [...cases, { name: 'DeepSeek' }]) {
      const trash = settings.getByRole('button', { name: 'Remove provider ' + provider.name })
      await trash.locator('svg.lucide-trash-2').waitFor()
      await trash.click()
      const dialog = page.getByRole('dialog', { name: 'Remove provider?' })
      await dialog.getByRole('button', { name: 'Remove', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      await settings.getByRole('button', { name: 'Remove provider ' + provider.name }).waitFor({ state: 'hidden' })
    }
    await host.stop()
    host = await working.start()
    const after = await json(host, '/models')
    assert.ok(!after.providers.some(item => item.custom))
    assert.equal(after.providers.find(item => item.id === 'deepseek').stored, false)
    assert.ok(!after.managedProviders.includes('deepseek'))
    assert.notEqual(after.selected.provider, custom.id)
    assert.ok(!after.managedProviders.includes(custom.id))
    assert.doesNotMatch(await readFile(join(working.data, 'preferences.json'), 'utf8'), /fixture-secret/)
  } finally {
    await browser?.close()
    await working.close()
    if (endpoint.listening) await new Promise(resolve => endpoint.close(resolve))
  }
})

test('Chrome pins chats within their workspace and restores order after restart', { timeout: 35_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start()
    const [first, second] = await json(host, '/workspaces')
    const create = workspace => json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    const oldest = await create(first)
    const newest = await create(first)
    const other = await create(second)

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage()
    const group = label => page.locator('.workspace-group').filter({ has: page.locator('.workspace-row').getByRole('button', { name: label, exact: true }) })
    const rows = group(first.label).locator('.session-record')
    async function checkOrder(...ids) {
      for (const [index, id] of ids.entries()) {
        const row = rows.nth(index)
        await row.getByRole('button', { name: 'New session', exact: true }).click()
        assert.equal(Number(new URL(page.url()).searchParams.get('session')), id)
      }
    }
    async function pin(row, id, value) {
      const updated = page.waitForResponse(response => response.url().endsWith(`/api/sessions/${id}/pin`))
      await row.hover()
      await row.getByRole('button', { name: 'Pin chat: New session' }).click()
      const response = await updated
      assert.equal(response.status(), 200, await response.text())
      const change = await response.json()
      assert.equal(typeof change.pinnedAt === 'number', value)
      return change.pinnedAt
    }
    await page.goto(host.url + '?session=' + oldest.id)
    await rows.first().waitFor()
    assert.equal(await rows.first().getByRole('button', { name: 'New session', exact: true }).locator('svg').count(), 0)
    assert.equal(await group(first.label).locator('.workspace-row .lucide-folder').count(), 1)
    await checkOrder(newest.id, oldest.id)
    const olderPin = rows.last().getByRole('button', { name: 'Pin chat: New session' })
    await page.getByRole('textbox', { name: 'Message' }).focus()
    await page.locator('main').hover()
    assert.equal(await olderPin.evaluate(element => getComputedStyle(element).opacity), '0')
    await olderPin.focus()
    assert.equal(await olderPin.evaluate(element => getComputedStyle(element).opacity), '1')
    const pinBounds = await olderPin.boundingBox()
    const trashBounds = await rows.last().getByRole('button', { name: 'Chat actions for New session' }).boundingBox()
    assert.equal(pinBounds.x + pinBounds.width, trashBounds.x)
    const firstPin = await pin(rows.last(), oldest.id, true)
    await rows.first().getByRole('button', { name: 'Pin chat: New session', pressed: true }).waitFor()
    await checkOrder(oldest.id, newest.id)
    assert.ok(await pin(rows.last(), newest.id, true) > firstPin)
    await page.getByRole('button', { name: `Expand ${second.label}` }).click()
    assert.equal(await group(second.label).getByRole('button', { name: 'Pin chat: New session', pressed: false }).count(), 1)
    await checkOrder(newest.id, oldest.id)

    await host.stop()
    host = await working.start()
    await page.goto(host.url + '?session=' + oldest.id)
    assert.equal((await json(host, '/sessions')).find(item => item.id === other.id).pinnedAt, undefined)
    await rows.last().getByRole('button', { name: 'Pin chat: New session', pressed: true }).waitFor()
    await checkOrder(newest.id, oldest.id)
    await pin(rows.first(), newest.id, false)
    await rows.first().getByRole('button', { name: 'Pin chat: New session', pressed: true }).waitFor()
    await checkOrder(oldest.id, newest.id)
    await pin(rows.first(), oldest.id, false)
    await rows.first().getByRole('button', { name: 'Pin chat: New session', pressed: false }).waitFor()
    await checkOrder(newest.id, oldest.id)
  } finally { await browser?.close(); await working.close() }
})

test('Chrome workspace actions open drafts, rename, and regroup chats after removal', { timeout: 40_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start()
    const [project, other] = await json(host, '/workspaces')
    const fallback = await json(host, '/workspaces/default', { body: { path: other.path } })
    const session = await json(host, '/sessions', { status: 201, body: { workspace: project.id } })
    await json(host, `/sessions/${session.id}/pin`, { body: { pinned: true } })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ reducedMotion: 'reduce' })
    const group = label => page.locator('.workspace-group').filter({
      has: page.locator('.workspace-row').getByRole('button', { name: label, exact: true }),
    })
    const actions = label => page.getByRole('button', { name: `Workspace actions for ${label}`, exact: true })
    const menu = label => page.getByRole('list', { name: `Workspace actions for ${label}`, exact: true })
    const picker = page.getByRole('combobox', { name: 'Workspace' })
    const message = page.getByRole('textbox', { name: 'Message' })
    await page.goto(host.url + '?session=' + session.id)
    const row = group(project.label).locator('.workspace-row')
    const newChat = page.getByRole('button', { name: `New chat in ${project.label}` })
    const opacity = button => button.evaluate(element => getComputedStyle(element.parentElement).opacity)
    assert.equal(await opacity(actions(project.label)), '0')
    await row.hover()
    assert.equal(await opacity(actions(project.label)), '1')
    assert.equal(await opacity(newChat), '1')
    await newChat.click()
    await picker.waitFor()
    assert.equal(await picker.getAttribute('data-value'), project.id)
    assert.equal(new URL(page.url()).searchParams.has('session'), false)
    assert.equal((await json(host, '/sessions')).length, 1)
    await message.fill('Draft to replace')
    await row.hover()
    await newChat.click()
    assert.equal(await message.inputValue(), '')

    await page.mouse.move(600, 200)
    await actions(project.label).focus()
    assert.equal(await opacity(actions(project.label)), '1')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Tab')
    const rename = page.getByRole('button', { name: 'Rename', exact: true })
    assert.equal(await rename.evaluate(element => element === document.activeElement), true)
    await page.keyboard.press('Enter')
    const renameDialog = page.getByRole('dialog', { name: 'Rename workspace' })
    assert.equal(await renameDialog.getByRole('textbox', { name: 'Name' }).inputValue(), project.label)
    const renamed = 'Renamed project'
    await renameDialog.getByRole('textbox', { name: 'Name' }).fill(renamed)
    await renameDialog.getByRole('button', { name: 'Save', exact: true }).click()
    await renameDialog.waitFor({ state: 'hidden' })
    await group(renamed).waitFor()
    assert.equal(await picker.getAttribute('data-value'), project.id)
    assert.deepEqual((await json(host, '/workspaces')).find(item => item.id === project.id), { ...project, label: renamed })

    await actions(fallback.label).focus()
    await actions(fallback.label).press('Enter')
    await menu(fallback.label).waitFor()
    assert.equal(await menu(fallback.label).getByRole('button', { name: 'Delete workspace', exact: true }).count(), 0)
    await page.keyboard.press('Escape')
    await menu(fallback.label).waitFor({ state: 'hidden' })
    await json(host, `/workspaces/${fallback.id}/remove`, { body: {}, status: 409 })

    await page.goto(host.url + '?session=' + session.id)
    await group(renamed).locator('.workspace-row').hover()
    await actions(renamed).click()
    const remove = menu(renamed).getByRole('button', { name: 'Delete workspace', exact: true })
    const menuBox = await remove.boundingBox()
    const triggerBox = await actions(renamed).boundingBox()
    assert.ok(menuBox.y > triggerBox.y && menuBox.x < triggerBox.x + triggerBox.width)
    const confirm = page.getByRole('dialog', { name: 'Remove workspace?' })
    await remove.click()
    await confirm.getByText(renamed, { exact: true }).waitFor()
    await confirm.getByText(fallback.label, { exact: true }).waitFor()
    await confirm.getByText(/The folder and chats will be kept/).waitFor()
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await group(renamed).waitFor()
    await actions(renamed).press('Enter')
    await remove.click()
    await confirm.getByRole('button', { name: 'Remove', exact: true }).click()
    await confirm.waitFor({ state: 'hidden' })
    await group(renamed).waitFor({ state: 'detached' })
    const oldChat = group(fallback.label).getByRole('button', { name: 'New session', exact: true })
    await oldChat.waitFor()
    assert.equal(await oldChat.getAttribute('aria-current'), 'page')
    assert.equal(await readFile(join(project.path, 'example.txt'), 'utf8'), 'A local test fixture\n')

    await host.stop()
    host = await working.start()
    await page.goto(host.url + '?session=' + session.id)
    await oldChat.waitFor()
    assert.equal(await group(renamed).count(), 0)
    assert.equal((await json(host, '/sessions')).find(item => item.id === session.id).workspace, fallback.id)
    assert.ok((await json(host, `/sessions/${session.id}/commands`)).some(item => item.name === 'skill:explain-fixture'))
    await json(host, '/sessions', { status: 404, body: { workspace: project.id } })

    const touch = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    await touch.goto(host.url)
    await touch.getByRole('button', { name: 'Open navigation' }).tap()
    const touchAction = touch.getByRole('button', { name: `Workspace actions for ${fallback.label}`, exact: true })
    assert.equal(await opacity(touchAction), '1')
    await touchAction.tap()
    await touch.getByRole('button', { name: 'Rename', exact: true }).waitFor()
  } finally { await browser?.close(); await working.close() }
})

async function assertWorkspaceChooserStyle(page, path, chooser) {
  await chooser.waitFor()
  assert.equal(await chooser.evaluate(button => getComputedStyle(button).borderTopWidth), '1px')
  assert.equal(await chooser.evaluate(button => getComputedStyle(button).boxShadow), 'none')
  await path.focus()
  await page.keyboard.press('Tab')
  assert.deepEqual(await chooser.evaluate(button => {
    const style = getComputedStyle(button)
    return [button === document.activeElement, style.outlineStyle, style.outlineWidth, style.outlineOffset]
  }), [true, 'solid', '2px', '-2px'])
  assert.equal(await chooser.evaluate(button => button.scrollWidth <= button.clientWidth), true)
  const [pathBox, chooserBox] = await Promise.all([path.boundingBox(), chooser.boundingBox()])
  assert.ok(pathBox && chooserBox)
  assert.ok(Math.abs(pathBox.height - chooserBox.height) <= 1, `expected matching height, got path=${pathBox.height} chooser=${chooserBox.height}`)
}

test('Chrome Add workspace uses the folder choice and supports manual paths', { timeout: 25_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const selectedPath = join(working.projects, 'Local  project ')
    const secondPath = join(working.projects, 'Other folder')
    await Promise.all([mkdir(selectedPath), mkdir(secondPath)])
    const choices = [null, { path: selectedPath, label: 'Local_project_' }, { path: secondPath, label: 'Other_folder' }]
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })
    await page.route('**/api/settings', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...await response.json(), canChooseWorkspaceFolder: true } })
    })
    await page.route('**/api/workspaces/choose-folder', async route => {
      assert.equal(route.request().method(), 'POST')
      await route.fulfill({ json: { selection: choices.shift() } })
    })
    await page.goto(host.url)
    const openDialog = async () => {
      await page.getByRole('button', { name: 'Open navigation' }).click()
      await page.getByRole('button', { name: 'Add workspace', exact: true }).click()
    }
    const dialog = page.getByRole('dialog', { name: 'Add workspace' })
    const path = dialog.getByRole('textbox', { name: 'Folder path' })
    const name = dialog.getByRole('textbox', { name: 'Name' })
    const chooser = dialog.getByRole('button', { name: 'Choose folder…' })
    const add = dialog.getByRole('button', { name: 'Add', exact: true })
    async function choose() {
      const response = page.waitForResponse(response => response.url().endsWith('/api/workspaces/choose-folder'))
      await chooser.click()
      await response
      await chooser.waitFor()
    }

    await openDialog()
    await page.waitForFunction(() => document.activeElement?.matches('.workspace-folder-path'))
    await assertWorkspaceChooserStyle(page, path, chooser)
    await path.fill('Unsubmitted folder path')
    await choose()
    assert.equal(await path.inputValue(), 'Unsubmitted folder path')
    assert.equal(await dialog.getByRole('checkbox').count(), 0)
    await choose()
    assert.equal(await path.inputValue(), selectedPath)
    assert.equal(await name.inputValue(), 'Local_project_')
    await add.click()
    await dialog.waitFor({ state: 'hidden' })
    const selectedWorkspace = (await json(host, '/workspaces')).find(item => item.label === 'Local_project_')
    assert.equal(selectedWorkspace?.path, await realpath(selectedPath))
    assert.equal((await page.getByRole('combobox', { name: 'Workspace' }).textContent()).trim(), selectedWorkspace.label)

    await openDialog()
    await choose()
    await name.fill('My workspace name')
    await add.click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal((await json(host, '/workspaces')).find(item => item.label === 'My workspace name')?.path, await realpath(secondPath))

    await page.unroute('**/api/settings')
    await page.route('**/api/settings', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...await response.json(), canChooseWorkspaceFolder: false } })
    })
    await page.reload()
    await openDialog()
    assert.equal(await chooser.count(), 0)
    const newFolder = join(working.projects, 'New project folder')
    await mkdir(newFolder)
    await path.fill(newFolder)
    await add.click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal((await json(host, '/workspaces')).find(item => item.label === 'New_project_folder')?.path, await realpath(newFolder))
    assert.equal(choices.length, 0)
  } finally { await browser?.close(); await working.close() }
})

test('Chrome Settings workspace picker stages the folder until Save', { timeout: 25_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const initial = await json(host, '/workspaces/default')
    const existing = await json(host, '/sessions', { body: {}, status: 201 })
    const selectedPath = join(working.projects, process.platform === 'win32' ? 'Default project' : 'Default project ')
    await mkdir(selectedPath)
    const selection = { path: selectedPath, label: 'Default_project' }
    const choices = [selection, null, selection]
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })
    await page.route('**/api/settings', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...await response.json(), canChooseWorkspaceFolder: true } })
    })
    await page.route('**/api/workspaces/choose-folder', route => route.fulfill({ json: { selection: choices.shift() } }))

    const dialog = page.getByRole('dialog', { name: 'Settings' })
    const path = dialog.getByRole('textbox', { name: 'Folder path' })
    const chooser = dialog.getByRole('button', { name: 'Choose folder…' })
    const save = dialog.getByRole('button', { name: 'Save workspace', exact: true })
    async function choose() {
      const response = page.waitForResponse(response => response.url().endsWith('/api/workspaces/choose-folder'))
      await chooser.click()
      await response
      await chooser.waitFor()
    }

    await page.goto(host.url + '?page=settings')
    await dialog.getByRole('button', { name: 'General', exact: true }).click()
    await page.waitForFunction(expected => document.querySelector('input:required')?.value === expected, initial.path)
    assert.equal(await save.isEnabled(), false)
    await assertWorkspaceChooserStyle(page, path, chooser)
    await choose()
    assert.equal(await path.inputValue(), selectedPath)
    assert.equal(await save.isEnabled(), true)
    assert.deepEqual(await json(host, '/workspaces/default'), initial)

    await page.reload()
    await dialog.getByRole('button', { name: 'General', exact: true }).click()
    await path.fill('unsaved path')
    await choose()
    assert.equal(await path.inputValue(), 'unsaved path')
    await choose()
    assert.equal(await path.inputValue(), selectedPath)
    await save.click()
    await dialog.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    const changed = await json(host, '/workspaces/default')
    assert.equal(changed.path, await realpath(selectedPath))
    assert.equal((await json(host, '/settings')).defaultWorkspace, changed.id)
    assert.equal((await json(host, '/sessions', { body: {}, status: 201 })).workspace, changed.id)
    assert.equal((await json(host, '/sessions')).find(item => item.id === existing.id).workspace, initial.id)

    await page.unroute('**/api/settings')
    await page.route('**/api/settings', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...await response.json(), canChooseWorkspaceFolder: false } })
    })
    await page.reload()
    await dialog.getByRole('button', { name: 'General', exact: true }).click()
    await page.waitForFunction(expected => document.querySelector('input:required')?.value === expected, changed.path)
    assert.equal(await chooser.count(), 0)
    const manualPath = join(working.projects, 'Manual default')
    await path.fill(` ${manualPath} `)
    await save.click()
    await dialog.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    assert.equal((await json(host, '/workspaces/default')).path, await realpath(manualPath))
  } finally { await browser?.close(); await working.close() }
})

test('Chrome reply actions show the configured custom provider name in usage', { timeout: 20_000 }, async () => {
  const working = await fixture()
  const endpoint = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const { model } = JSON.parse(body)
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end('data: ' + JSON.stringify({
      id: 'chatcmpl-usage', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, delta: { role: 'assistant', content: 'Usage fixture reply' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 13, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 8 } },
    }) + '\n\ndata: [DONE]\n\n')
  })
  let browser
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const host = await working.start()
    const name = 'Usage fixture provider'
    const catalog = await json(host, '/models/custom-provider', { body: {
      name, api: 'openai-completions', baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    } })
    const provider = catalog.providers.find(item => item.name === name).id
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: {
      workspace: workspace.id, model: { provider, modelId: 'fixture' },
    } })
    await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'Hello' } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage()
    await page.goto(host.url + '?session=' + session.id)
    const trigger = page.getByRole('button', { name: '16 tok · Cache hit 62%', exact: true })
    await trigger.waitFor()
    assert.equal(await trigger.locator('svg').count(), 1)
    assert.equal(await trigger.locator('svg').getAttribute('aria-hidden'), 'true')
    await trigger.click()
    const usage = page.getByRole('region', { name: 'Token usage' })
    await usage.getByText(name, { exact: true }).waitFor({ timeout: 3000 })
    assert.equal(await usage.getByText(provider, { exact: true }).count(), 0)
    assert.equal(await usage.locator('.chat-token-header span').textContent(), '16 tok')
    assert.deepEqual(await usage.locator('.chat-token-metrics dd').allTextContents(), ['62%', '5 tok', '8 tok', '3 tok'])
    assert.deepEqual(await usage.locator('.chat-token-meta dd').allTextContents(), [name, 'fixture'])

    const chinese = await browser.newPage()
    await chinese.addInitScript(() => localStorage.setItem('ohmyagent.locale', 'zh-CN'))
    await chinese.goto(host.url + '?session=' + session.id)
    await chinese.getByRole('button', { name: '16 tok · 缓存命中 62%', exact: true }).click()
    const chineseUsage = chinese.getByRole('region', { name: 'Token 用量' })
    assert.deepEqual(await chineseUsage.locator('.chat-token-metrics dd').allTextContents(), ['62%', '5 tok', '8 tok', '3 tok'])
    assert.deepEqual(await chineseUsage.locator('dt').allTextContents(), ['缓存命中率', '未缓存输入', '缓存读取', '输出', '服务商', '模型'])
    await chineseUsage.getByText(name, { exact: true }).waitFor()
    await chinese.close()

    await json(host, '/models/custom-provider/remove', { body: { provider } })
    await page.reload()
    await trigger.click()
    await usage.getByText(provider, { exact: true }).waitFor()
  } finally {
    await browser?.close()
    await working.close()
    if (endpoint.listening) await new Promise(resolve => endpoint.close(resolve))
  }
})

test('Chrome reply actions format timestamps by local day in 24-hour time (#129)', { timeout: 30_000 }, async () => {
  const working = await fixture()
  const endpoint = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const { model } = JSON.parse(body)
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end('data: ' + JSON.stringify({
      id: 'chatcmpl-timestamp', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, delta: { role: 'assistant', content: 'Timestamp fixture reply' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
    }) + '\n\ndata: [DONE]\n\n')
  })
  let browser
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const host = await working.start()
    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Timestamp fixture provider', api: 'openai-completions', baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    } })
    const provider = catalog.providers.find(item => item.name === 'Timestamp fixture provider').id
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: {
      workspace: workspace.id, model: { provider, modelId: 'fixture' },
    } })
    await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'Hello' } })
    const snapshot = await eventUntil(host, session.id, value => !value.busy && value.messages.some(item => item.kind === 'assistant'))
    const reply = snapshot.messages.findLast(item => item.kind === 'assistant')
    const now = new Date()
    const localTime = (date, hour, minute, second = 0) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute, second)
    const today = localTime(now, 22, 39)
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 9, 5)
    const crossYear = new Date(now.getFullYear() - 1, 11, 31, 23, 59)
    const formattedDate = (locale, date) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date)
    const expectedOtherDay = (locale, date) => `${formattedDate(locale, date)} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    let createdAt = today.toISOString()
    const eventBody = () => `data: ${JSON.stringify({
      ...snapshot, busy: false, partial: '', failure: undefined,
      messages: snapshot.messages.map(item => item.id === reply.id ? { ...reply, createdAt } : item),
    })}\n\n`
    await page.route(`**/api/sessions/${session.id}/events`, route => route.fulfill({
      contentType: 'text/event-stream', body: eventBody(),
    }))

    const time = page.locator('.reply-actions time')
    async function assertTimestamp(value, locale, expected) {
      createdAt = value.toISOString()
      await page.goto(host.url)
      await page.evaluate(locale => localStorage.setItem('ohmyagent.locale', locale), locale)
      await page.goto(host.url + '?session=' + session.id)
      await time.waitFor()
      const actual = (await time.textContent()).trim()
      assert.equal(actual, expected)
      assert.equal(await time.getAttribute('datetime'), value.toISOString())
      assert.equal(await time.getAttribute('data-locale'), locale)
      assert.doesNotMatch(actual, /AM|PM|\bat\b/i)
    }

    await assertTimestamp(today, 'en', '22:39')
    await assertTimestamp(today, 'zh-CN', '22:39')
    await assertTimestamp(yesterday, 'en', expectedOtherDay('en', yesterday))
    assert.match(expectedOtherDay('en', yesterday), /^[A-Z][a-z]{2} \d{1,2}, \d{4} 09:05$/)
    await assertTimestamp(yesterday, 'zh-CN', expectedOtherDay('zh-CN', yesterday))
    assert.match(expectedOtherDay('zh-CN', yesterday), /^\d{4}年\d{1,2}月\d{1,2}日 09:05$/)
    await assertTimestamp(crossYear, 'en', expectedOtherDay('en', crossYear))
    await assertTimestamp(crossYear, 'zh-CN', expectedOtherDay('zh-CN', crossYear))

    const clockTime = localTime(now, 23, 59, 30)
    const clockPage = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await clockPage.clock.install({ time: clockTime })
    createdAt = localTime(clockTime, 22, 39).toISOString()
    await clockPage.route(`**/api/sessions/${session.id}/events`, route => route.fulfill({
      contentType: 'text/event-stream', body: eventBody(),
    }))
    await clockPage.goto(host.url + '?session=' + session.id)
    const clockTimeLabel = clockPage.locator('.reply-actions time')
    await clockTimeLabel.waitFor()
    assert.equal((await clockTimeLabel.textContent()).trim(), '22:39')
    await clockPage.clock.fastForward(60_100)
    const afterMidnight = `${formattedDate('en', clockTime)} 22:39`
    await clockTimeLabel.filter({ hasText: afterMidnight }).waitFor()
    assert.equal((await clockTimeLabel.textContent()).trim(), afterMidnight)
  } finally {
    await browser?.close()
    await working.close()
    if (endpoint.listening) await new Promise(resolve => endpoint.close(resolve))
  }
})

test('Chrome reply actions copy text and persist feedback with usage', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const endpoint = process.env.REPLY_TEST_MODEL ? undefined : createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const payload = JSON.parse(body)
    const usage = { prompt_tokens: 1200, completion_tokens: 80, prompt_tokens_details: { cached_tokens: 1024 } }
    const frame = (delta, finishReason, extra = {}) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-reply-actions', object: 'chat.completion.chunk', created: 1, model: payload.model,
      choices: [{ index: 0, delta, finish_reason: finishReason }], ...extra,
    }) + '\n\n'
    const hasToolResult = payload.messages.some(message => message.role === 'tool')
    response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
    if (!hasToolResult) {
      response.end(
        frame({ role: 'assistant', tool_calls: [{
          index: 0, id: 'call_list_workspace_files', type: 'function',
          function: { name: 'list_workspace_files', arguments: '{}' },
        }] }, null) + frame({}, 'tool_calls', { usage }) + 'data: [DONE]\n\n',
      )
      return
    }
    response.end(
      frame({ role: 'assistant', content: 'Found example.txt' }, null) + frame({}, 'stop', { usage }) + 'data: [DONE]\n\n',
    )
  })
  let browser
  try {
    if (endpoint) {
      endpoint.listen(0, '127.0.0.1')
      await once(endpoint, 'listening')
    }
    let host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    let model = process.env.REPLY_TEST_MODEL ? JSON.parse(process.env.REPLY_TEST_MODEL) : undefined
    if (!model && endpoint) {
      const catalog = await json(host, '/models/custom-provider', { body: {
        name: 'Reply fixture provider', api: 'openai-completions', baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'reply-fixture', name: 'Reply fixture', contextWindow: 8192, maxTokens: 512 }],
      } })
      model = { provider: catalog.providers.find(item => item.name === 'Reply fixture provider').id, modelId: 'reply-fixture' }
    }
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model } })
    const other = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model } })
    const path = `/sessions/${session.id}`
    const requestId = randomUUID()
    await json(host, path + '/messages', { status: 202, body: { requestId, text: 'Call list_workspace_files and return the filename it found.' } })
    const frame = await eventUntil(host, session.id, value => !value.busy && (value.failure || value.messages.some(item => item.kind === 'assistant')))
    assert.equal(frame.failure, undefined)
    const reply = frame.messages.findLast(item => item.kind === 'assistant')
    assert.match(reply.text, /example\.txt/)
    const trace = (await json(host, path + '/trace?run=' + requestId)).selected
    assert.ok(trace.steps.filter(step => step.kind === 'model').length >= 2)
    assert.equal(reply.usage.totalTokens, trace.totalTokens)
    const feedbackPath = path + '/messages/' + reply.id + '/feedback'
    await json(host, `/sessions/${other.id}/messages/${reply.id}/feedback`, { status: 404, body: { vote: 'up' } })
    await json(host, path + '/messages/' + frame.messages.find(item => item.kind === 'user').id + '/feedback', { status: 404, body: { vote: 'up' } })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ locale: 'zh-CN', permissions: ['clipboard-read', 'clipboard-write'] })
    const actions = page.getByRole('group', { name: 'Reply actions' })
    const like = actions.getByRole('button', { name: 'Like reply', exact: true })
    const dislike = actions.getByRole('button', { name: 'Dislike reply', exact: true })
    const usage = page.getByRole('region', { name: 'Token usage' })
    async function vote(button, value) {
      const [response] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith('/feedback') && response.request().method() === 'POST'),
        button.click(),
      ])
      assert.equal(response.status(), 200, await response.text())
      const { feedback } = await response.json()
      if (value === null) assert.equal(feedback, null)
      else {
        assert.deepEqual({ ...feedback, timestamp: undefined }, { sessionId: session.id, messageId: reply.id, vote: value, timestamp: undefined })
        assert.ok(feedback.timestamp >= reply.createdAt)
        await actions.getByRole('button', { name: value === 'up' ? 'Like reply' : 'Dislike reply', exact: true, pressed: true }).waitFor()
      }
      return feedback
    }
    await page.goto(host.url + '?session=' + session.id)
    await actions.waitFor()
    assert.equal(await actions.count(), 1)
    assert.equal(await actions.locator('time').getAttribute('datetime'), new Date(reply.createdAt).toISOString())
    await actions.getByRole('button', { name: 'Copy reply' }).click()
    await actions.getByRole('button', { name: 'Reply copied' }).waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), reply.text)
    const copyReply = actions.getByRole('button', { name: 'Copy reply' })
    await copyReply.waitFor({ timeout: 5000 })
    await page.evaluate(() => navigator.clipboard.writeText(''))
    await copyReply.click()
    await actions.getByRole('button', { name: 'Reply copied' }).waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), reply.text)
    const usageToggle = page.locator('.chat-stats .chat-token-trigger')
    assert.equal(await actions.getByRole('button', { name: /tok ·/ }).count(), 0)
    assert.equal(await usage.count(), 0)
    const buttonPaint = () => usageToggle.evaluate(async element => {
      await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
      const { backgroundColor, borderTopWidth } = getComputedStyle(element)
      return { backgroundColor, borderTopWidth }
    })
    const idle = await buttonPaint()
    assert.deepEqual(idle, { backgroundColor: 'rgba(0, 0, 0, 0)', borderTopWidth: '0px' })
    await usageToggle.hover()
    const hovered = await buttonPaint()
    assert.notEqual(hovered.backgroundColor, idle.backgroundColor)
    assert.equal(hovered.borderTopWidth, '0px')
    await usageToggle.click()
    await usage.waitFor()
    assert.ok((await usage.boundingBox()).y + (await usage.boundingBox()).height < (await usageToggle.boundingBox()).y)
    assert.equal(await usage.evaluate(element => getComputedStyle(element).borderTopWidth), '1px')
    const format = new Intl.NumberFormat('en')
    const sessionUsage = frame.usage
    assert.ok(sessionUsage)
    const { providers } = await json(host, '/models')
    const providerName = providers.find(item => item.id === sessionUsage.provider)?.name ?? sessionUsage.provider
    const rateText = sessionUsage.input + sessionUsage.cacheRead + sessionUsage.cacheWrite > 0
      ? new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 0 }).format(
        sessionUsage.cacheRead / (sessionUsage.input + sessionUsage.cacheRead + sessionUsage.cacheWrite))
      : 'N/A'
    await usage.locator('.chat-token-meta').getByText(providerName, { exact: true }).waitFor()
    assert.equal(await usage.locator('.chat-token-header span').textContent(), format.format(sessionUsage.totalTokens) + ' tok')
    assert.deepEqual(await usage.locator('.chat-token-metrics dd').allTextContents(), [
      rateText,
      format.format(sessionUsage.input) + ' tok',
      format.format(sessionUsage.cacheRead) + ' tok',
      ...(sessionUsage.cacheWrite > 0 ? [format.format(sessionUsage.cacheWrite) + ' tok'] : []),
      format.format(sessionUsage.output) + ' tok',
    ])
    assert.deepEqual(await usage.locator('.chat-token-meta dd').allTextContents(), [providerName, sessionUsage.model])
    await page.keyboard.press('Escape')
    await usage.waitFor({ state: 'hidden' })
    assert.equal(await like.locator('svg').getAttribute('fill'), 'none')
    await vote(like, 'up')
    assert.equal(await like.locator('svg').getAttribute('fill'), 'currentColor')
    const saved = await vote(dislike, 'down')
    assert.equal(await like.locator('svg').getAttribute('fill'), 'none')
    assert.equal(await dislike.locator('svg').getAttribute('fill'), 'currentColor')
    await host.stop()
    host = await working.start()
    assert.deepEqual((await json(host, feedbackPath)).feedback, saved)
    await page.goto(host.url + '?session=' + session.id)
    await actions.getByRole('button', { name: 'Dislike reply', exact: true, pressed: true }).waitFor()
    assert.equal(await dislike.locator('svg').getAttribute('fill'), 'currentColor')
    await vote(dislike, null)
    await actions.getByRole('button', { name: 'Dislike reply', exact: true, pressed: false }).waitFor()
    assert.equal(await dislike.locator('svg').getAttribute('fill'), 'none')
    assert.equal((await json(host, feedbackPath)).feedback, null)

    // Reproduce a turn limit after an intermediate assistant message and a later tool call.
    const provider = 'cc-switch-qianwenai-token-plan-long-provider-name'
    const interrupted = { ...frame, busy: false, partial: '', failure: { reason: 'turn_limit', detail: '12 turns' },
      usage: { ...frame.usage, totalTokens: 103_000, provider },
      messages: [...frame.messages.map(item => item.id === reply.id
        ? { ...reply, usage: { ...reply.usage, totalTokens: 103_000, provider } } : item),
        ...Array.from({ length: 24 }, (_, index) => ({ id: 'late-tool-' + index, kind: 'tool', name: 'late_tool', text: '', status: 'done' }))] }
    await page.route(`**/api/sessions/${session.id}/events`, route => route.fulfill({
      contentType: 'text/event-stream', body: `data: ${JSON.stringify(interrupted)}\n\n`,
    }))
    await page.reload()
    await page.getByText('Run ended (turn limit). 12 turns', { exact: true }).waitFor()
    await actions.waitFor()
    assert.equal(await actions.locator('xpath=preceding-sibling::*[1]').textContent(), 'Run ended (turn limit). 12 turns')
    assert.equal(await page.locator('.assistant-message .reply-actions').count(), 0)
    const interruptedUsage = page.locator('.chat-stats .chat-token-trigger')
    await interruptedUsage.waitFor()
    assert.match(await interruptedUsage.textContent(), /^103k tok · Cache hit /)
    await page.waitForFunction(() => {
      const actions = document.querySelector('.reply-actions')
      const timeline = actions?.closest('.timeline').getBoundingClientRect()
      return timeline && actions.getBoundingClientRect().bottom <= timeline.bottom + 1
    })
    await actions.getByRole('button', { name: 'Copy reply' }).click()
    await actions.getByRole('button', { name: 'Reply copied' }).waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), reply.text)

    await interruptedUsage.click()
    await usage.waitFor()
    await usage.getByText(provider, { exact: true }).waitFor()
    const providerCell = usage.locator('.chat-token-meta dd').first()
    const nameLayout = () => providerCell.evaluate(element => ({
      singleLine: getComputedStyle(element).whiteSpace === 'nowrap',
      truncated: element.scrollWidth > element.clientWidth,
    }))
    assert.deepEqual(await nameLayout(), { singleLine: true, truncated: false })
    assert.ok((await usage.boundingBox()).width > 280)
    await page.setViewportSize({ width: 390, height: 844 })
    assert.deepEqual(await nameLayout(), { singleLine: true, truncated: true })
    assert.equal(await providerCell.getAttribute('title'), provider)
    await page.waitForFunction(() => {
      const card = document.querySelector('.chat-token-popover:popover-open')
      const bounds = card?.getBoundingClientRect()
      return bounds && bounds.left >= 7 && bounds.right <= window.innerWidth - 7
    })
    const statsLayout = await page.evaluate(() => {
      const stats = document.querySelector('.chat-stats')?.getBoundingClientRect()
      return stats && { left: stats.left, right: stats.right, viewport: window.innerWidth, overflow: document.documentElement.scrollWidth > window.innerWidth }
    })
    assert.ok(statsLayout)
    assert.equal(statsLayout.overflow, false)
    assert.ok(statsLayout.left >= 0 && statsLayout.right <= statsLayout.viewport)
  } finally {
    await browser?.close()
    await working.close()
    if (endpoint?.listening) await new Promise(resolve => endpoint.close(resolve))
  }
})

test('Chrome exercises the workspace and real Qwen conversation', { timeout: 120_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ colorScheme: 'light', viewport: { width: 1280, height: 800 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const wait = { timeout: 45_000 }
    await page.goto(host.url)
    await chooseOption(page.getByRole('combobox', { name: 'Workspace', exact: true }), 'workspace-one')
    await page.getByRole('heading', { name: 'What shall we work on?' }).waitFor(wait)
    assert.equal(await page.locator('.workspace-sessions').evaluate(element => getComputedStyle(element).rowGap), '4px')
    assert.equal(await page.locator('.sidebar').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(249, 250, 251)')
    assert.equal(await page.locator('.sidebar').evaluate(element => element.getBoundingClientRect().width), 280)
    assert.equal(await page.locator('.composer').evaluate(element => getComputedStyle(element).borderRadius), '28px')
    await page.emulateMedia({ colorScheme: 'dark' })
    assert.equal(await page.locator('.main-pane').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(21, 21, 23)')
    await page.emulateMedia({ colorScheme: 'light' })

    const catalog = await (await page.request.get(host.url + '/api/models')).json()
    const primary = catalog.providers.find(item => item.id === catalog.selected.provider)
    const expected = primary.models.find(item => item.id === catalog.selected.modelId)
    const alternate = primary.models.find(item => item.id !== expected.id)
    assert.ok(alternate)
    const picker = page.getByRole('button', { name: /Select model, current model/ })
    const options = page.getByRole('region', { name: 'Available models' })
    await picker.click()
    const group = options.getByRole('region', { name: primary.name, exact: true })
    await group.waitFor(wait)
    assert.deepEqual(await options.getByRole('heading').allTextContents(),
      catalog.providers.filter(item => item.enabled && item.configured && item.models.length).map(item => item.name))
    const search = options.getByRole('searchbox', { name: 'Search models' })
    await search.fill(expected.id)
    const current = group.getByRole('button', { name: expected.name, exact: true })
    assert.equal(await current.getAttribute('aria-pressed'), 'true')
    await current.click()
    await options.waitFor({ state: 'hidden' })

    await page.getByRole('textbox', { name: 'Message' }).fill('Call list_workspace_files and return the filename it found.')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.locator('.assistant-message').getByText(/example\.txt/).last().waitFor(wait)
    const processToggle = page.locator('button.turn-process-toggle').last()
    if (await processToggle.getAttribute('aria-expanded') === 'false') await processToggle.click()
    await page.locator('.tool-card summary').filter({ hasText: /workspace files/i }).click()
    await page.locator('.tool-detail').getByText('example.txt', { exact: true }).waitFor(wait)
    const topbar = page.locator('.conversation > header')
    await topbar.getByText('workspace-one', { exact: true }).waitFor(wait)
    assert.equal(await topbar.locator('select').count(), 0)
    const firstUrl = page.url()
    await page.reload()
    await page.locator('.assistant-message').getByText(/example\.txt/).last().waitFor(wait)

    const contentWidth = async locator => {
      await locator.waitFor(wait)
      return Number.parseFloat(await locator.evaluate(element => getComputedStyle(element).width))
    }
    const panels = page.getByRole('navigation', { name: 'Panels' })
    const control = page.locator('.control-page')
    const closeTo = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1, `${label}: expected ${expected}, got ${actual}`)
    async function assertPageWidths({ chat, composer, controlWidth }, mobile = false) {
      closeTo(await contentWidth(page.locator('.transcript')), chat, 'transcript')
      closeTo(await contentWidth(page.locator('.composer-area')), composer, 'composer-area')
      closeTo(await contentWidth(page.locator('.composer')), composer, 'composer')
      for (const name of ['Automations', 'Plugins', 'Library', 'Agents', 'Teams']) {
        if (mobile) await page.getByRole('button', { name: 'Open navigation' }).click()
        await panels.getByRole('button', { name, exact: true }).click()
        const widths = name === 'Plugins'
          ? ['Plugins', 'Skills', 'MCP servers', 'Commands']
          : [name]
        for (const section of widths) {
          if (name === 'Plugins') await control.getByRole('tab', { name: section, exact: true }).click()
          closeTo(await contentWidth(control.locator('div.control-list:visible')), controlWidth, section)
        }
        await control.getByRole('button', { name: 'Back to chat' }).click()
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), mobile ? 390 : 1600)
    }

    await page.setViewportSize({ width: 1600, height: 900 })
    await assertPageWidths({ chat: 844.8, composer: 876.8, controlWidth: 960 })
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--page-width', 'min(100cqw - 40px, 730px)')
      document.documentElement.style.setProperty('--chat-column-width', 'min(100cqw - 64px, 730px)')
      document.documentElement.style.setProperty('--composer-width', 'min(100cqw - 32px, 762px)')
    })
    await assertPageWidths({ chat: 730, composer: 762, controlWidth: 730 })
    await page.evaluate(() => {
      document.documentElement.style.removeProperty('--page-width')
      document.documentElement.style.removeProperty('--chat-column-width')
      document.documentElement.style.removeProperty('--composer-width')
    })
    await page.setViewportSize({ width: 1280, height: 800 })
    await assertPageWidths({ chat: 736, composer: 768, controlWidth: 960 })
    await page.setViewportSize({ width: 390, height: 844 })
    await assertPageWidths({ chat: 326, composer: 358, controlWidth: 350 }, true)
    await page.setViewportSize({ width: 1280, height: 800 })

    await picker.click()
    await search.fill(alternate.id)
    const changedModel = page.waitForResponse(response => /\/api\/sessions\/\d+\/model$/.test(response.url()))
    await group.getByRole('button', { name: alternate.name, exact: true }).click()
    const modelResponse = await changedModel
    assert.equal(modelResponse.status(), 200, await modelResponse.text())
    await page.getByRole('button', { name: `Select model, current model ${alternate.name}` }).waitFor(wait)
    await page.reload()
    await page.getByRole('button', { name: `Select model, current model ${alternate.name}` }).waitFor(wait)
    const settings = await (await page.request.get(host.url + '/api/settings')).json()
    assert.deepEqual(settings.modelChoice, catalog.selected)

    const newChat = page.getByRole('button', { name: 'New chat', exact: true })
    const composer = page.getByRole('textbox', { name: 'Message' })
    await newChat.click()
    assert.equal(new URL(page.url()).searchParams.has('session'), false)
    await composer.fill('An unsent draft')
    await newChat.click()
    assert.equal(await composer.inputValue(), '')
    const workspacePicker = page.locator('.hero-workspace').getByRole('combobox', { name: 'Workspace', exact: true })
    await workspacePicker.click()
    await page.getByRole('listbox', { name: 'Workspace' }).getByRole('option', { name: 'workspace-two', exact: true }).click()
    assert.equal((await workspacePicker.textContent()).trim(), 'workspace-two')
    const sessionsBeforeSend = await (await page.request.get(host.url + '/api/sessions')).json()
    assert.equal(sessionsBeforeSend.length, 1)
    await composer.fill('Write a detailed 500 word essay about rural observatories.')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.waitForURL(url => url.searchParams.has('session') && url.href !== firstUrl)
    const sessionsAfterSend = await (await page.request.get(host.url + '/api/sessions')).json()
    assert.equal(sessionsAfterSend.length, 2)
    await topbar.getByText('workspace-two', { exact: true }).waitFor(wait)
    assert.equal(await topbar.locator('select').count(), 0)
    await page.getByRole('button', { name: 'Stop generation' }).click(wait)
    await page.getByText('Generation stopped.', { exact: true }).waitFor(wait)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Open navigation' }).click()
    await page.getByRole('button', { name: 'Search workspaces and sessions' }).click()
    await page.getByRole('textbox', { name: 'Find workspaces or sessions' }).fill('list_workspace_files')
    await page.getByRole('navigation', { name: 'Sessions' }).getByRole('button', { name: /^Call list_workspace_files/ }).click()
    assert.equal(page.url(), firstUrl)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    await page.setViewportSize({ width: 1280, height: 800 })
    const record = page.locator('.session-record').filter({ has: page.getByRole('button', { name: /^Call list_workspace_files/ }) })
    const actions = record.getByRole('button', { name: /^Chat actions for / })
    await page.getByRole('textbox', { name: 'Message' }).focus()
    await page.locator('main').hover()
    assert.equal(await actions.evaluate(element => getComputedStyle(element).opacity), '0')
    await record.hover()
    assert.equal(await actions.evaluate(element => getComputedStyle(element).opacity), '1')
    await actions.click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: 'Delete chat?' })
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(page.url(), firstUrl)
    assert.equal((await (await page.request.get(host.url + '/api/sessions')).json()).length, 2)
    await record.hover()
    await actions.click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('heading', { name: 'What shall we work on?' }).waitFor(wait)
    assert.equal(new URL(page.url()).searchParams.has('session'), false)
    await page.reload()
    const remaining = await (await page.request.get(host.url + '/api/sessions')).json()
    assert.equal(remaining.length, 1)
    const removed = new URL(firstUrl).searchParams.get('session')
    assert.equal((await page.request.get(host.url + `/api/sessions/${removed}/history?before=1`)).status(), 404)
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await working.close()
  }
})

test('Chrome opens control plugins, configures appearance, adds a workspace and MCP, and schedules an automation', { timeout: 90_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ colorScheme: 'light', viewport: { width: 1280, height: 800 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const wait = { timeout: 15_000 }
    await page.goto(host.url)
    await chooseOption(page.getByRole('combobox', { name: 'Workspace', exact: true }), 'workspace-one')
    const message = page.getByRole('textbox', { name: 'Message' })
    await message.fill('Draft preserved by settings and sidebar')
    await page.getByRole('button', { name: 'Collapse sidebar' }).click()
    const expand = page.getByRole('button', { name: 'Expand sidebar' })
    await expand.waitFor(wait)
    assert.equal(await page.locator('#navigation').isVisible(), false)
    await page.keyboard.press('Control+b')
    await page.getByRole('button', { name: 'Collapse sidebar' }).waitFor(wait)
    assert.equal(await message.inputValue(), 'Draft preserved by settings and sidebar')
    assert.equal(await page.locator('#navigation').evaluate(sidebar =>
      sidebar.querySelector('.new-session').getBoundingClientRect().top - sidebar.querySelector('.brand').getBoundingClientRect().bottom), 10)
    assert.deepEqual(await page.getByRole('navigation', { name: 'Panels' }).getByRole('button').allTextContents(),
      ['Agents', 'Teams', 'Library', 'Plugins', 'Automations'])
    await page.getByRole('button', { name: 'Settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.waitFor(wait)
    assert.equal(await settings.evaluate(element => element.matches(':modal')), true)
    assert.equal(await page.locator('.conversation-host').isVisible(), true)
    assert.deepEqual((await settings.getByRole('navigation').getByRole('button').allTextContents()).map(label => label.trim()), ['General', 'Conversation', 'Models', 'Skills'])
    await settings.getByRole('button', { name: 'Edit DeepSeek' }).waitFor(wait)
    assert.equal(await settings.locator('.provider-entry').count(), 1)
    await settings.getByRole('button', { name: 'Edit DeepSeek' }).click()
    await settings.getByLabel('DeepSeek API key').fill('fixture-deepseek-key')
    await settings.getByRole('button', { name: 'Save credentials' }).click()
    const removeCredentials = settings.getByRole('button', { name: 'Remove saved credentials' })
    await removeCredentials.click()
    const credentialConfirmation = page.getByRole('dialog', { name: 'Remove saved credentials?' })
    const confirmRemove = credentialConfirmation.getByRole('button', { name: 'Remove', exact: true })
    await confirmRemove.waitFor(wait)
    const storedCredentials = async () => {
      const { providers } = await (await page.request.get(host.url + '/api/models')).json()
      return providers.find(item => item.id === 'deepseek').stored
    }
    await credentialConfirmation.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await storedCredentials(), true)
    await removeCredentials.click()
    await page.keyboard.press('Escape')
    await credentialConfirmation.waitFor({ state: 'hidden' })
    assert.equal(await settings.isVisible(), true)
    assert.equal(await storedCredentials(), true)
    await removeCredentials.click()
    await confirmRemove.click()
    await credentialConfirmation.waitFor({ state: 'hidden' })
    assert.equal(await storedCredentials(), false)
    await settings.getByRole('button', { name: 'Add provider', exact: true }).click()
    const provider = settings.getByRole('combobox', { name: 'Provider', exact: true })
    await provider.click()
    const qwenOption = page.getByRole('option').filter({ hasText: /^Qwen/ }).first()
    await qwenOption.waitFor(wait)
    await qwenOption.click()
    await settings.getByLabel(/Qwen.*API key/).waitFor(wait)
    assert.equal(await settings.getByLabel(/Qwen.*API key/).inputValue(), '')
    await settings.getByRole('button', { name: 'Add', exact: true }).click()
    await settings.getByRole('button', { name: /Remove from list Qwen/ }).waitFor(wait)
    assert.equal(await settings.locator('.provider-entry').count(), 2)
    if (process.env.PI_SCREENSHOT) await page.screenshot({ path: process.env.PI_SCREENSHOT.replace(/\.png$/, '-settings.png') })
    await settings.getByRole('button', { name: 'General' }).click()
    await chooseOption(settings.getByLabel('Theme'), 'meta')
    assert.equal(await page.locator('.main-pane').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(255, 255, 255)')
    const modes = settings.getByRole('group', { name: 'Color mode' })
    const lightMode = modes.getByRole('button', { name: 'Light', exact: true })
    const darkMode = modes.getByRole('button', { name: 'Dark', exact: true })
    const systemMode = modes.getByRole('button', { name: 'System', exact: true })
    const pressedMode = async name => {
      assert.deepEqual(await modes.getByRole('button', { pressed: true }).allTextContents(), [name])
    }
    assert.deepEqual(await modes.getByRole('button').allTextContents(), ['Light', 'Dark', 'System'])
    for (const button of [lightMode, darkMode, systemMode]) assert.equal(await button.locator('svg[aria-hidden="true"]').count(), 1)
    await page.emulateMedia({ colorScheme: 'dark' })
    await pressedMode('System')
    assert.equal(await page.locator('.main-pane').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(20, 23, 26)')
    await systemMode.focus()
    await page.keyboard.press('Shift+Tab')
    assert.equal(await darkMode.evaluate(button => button === document.activeElement), true)
    await page.keyboard.press('Space')
    await pressedMode('Dark')
    await page.emulateMedia({ colorScheme: 'light' })
    assert.equal(await page.locator('.main-pane').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(20, 23, 26)')
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    assert.equal(await message.inputValue(), 'Draft preserved by settings and sidebar')
    await page.reload()
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'meta')
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark')
    await page.getByRole('button', { name: 'Settings' }).click()
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    await pressedMode('Dark')
    await lightMode.press('Enter')
    await pressedMode('Light')
    assert.equal(await page.locator('.main-pane').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(255, 255, 255)')
    await systemMode.click()
    await pressedMode('System')
    const appearance = await page.evaluate(() => JSON.parse(localStorage.getItem('ohmyagent.appearance')))
    assert.deepEqual(appearance, { theme: 'meta', appearance: 'system', contentFontSize: 14, codeFontSize: 11 })
    const traceSwitch = settings.getByRole('switch', { name: 'Show chat Trace' })
    assert.equal(await traceSwitch.isChecked(), true)
    await traceSwitch.click()
    assert.equal(await traceSwitch.isChecked(), false)
    assert.ok((await page.evaluate(() => localStorage.getItem('ohmyagent.removed-ui-plugins') ?? '')).includes('developer-tools'))
    await traceSwitch.click()
    assert.equal(await traceSwitch.isChecked(), true)
    assert.ok(!(await page.evaluate(() => localStorage.getItem('ohmyagent.removed-ui-plugins') ?? '')).includes('developer-tools'))
    await settings.getByRole('button', { name: 'Models', exact: true }).click()
    await settings.getByRole('button', { name: /Remove from list Qwen/ }).waitFor(wait)
    const navStyle = async element => {
      await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
      const { backgroundColor, borderTopColor, borderRadius, color } = getComputedStyle(element)
      return { backgroundColor, borderTopColor, borderRadius, color }
    }
    const selectedNavigation = await settings.getByRole('button', { name: 'Models', exact: true }).evaluate(navStyle)
    await settings.getByRole('button', { name: 'Close dialog' }).click()

    await page.getByRole('button', { name: 'Plugins' }).click()
    const pluginTabs = page.getByRole('tablist', { name: 'Plugin sections' })
    const extensionsTab = pluginTabs.getByRole('tab', { name: 'Extensions', exact: true })
    const skillsTab = pluginTabs.getByRole('tab', { name: 'Skills', exact: true })
    const discoverTab = pluginTabs.getByRole('tab', { name: 'Discover', exact: true })
    const commandsTab = pluginTabs.getByRole('tab', { name: 'Commands', exact: true })
    assert.deepEqual(await pluginTabs.getByRole('tab').allTextContents(), ['Extensions', 'Skills', 'MCP servers', 'Commands', 'Discover'])
    assert.equal(await extensionsTab.getAttribute('aria-selected'), 'true')
    await page.getByRole('tabpanel', { name: 'Extensions' }).getByRole('heading', { name: 'Available extensions' }).waitFor(wait)
    assert.equal(await page.getByRole('heading', { name: 'Management pages' }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Add plugin' }).count(), 0)
    await extensionsTab.focus()
    await page.keyboard.press('ArrowRight')
    await page.getByRole('tabpanel', { name: 'Skills' }).getByRole('textbox', { name: 'Search skills' }).waitFor(wait)
    await page.getByRole('tabpanel', { name: 'Skills' }).getByRole('heading', { name: 'Available skills' }).waitFor(wait)
    assert.equal(await skillsTab.getAttribute('aria-selected'), 'true')
    await page.keyboard.press('End')
    await page.getByRole('tabpanel', { name: 'Discover' }).getByRole('heading', { name: 'Discover catalog' }).waitFor(wait)
    assert.equal(await discoverTab.getAttribute('aria-selected'), 'true')
    await page.keyboard.press('ArrowLeft')
    await page.getByRole('tabpanel', { name: 'Commands' }).getByRole('button', { name: 'New command' }).waitFor(wait)
    await page.getByRole('tabpanel', { name: 'Commands' }).getByRole('heading', { name: 'Available commands' }).waitFor(wait)
    assert.equal(await commandsTab.getAttribute('aria-selected'), 'true')
    await page.keyboard.press('Home')
    assert.equal(await extensionsTab.getAttribute('aria-selected'), 'true')
    if (process.env.PI_SCREENSHOT) await page.screenshot({ path: process.env.PI_SCREENSHOT.replace(/\.png$/, '-plugins.png') })
    await skillsTab.click()
    const skillSearch = page.getByRole('textbox', { name: 'Search skills' })
    await skillSearch.fill('输出详细说明')
    for (const [name, description] of [
      ['folded-strip', '检查配置。 输出详细说明。'],
      ['literal-lines', '检查配置。\n输出详细说明。'],
      ['folded-lines', '检查配置。 输出详细说明。'],
    ]) {
      const row = page.locator('.skill-row').filter({ has: page.getByRole('heading', { name, exact: true }) })
      await row.waitFor(wait)
      assert.equal(await row.locator('p').textContent(), description)
    }
    const grid = page.locator('.control-grid')
    const [left, right] = await grid.getByRole('button').evaluateAll(rows => rows.slice(0, 2).map(row => {
      const { x, y } = row.getBoundingClientRect()
      return { x, y }
    }))
    assert.equal(left.y, right.y)
    assert.ok(left.x < right.x)
    await skillSearch.fill('long-description')
    const longSkill = grid.getByRole('button', { name: 'long-description', exact: true })
    const description = longSkill.locator('p')
    assert.ok(await description.evaluate(element => element.scrollHeight > element.clientHeight))
    assert.equal(await description.evaluate(element => getComputedStyle(element).webkitLineClamp), '3')
    await longSkill.hover()
    const tooltip = page.getByRole('tooltip')
    await tooltip.waitFor(wait)
    assert.match(await tooltip.textContent(), /最后一行。/)
    await page.mouse.move(20, 20)
    await tooltip.waitFor({ state: 'hidden' })
    await skillSearch.focus()
    await page.keyboard.press('Tab')
    await tooltip.waitFor(wait)
    await page.keyboard.press('Escape')
    await tooltip.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal((await grid.evaluate(element => getComputedStyle(element).gridTemplateColumns)).split(' ').length, 1)
    await page.setViewportSize({ width: 1280, height: 800 })
    await skillSearch.fill('explain-fixture')
    await page.getByRole('button', { name: /explain-fixture/ }).click()
    await page.getByRole('button', { name: 'Use in new chat' }).click()
    assert.match(await page.getByRole('textbox', { name: 'Message' }).inputValue(), /Explain this project concisely/)

    await page.getByRole('button', { name: 'Add workspace' }).click()
    const folder = page.getByRole('dialog', { name: 'Add workspace' })
    const field = folder.getByLabel('Folder path')
    assert.equal(await field.evaluate(element => getComputedStyle(element).borderTopStyle), 'solid')
    assert.equal(await field.evaluate(element => getComputedStyle(element).borderTopWidth), '1px')
    const chromeFolder = join(working.projects, 'chrome')
    await mkdir(chromeFolder)
    await field.fill(chromeFolder)
    await folder.getByLabel('Name').fill('Chrome project')
    await folder.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('button', { name: 'Chrome project', exact: true }).waitFor(wait)

    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    await mcpTab.click()
    await page.getByRole('heading', { name: 'installed_files' }).waitFor(wait)
    await page.getByRole('button', { name: 'Add server' }).click()
    const mcp = page.getByRole('dialog', { name: 'Add MCP server' })
    await mcp.getByRole('tab', { name: 'Manual setup' }).click()
    await mcp.getByLabel('Name').fill('chrome_files')
    await mcp.getByLabel('Command').fill(process.execPath)
    await mcp.getByLabel('Arguments').fill(working.mcpScript + '\n' + join(working.paths[0], 'example.txt'))
    await mcp.getByRole('button', { name: 'Add', exact: true }).click()
    const row = page.locator('.mcp-card').filter({ has: page.getByRole('heading', { name: 'chrome_files' }) })
    await row.getByText('Global', { exact: true }).waitFor(wait)
    assert.equal(await row.getByRole('button', { name: /^(Connect|Disconnect)$/i }).count(), 0)
    assert.doesNotMatch(await row.innerText(), /connected|connecting/i)

    await page.getByRole('button', { name: 'Add server' }).click()
    const json = mcp.getByLabel('MCP configuration JSON')
    const saveServer = mcp.getByRole('button', { name: 'Add', exact: true })
    const pasteTab = mcp.getByRole('tab', { name: 'Paste JSON' })
    assert.equal(await pasteTab.getAttribute('aria-selected'), 'true')
    assert.deepEqual(await pasteTab.evaluate(navStyle), selectedNavigation)
    assert.equal(await mcp.getByLabel('Transport', { exact: true }).isVisible(), false)
    await json.fill('{"mcpServers":{}}')
    await mcp.getByRole('alert').getByText('Paste one MCP server at a time.').waitFor(wait)
    assert.equal(await saveServer.isEnabled(), false)
    const configuration = JSON.stringify({ mcpServers: {
      supabase: { type: 'http', url: 'https://mcp.supabase.com/mcp' },
    } }, null, 2)
    await json.fill(configuration)
    const preview = mcp.locator('.mcp-preview summary')
    await preview.getByText('supabase', { exact: true }).waitFor(wait)
    await preview.getByText('Streamable HTTP', { exact: true }).waitFor(wait)
    const endpoint = mcp.locator('.mcp-preview code')
    assert.equal(await endpoint.isVisible(), false)
    await preview.click()
    await endpoint.waitFor(wait)
    assert.equal(await endpoint.textContent(), 'https://mcp.supabase.com/mcp')
    await preview.click()
    await mcp.getByRole('tab', { name: 'Manual setup' }).click()
    assert.equal(await json.isVisible(), false)
    await mcp.getByRole('tab', { name: 'Paste JSON' }).click()
    assert.equal(await json.inputValue(), configuration)
    if (process.env.PI_SCREENSHOT) await mcp.screenshot({ path: process.env.PI_SCREENSHOT.replace(/\.png$/, '-mcp.png') })
    await mcp.getByRole('button', { name: 'Add', exact: true }).click()
    const imported = page.locator('.mcp-card').filter({ has: page.getByRole('heading', { name: 'supabase', exact: true }) })
    await imported.getByText('Streamable HTTP', { exact: true }).waitFor(wait)

    await page.getByRole('button', { name: 'Automations' }).click()
    await page.getByRole('button', { name: 'New automation' }).click()
    const task = page.getByRole('dialog', { name: 'New automation' })
    await task.getByLabel('Name').fill('Chromium task')
    await task.getByLabel('Prompt').fill('Summarize this workspace.')
    await task.getByRole('button', { name: 'Create', exact: true }).click()
    const schedules = page.getByRole('table', { name: 'Scheduled tasks' })
    const taskName = schedules.getByRole('rowheader', { name: 'Chromium task' })
    await taskName.waitFor(wait)
    const scrollRegion = page.getByRole('region', { name: 'Scroll scheduled tasks' })
    assert.equal(await scrollRegion.evaluate(element => element.scrollWidth), await scrollRegion.evaluate(element => element.clientWidth))
    assert.deepEqual(await schedules.getByRole('columnheader').allTextContents(),
      ['Name', 'Workspace', 'Agent', 'Schedule', 'Status', 'Next run', 'Actions'])
    assert.equal(await page.getByRole('button', { name: 'All runs', exact: true }).count(), 0)
    const taskRow = schedules.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Chromium task' }) })
    const taskActions = taskRow.getByRole('cell').last()
    const taskButtons = taskActions.getByRole('button')
    assert.deepEqual(await taskButtons.allTextContents(), ['', '', '', ''])
    assert.deepEqual(await taskButtons.evaluateAll(buttons => buttons.map(button => ({
      name: button.getAttribute('aria-label'), title: button.title, width: button.offsetWidth, height: button.offsetHeight,
    }))), [
      { name: 'Run now: Chromium task', title: 'Run now', width: 32, height: 32 },
      { name: 'Pause: Chromium task', title: 'Pause', width: 32, height: 32 },
      { name: 'Run history for Chromium task', title: 'Run history', width: 32, height: 32 },
      { name: 'Edit scheduled task: Chromium task', title: 'Edit scheduled task', width: 32, height: 32 },
    ])
    await scrollRegion.focus()
    await page.keyboard.press('Tab')
    assert.equal(await taskButtons.first().evaluate(button => document.activeElement === button &&
      getComputedStyle(button).outlineStyle === 'solid'), true)
    assert.equal(await taskRow.getByText(/Every \d+ min/).count(), 1)
    assert.ok(await taskRow.locator('time').getAttribute('datetime'))
    await taskActions.getByRole('button', { name: 'Run history for Chromium task' }).click()
    const runHistory = page.getByRole('dialog', { name: 'Run history' })
    await runHistory.getByText('No runs on this page.').waitFor(wait)
    await runHistory.getByRole('button', { name: 'Close dialog' }).click()
    const deleteTask = page.getByRole('button', { name: 'Delete task: Chromium task' })
    assert.equal(await deleteTask.count(), 0)
    const [scheduled] = await (await page.request.get(host.url + '/api/automations')).json()
    const refused = await page.request.post(host.url + `/api/automations/${scheduled.id}`, { data: { action: 'delete' } })
    assert.equal(refused.status(), 409)
    const pause = taskActions.getByRole('button', { name: 'Pause: Chromium task' })
    const resume = taskActions.getByRole('button', { name: 'Resume: Chromium task' })
    assert.equal(await pause.locator('.lucide-pause').count(), 1)
    await pause.click()
    await resume.waitFor()
    assert.equal(await resume.locator('.lucide-circle-play').count(), 1)
    const paused = taskRow.getByText('Paused', { exact: true })
    await paused.locator('.status-dot').waitFor(wait)
    assert.equal(await paused.locator('.status-dot').evaluate(element => {
      const style = getComputedStyle(element)
      return style.backgroundColor === 'rgb(108, 106, 100)' && style.borderRadius === '100%'
    }), true)
    await resume.click()
    await pause.waitFor(wait)
    const ran = page.waitForResponse(response => response.url().endsWith('/api/automations/' + scheduled.id) &&
      response.request().postDataJSON()?.action === 'run')
    await taskActions.getByRole('button', { name: 'Run now: Chromium task' }).click()
    assert.equal((await ran).status(), 200)
    await pause.click()
    await resume.waitFor(wait)
    await assertTrashTrigger(page, deleteTask, 'rgb(198, 69, 69)')
    await deleteTask.click()
    const confirm = page.getByRole('dialog', { name: 'Delete scheduled task?' })
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await taskName.waitFor(wait)
    if (process.env.PI_SCREENSHOT) await page.screenshot({ path: process.env.PI_SCREENSHOT })
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await scrollRegion.evaluate(element => element.scrollWidth > element.clientWidth), true)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    await scrollRegion.focus()
    await scrollRegion.evaluate(element => { element.scrollLeft = 0 })
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => document.activeElement.scrollLeft > 0)
    await page.getByRole('button', { name: 'Open navigation' }).click()
    await page.getByRole('button', { name: 'Settings' }).click()
    await settings.waitFor(wait)
    const bounds = await settings.boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390)
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    await pressedMode('System')
    const cardsFit = await modes.evaluate(group =>
      [...group.querySelectorAll('button')].every(button => button.scrollWidth <= button.clientWidth) &&
      group.scrollWidth <= group.clientWidth)
    assert.equal(cardsFit, true)
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    await taskName.waitFor(wait)
    await deleteTask.click()
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByText('No automations yet').waitFor(wait)
    assert.deepEqual(await (await page.request.get(host.url + '/api/automations')).json(), [])
    assert.deepEqual(errors, [])
  } finally { await browser?.close(); await working.close() }
})

test('Chrome slash commands filter, claim arguments, execute and persist a transcript entry', { timeout: 60_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start()
    await host.stop()
    const path = join(working.data, 'preferences.json')
    const preferences = await readFile(path, 'utf8').then(JSON.parse, error => {
      if (error.code !== 'ENOENT') throw error
      return {}
    })
    if (process.env.SLASH_TEST_MODEL) preferences.defaultModel = JSON.parse(process.env.SLASH_TEST_MODEL)
    preferences.commands = [{ name: 'research', description: 'Research a topic', argumentHint: 'Topic',
      source: 'prompt', body: 'Reply with only the exact phrase from the attached {{args}} file.' }]
    await writeFile(path, JSON.stringify(preferences))
    host = await working.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage()
    await page.goto(host.url)
    await page.getByRole('combobox', { name: 'Workspace', exact: true }).click()
    await page.getByRole('option', { name: /workspace-one/ }).click()
    const message = page.getByRole('textbox', { name: 'Message', exact: true })
    const menu = page.getByRole('listbox', { name: 'Slash commands' })
    await message.fill('/')
    await menu.getByRole('option', { name: /\/research/ }).waitFor()
    assert.equal(await menu.getByRole('option', { name: /^\/(new|model|settings)(\s|$)/ }).count(), 0)
    await menu.getByRole('option', { name: /\/skill:explain-fixture/ }).waitFor()
    await message.press('ArrowDown')
    assert.equal(await menu.getByRole('option', { name: /\/research/ }).getAttribute('aria-selected'), 'false')
    await message.press('ArrowUp')
    assert.equal(await menu.getByRole('option', { name: /\/research/ }).getAttribute('aria-selected'), 'true')
    await message.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    await message.fill('/res')
    await menu.getByRole('option', { name: /\/research/ }).waitFor()
    assert.equal(await menu.getByRole('option').count(), 1)
    await message.press('Enter')
    assert.equal(await message.inputValue(), '/research ')
    await page.locator('.slash-hint').getByText('Topic').waitFor()
    await page.locator('input[type=file][multiple]').setInputFiles({
      name: 'marker.txt', mimeType: 'text/plain', buffer: Buffer.from('slash-test-marker'),
    })
    await message.fill('/research marker.txt')
    await message.press('Enter')
    await page.locator('.user-message').filter({ hasText: '/research marker.txt' }).locator('.user-attachments').waitFor()
    assert.equal(await page.locator('.slash-record').count(), 0)
    await page.locator('.assistant-message').getByText('slash-test-marker', { exact: true }).waitFor()
    const sessionUrl = page.url()
    await host.stop()
    host = await working.start()
    await page.goto(host.url + new URL(sessionUrl).search)
    await page.locator('.user-message').filter({ hasText: '/research marker.txt' }).locator('.user-attachments').waitFor()
    assert.equal(await page.locator('.slash-record').count(), 0)
    const sessionId = Number(new URL(sessionUrl).searchParams.get('session'))
    for (const name of ['new', 'model', 'settings']) {
      assert.deepEqual(await json(host, '/commands/run', { status: 404,
        body: { name, args: '', requestId: randomUUID(), sessionId },
      }), { error: 'Unknown command: /' + name })
    }
  } finally { await browser?.close(); await working.close() }
})

test('Chrome command management checks collisions, persists edits and updates the composer', { timeout: 40_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage()
    const commands = async () => {
      await page.getByRole('button', { name: 'Plugins', exact: true }).click()
      await page.getByRole('tab', { name: 'Commands' }).click()
    }
    await page.goto(host.url)
    await chooseOption(page.getByRole('combobox', { name: 'Workspace', exact: true }), 'workspace-one')
    await commands()
    const builtIn = page.getByRole('region', { name: 'Built-in' })
    await builtIn.getByText('No commands', { exact: true }).waitFor()
    assert.equal(await builtIn.getByRole('article').count(), 0)
    assert.equal(await page.getByRole('region', { name: 'Plugin and skill commands' }).count(), 0)
    await page.getByRole('button', { name: 'New command' }).click()
    const dialog = page.getByRole('dialog', { name: 'New command' })
    await dialog.getByLabel('Name', { exact: true }).fill('explain')
    await dialog.getByLabel('Description').fill('Test command')
    await dialog.getByLabel('Argument hint').fill('Topic')
    await dialog.getByRole('textbox', { name: 'Prompt template', exact: true }).fill('Explain {{args}}')
    await dialog.getByRole('button', { name: 'Create' }).click()
    await page.getByRole('button', { name: 'Edit /explain', exact: true }).waitFor()
    const [workspace] = await json(host, '/workspaces')
    assert.deepEqual(await json(host, '/commands/save', { status: 409, body: { workspace: workspace.id,
      command: { name: 'EXPLAIN', description: 'Duplicate', source: 'prompt', body: 'Explain' } },
    }), { error: 'This command name is already in use.' })
    await page.getByRole('button', { name: 'Edit /explain', exact: true }).click()
    const edit = page.getByRole('dialog', { name: 'Edit command' })
    await edit.getByLabel('Name', { exact: true }).fill('explain-project')
    await chooseOption(edit.getByLabel('Type'), 'skill')
    await chooseOption(edit.getByLabel('Skill', { exact: true }), 'explain-fixture (Workspace)')
    await edit.getByRole('button', { name: 'Save' }).click()
    await page.getByRole('button', { name: 'Edit /explain-project' }).waitFor()
    await page.getByRole('button', { name: 'workspace-one', exact: true }).click()
    const message = page.getByRole('textbox', { name: 'Message', exact: true })
    const option = page.getByRole('option', { name: /\/explain-project/ })
    await message.fill('/explain')
    await option.waitFor()
    assert.equal(await page.getByRole('option', { name: /\/explain / }).count(), 0)

    await host.stop()
    host = await working.start()
    await page.goto(host.url)
    await page.getByRole('button', { name: 'workspace-one', exact: true }).click()
    await commands()
    await page.getByRole('button', { name: 'Edit /explain-project' }).click()
    assert.match(await edit.getByRole('combobox', { name: 'Skill', exact: true }).textContent(), /explain-fixture/)
    await edit.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Delete /explain-project' }).click()
    await page.getByRole('dialog', { name: 'Delete /explain-project' }).getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('button', { name: 'Edit /explain-project' }).waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'New chat', exact: true }).first().click()
    await message.fill('/explain')
    await page.getByText('No matching commands', { exact: true }).waitFor()
    assert.equal(await option.count(), 0)
  } finally { await browser?.close(); await working.close() }
})

test('Chrome restores query navigation on refresh and browser back and forward', { timeout: 65_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const wait = { timeout: 5_000 }
    const sidebar = page.locator('#navigation')
    const control = name => sidebar.getByRole('button', { name, exact: true })
    const expectQuery = async values => {
      await page.waitForURL(url => ['page', 'tab', 'session', 'trace'].every(key =>
        url.searchParams.get(key) === (values[key] ?? null)), wait)
      assert.equal(new URL(page.url()).searchParams.get('keep'), '1')
    }
    await page.goto(host.url + '/?keep=1&session=' + session.id)
    const chat = page.getByRole('button', { name: 'New session', exact: true })
    await chat.waitFor(wait)
    for (const name of ['Agents', 'Teams', 'Library', 'Automations', 'Plugins']) {
      await control(name).click()
      await expectQuery({ page: name.toLowerCase(), ...(name === 'Plugins' ? { tab: 'extensions' } : {}) })
      await page.reload()
      await page.getByRole('heading', { name, level: 1 }).waitFor(wait)
    }
    const tabs = page.getByRole('tablist', { name: 'Plugin sections' })
    for (const [name, tab] of [['Skills', 'skills'], ['MCP servers', 'integrations'], ['Commands', 'commands']]) {
      await tabs.getByRole('tab', { name, exact: true }).click()
      await expectQuery({ page: 'plugins', tab })
      await page.reload()
      await tabs.getByRole('tab', { name, selected: true }).waitFor(wait)
    }
    await control('Settings').click()
    await expectQuery({ page: 'settings' })
    await page.reload()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.waitFor(wait)
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    await expectQuery({ page: 'plugins', tab: 'commands' })
    await chat.click()
    await expectQuery({ session: String(session.id) })
    await page.reload()
    await page.locator('.topbar-title').getByText('New session', { exact: true }).waitFor(wait)
    await page.goBack()
    await tabs.getByRole('tab', { name: 'Commands', selected: true }).waitFor(wait)
    await page.goBack()
    await tabs.getByRole('tab', { name: 'MCP servers', selected: true }).waitFor(wait)
    await page.goForward()
    await tabs.getByRole('tab', { name: 'Commands', selected: true }).waitFor(wait)
    await page.goForward()
    await expectQuery({ session: String(session.id) })
    const trace = page.getByRole('tab', { name: 'Trace' })
    await trace.click()
    await expectQuery({ session: String(session.id), trace: 'latest' })
    await page.reload()
    await page.getByRole('tab', { name: 'Trace', selected: true }).waitFor(wait)
    await page.goBack()
    await page.getByRole('tab', { name: 'Chat', selected: true }).waitFor(wait)
    await page.goForward()
    await page.getByRole('tab', { name: 'Trace', selected: true }).waitFor(wait)

    await page.goto(host.url + '/?keep=1&page=plugins&tab=invalid&session=' + session.id + '&trace=latest')
    await expectQuery({ page: 'plugins', tab: 'extensions' })
    await tabs.getByRole('tab', { name: 'Extensions', selected: true }).waitFor(wait)
    await page.goto(host.url + '/?keep=1&page=settings')
    await settings.waitFor(wait)
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    await expectQuery({})
  } finally { await browser?.close(); await working.close() }
})
