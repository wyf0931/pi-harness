import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright-core'
import { isImeComposing } from '../apps/web/src/keyboard.ts'
import { chooseOption, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)
const webkitExecutable = webkit.executablePath()
const hasWebkit = existsSync(webkitExecutable)

function keyEvent(key, fields = {}) {
  return { key, keyCode: 13, isComposing: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...fields }
}

async function dispatchImeKey(page, selector, { key = 'Enter', keyCode = 229, isComposing = false, composition = true } = {}) {
  return page.evaluate(({ selector, key, keyCode, isComposing, composition }) => {
    const element = document.querySelector(selector)
    if (!element) throw new Error('Missing target: ' + selector)
    if (composition) element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
    const event = new KeyboardEvent('keydown', {
      key, code: key === 'Enter' ? 'Enter' : key, bubbles: true, cancelable: true, isComposing,
      metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
    })
    Object.defineProperty(event, 'keyCode', { configurable: true, get: () => keyCode })
    element.dispatchEvent(event)
    if (composition) element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }))
    return event.defaultPrevented
  }, { selector, key, keyCode, isComposing, composition })
}

test('isImeComposing detects native and React IME event shapes', () => {
  assert.equal(isImeComposing({ ...keyEvent('Enter'), isComposing: true }), true)
  assert.equal(isImeComposing({ ...keyEvent('Enter'), keyCode: 229 }), true)
  assert.equal(isImeComposing({ ...keyEvent('Process') }), true)
  assert.equal(isImeComposing({ key: 'Enter', nativeEvent: { key: 'Enter', isComposing: false, keyCode: 229 } }), true)
  assert.equal(isImeComposing({ key: 'Enter', nativeEvent: { key: 'Enter', isComposing: true, keyCode: 13 } }), true)
  assert.equal(isImeComposing({ key: 'Enter', nativeEvent: { key: 'Enter', isComposing: false, keyCode: 13 } }), false)
  assert.equal(isImeComposing({ ...keyEvent('Enter') }), false)
})

test('Chrome Composer, slash menu, model search and SelectMenu ignore IME confirmation keys', { timeout: 120_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start()
    const [workspace] = (await json(host, '/workspaces'))
    await host.stop()
    const preferencesPath = join(working.data, 'preferences.json')
    const preferences = await readFile(preferencesPath, 'utf8').then(JSON.parse, error => {
      if (error.code !== 'ENOENT') throw error
      return {}
    })
    preferences.commands = [{ name: 'research', description: 'Research a topic', argumentHint: 'Topic',
      source: 'prompt', body: 'Reply exactly RESEARCH.' }]
    await writeFile(preferencesPath, JSON.stringify(preferences))
    host = await working.start()
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    page.setDefaultTimeout(12_000)
    const sent = []
    await page.route('**/api/sessions/*/messages', async route => {
      if (route.request().method() !== 'POST') return route.continue()
      sent.push(route.request().postDataJSON())
      await route.fulfill({ status: 202, contentType: 'application/json', body: '{}' })
    })
    await page.goto(host.url + '?session=' + session.id)
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    await composer.waitFor()
    const draft = '今天天气很好 candidate'
    await composer.fill(draft)
    await composer.press('Shift+Enter')
    assert.equal(await composer.inputValue(), draft + '\n')
    assert.equal(sent.length, 0)
    await composer.fill(draft)

    // compositionstart + Enter (isComposing true), then compositionend + Enter (keyCode 229).
    await dispatchImeKey(page, 'textarea[aria-label="Message"]', { isComposing: true, keyCode: 229, composition: true })
    await page.waitForTimeout(120)
    assert.equal(sent.length, 0)
    assert.equal(await composer.inputValue(), draft)
    await dispatchImeKey(page, 'textarea[aria-label="Message"]', { isComposing: false, keyCode: 229, composition: false })
    await page.waitForTimeout(120)
    assert.equal(sent.length, 0)
    assert.equal(await composer.inputValue(), draft)

    // A tracked composition session also blocks Enter even without legacy fields.
    await page.evaluate(() => {
      const element = document.querySelector('textarea[aria-label="Message"]')
      element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
      const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
      Object.defineProperty(event, 'keyCode', { configurable: true, get: () => 13 })
      element.dispatchEvent(event)
    })
    await page.waitForTimeout(80)
    assert.equal(sent.length, 0)
    await page.evaluate(() => {
      const element = document.querySelector('textarea[aria-label="Message"]')
      element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }))
    })

    // Model search stays open and does not implicitly submit the composer form during composition.
    await page.locator('.model-trigger').click()
    const search = page.getByRole('searchbox', { name: 'Search models' })
    await search.waitFor()
    await search.fill('demo')
    await dispatchImeKey(page, '.model-search', { isComposing: true, keyCode: 229 })
    await page.waitForTimeout(80)
    assert.equal(sent.length, 0)
    assert.equal(await page.locator('.model-options').count(), 1)
    await page.keyboard.press('Escape')
    await page.locator('.model-options').waitFor({ state: 'hidden' })

    // Normal Enter after composition sends the draft.
    await composer.focus()
    const response = page.waitForResponse(item => item.url().endsWith('/messages') && item.request().method() === 'POST')
    await page.keyboard.press('Enter')
    assert.equal((await response).status(), 202)
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Message"]')?.value === '')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].text, draft)

    // Slash menu must not select a command on IME Enter or arrow/Escape keys.
    await page.goto(host.url)
    await chooseOption(page.getByRole('combobox', { name: 'Workspace', exact: true }), 'workspace-one')
    const draftComposer = page.getByRole('textbox', { name: 'Message', exact: true })
    const menu = page.getByRole('listbox', { name: 'Slash commands' })
    await draftComposer.fill('/res')
    const option = menu.getByRole('option', { name: /\/research/ })
    await option.waitFor()
    assert.equal(await option.getAttribute('aria-selected'), 'true')
    await dispatchImeKey(page, 'textarea[aria-label="Message"]', { isComposing: true, keyCode: 229 })
    assert.equal(await draftComposer.inputValue(), '/res')
    await dispatchImeKey(page, 'textarea[aria-label="Message"]', { isComposing: false, keyCode: 229, composition: false })
    assert.equal(await draftComposer.inputValue(), '/res')
    await dispatchImeKey(page, 'textarea[aria-label="Message"]', { key: 'ArrowDown', keyCode: 229, composition: true })
    assert.equal(await option.getAttribute('aria-selected'), 'true')
    await dispatchImeKey(page, 'textarea[aria-label="Message"]', { key: 'Escape', keyCode: 229, composition: true })
    await option.waitFor()
    await page.keyboard.press('Enter')
    assert.equal(await draftComposer.inputValue(), '/research ')

    // SelectMenu ignores Escape while composing and still closes on a normal Escape.
    const workspaceTrigger = page.getByRole('combobox', { name: 'Workspace', exact: true })
    await workspaceTrigger.click()
    const listbox = page.getByRole('listbox', { name: 'Workspace' })
    await listbox.waitFor()
    await dispatchImeKey(page, '.select-menu-trigger', { key: 'Escape', keyCode: 229, composition: true })
    await listbox.waitFor()
    await page.keyboard.press('Escape')
    await listbox.waitFor({ state: 'hidden' })
  } finally { await browser?.close(); await working.close() }
})

test('WebKit Composer ignores IME confirmation Enter and sends on normal Enter', { skip: !hasWebkit, timeout: 90_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    browser = await webkit.launch()
    const page = await browser.newPage()
    page.setDefaultTimeout(12_000)
    const sent = []
    await page.route('**/api/sessions/*/messages', async route => {
      if (route.request().method() !== 'POST') return route.continue()
      sent.push(route.request().postDataJSON())
      await route.fulfill({ status: 202, contentType: 'application/json', body: '{}' })
    })
    await page.goto(host.url + '?session=' + session.id)
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    await composer.waitFor()
    await composer.fill('webkit 中文 candidate')
    await dispatchImeKey(page, 'textarea[aria-label="Message"]', { isComposing: true, keyCode: 229, composition: true })
    await page.waitForTimeout(120)
    await dispatchImeKey(page, 'textarea[aria-label="Message"]', { isComposing: false, keyCode: 229, composition: false })
    await page.waitForTimeout(120)
    assert.equal(sent.length, 0)
    assert.equal(await composer.inputValue(), 'webkit 中文 candidate')
    const response = page.waitForResponse(item => item.url().endsWith('/messages') && item.request().method() === 'POST')
    await page.keyboard.press('Enter')
    assert.equal((await response).status(), 202)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].text, 'webkit 中文 candidate')
  } finally { await browser?.close(); await working.close() }
})

test('Chrome QueueDock editor and Shortcuts recorder ignore IME confirmation', { timeout: 90_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    page.setDefaultTimeout(10_000)
    await page.addInitScript(() => {
      window.EventSource = class {
        constructor() {
          queueMicrotask(() => this.onmessage?.(new MessageEvent('message', {
            data: JSON.stringify({
              busy: true, partial: '', messages: [],
              queue: [{ id: 1, mode: 'followUp', text: 'Queued original', attachments: [] }],
            }),
          })))
        }
        close() {}
      }
    })
    const inboxRequests = []
    await page.route('**/api/sessions/*/inbox/*', async route => {
      inboxRequests.push(route.request().postDataJSON())
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ updated: true }) })
    })
    await page.goto(host.url + '?session=' + session.id)
    const list = page.getByRole('list', { name: 'Queued messages', exact: true })
    const first = list.getByRole('listitem').first()
    await first.getByText('Queued original', { exact: true }).waitFor()
    await first.getByRole('button', { name: 'Edit', exact: true }).click()
    const editor = list.getByRole('textbox', { name: 'Queued message', exact: true })
    await editor.fill('Edited queued message')
    await dispatchImeKey(page, '.queue-editor textarea', { isComposing: true, keyCode: 229 })
    await page.waitForTimeout(100)
    assert.equal(inboxRequests.length, 0)
    await editor.waitFor()
    await dispatchImeKey(page, '.queue-editor textarea', { isComposing: false, keyCode: 229, composition: false })
    await page.waitForTimeout(100)
    assert.equal(inboxRequests.length, 0)
    await editor.waitFor()
    const saved = page.waitForResponse(item => item.url().includes('/inbox/1'))
    await editor.press('Enter')
    assert.equal((await saved).status(), 200)
    await page.waitForFunction(() => !document.querySelector('.queue-editor'))
    assert.deepEqual(inboxRequests, [{ action: 'edit', text: 'Edited queued message' }])

    // Shortcut recording ignores legacy keyCode 229 / composing keydowns.
    await page.keyboard.press('Control+/')
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.waitFor()
    await settings.getByRole('heading', { name: 'Keyboard shortcuts', exact: true }).waitFor()
    await settings.getByRole('button', { name: 'Edit shortcut for Search sessions' }).click()
    const editing = settings.locator('[data-action="session.search"] [data-editing="true"]')
    await editing.waitFor()
    await dispatchImeKey(page, '[data-action="session.search"] button', { key: 'Enter', keyCode: 229, isComposing: true, composition: true })
    await page.waitForTimeout(100)
    assert.equal(await editing.count(), 1)
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('ohmyagent.shortcuts') ?? '{}')), {})
    await page.keyboard.press('Control+Shift+Y')
    assert.equal((await settings.locator('[data-action="session.search"] kbd').innerText()).trim(), '⌃⇧Y')
  } finally { await browser?.close(); await working.close() }
})
