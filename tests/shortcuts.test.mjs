import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { customizableShortcuts, fixedShortcuts, formatShortcut, matchesShortcut } from '../apps/web/src/shortcuts.ts'
import { chooseOption, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function keyEvent(key, modifiers = {}) {
  return { key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...modifiers }
}

test('Shortcut definitions adapt DSH defaults to Omatelier features and format platform keys', () => {
  assert.deepEqual(customizableShortcuts.map(action => action.id), [
    'command.palette', 'session.new', 'session.search', 'workspace.add', 'session.rename',
    'sidebar.toggle', 'files.toggle', 'settings.open', 'shortcuts.cheatsheet',
  ])
  assert.deepEqual(
    Object.fromEntries(customizableShortcuts.map(action => [action.id, action.defaultBinding])),
    {
      'command.palette': 'Mod+K',
      'session.new': 'Mod+N',
      'session.search': 'Shift+Mod+F',
      'workspace.add': 'Mod+O',
      'session.rename': 'Mod+Alt+G',
      'sidebar.toggle': 'Mod+B',
      'files.toggle': 'Mod+Alt+B',
      'settings.open': 'Mod+,',
      'shortcuts.cheatsheet': 'Mod+/',
    },
  )
  assert.deepEqual(fixedShortcuts.map(action => action.id), [
    'input.send', 'input.newline', 'input.complementary', 'input.commandMenu', 'input.stop',
    'settings.fontIncrease', 'settings.fontDecrease', 'menus.move', 'menus.select', 'menus.close',
  ])
  for (const omitted of ['fork', 'archive', 'unread', 'browser', 'terminal', 'split', 'approval']) {
    assert.ok(!fixedShortcuts.some(action => action.id.includes(omitted)))
    assert.ok(!customizableShortcuts.some(action => action.id.includes(omitted)))
  }
  assert.equal(formatShortcut('Mod+Alt+G', true), '⌥⌘G')
  assert.equal(formatShortcut('Shift+Mod+=', true), '⇧⌘=')
  assert.equal(formatShortcut('Mod+,', true), '⌘,')
  assert.equal(formatShortcut('Mod+/', true), '⌘/')
  assert.equal(formatShortcut('Mod+Alt+G', false), 'Ctrl+Alt+G')
  assert.equal(formatShortcut('Shift+Enter', true), '⇧Enter')
  assert.equal(matchesShortcut(keyEvent('n', { metaKey: true }), 'Mod+N'), true)
  assert.equal(matchesShortcut(keyEvent('n', { ctrlKey: true }), 'Mod+N'), true)
  assert.equal(matchesShortcut(keyEvent('g', { metaKey: true, altKey: true }), 'Mod+Alt+G'), true)
  assert.equal(matchesShortcut(keyEvent('g', { metaKey: true }), 'Mod+Alt+G'), false)
  assert.equal(matchesShortcut(keyEvent('+', { metaKey: true, shiftKey: true }), 'Shift+Mod+='), true)
})

test('Chrome Settings → Shortcuts lists, edits, validates, persists, resets, and runs shortcuts', { timeout: 90_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const settings = await json(host, '/settings')
    const workspace = settings.workspaces[0]
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    page.setDefaultTimeout(10_000)
    await page.goto(host.url)
    await chooseOption(page.getByRole('combobox', { name: 'Workspace', exact: true }), 'workspace-one')

    // Cmd/Ctrl+K opens Command Palette; Escape closes it; Cmd/Ctrl+Shift+F opens sidebar search; Cmd/Ctrl+O opens Add workspace.
    await page.keyboard.press('Control+k')
    const paletteDialog = page.getByRole('dialog', { name: 'Command palette' })
    await paletteDialog.waitFor()
    await page.keyboard.press('Escape')
    await paletteDialog.waitFor({ state: 'hidden' })
    await page.keyboard.press('Control+Shift+F')
    const searchInput = page.getByRole('textbox', { name: 'Find workspaces or sessions' })
    await searchInput.waitFor()
    await page.keyboard.press('Control+o')
    const addDialog = page.getByRole('dialog', { name: 'Add workspace' })
    await addDialog.waitFor()
    await page.keyboard.press('Escape')
    await addDialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Search workspaces and sessions' }).click()
    await searchInput.waitFor({ state: 'hidden' })

    // Cmd/Ctrl+/ opens Settings directly on the Shortcuts section.
    await page.keyboard.press('Control+/')
    const settingsDialog = page.getByRole('dialog', { name: 'Settings' })
    await settingsDialog.waitFor()
    await settingsDialog.getByRole('heading', { name: 'Keyboard shortcuts', exact: true }).waitFor()
    const shortcutsNav = settingsDialog.getByRole('navigation').getByRole('button', { name: 'Shortcuts', exact: true })
    assert.equal(await shortcutsNav.getAttribute('aria-current'), 'page')

    // Editable bindings and fixed read-only actions are grouped and formatted with macOS symbols.
    const expectedKeys = {
      'command.palette': '⌘K',
      'session.new': '⌘N',
      'session.search': '⇧⌘F',
      'workspace.add': '⌘O',
      'session.rename': '⌥⌘G',
      'sidebar.toggle': '⌘B',
      'files.toggle': '⌥⌘B',
      'settings.open': '⌘,',
      'shortcuts.cheatsheet': '⌘/',
    }
    for (const [action, key] of Object.entries(expectedKeys)) {
      assert.equal((await settingsDialog.locator(`[data-action="${action}"] kbd`).innerText()).trim(), key)
    }
    for (const [fixed, keys] of Object.entries({
      'input.send': 'Enter',
      'input.newline': '⇧Enter',
      'input.complementary': '⌘Enter / ⌃Enter',
      'input.commandMenu': '/',
      'input.stop': 'Esc×2',
      'settings.fontIncrease': '⌘= / ⇧⌘=',
      'settings.fontDecrease': '⌘-',
      'menus.move': '↑ / ↓',
      'menus.select': 'Enter',
      'menus.close': 'Esc',
    })) {
      const row = settingsDialog.locator(`[data-fixed="${fixed}"]`)
      await row.waitFor()
      assert.equal(await row.locator('.shortcut-fixed-tag').innerText(), 'Fixed')
      const text = (await row.locator('.shortcut-fixed-keys').innerText()).replace(/\s+/g, '')
      assert.equal(text, keys.replace(/\s+/g, ''))
    }
    for (const omitted of ['Fork session', 'Archive session', 'New terminal', 'Approval', 'Toggle read / unread']) {
      assert.equal(await settingsDialog.getByText(omitted, { exact: true }).count(), 0, `${omitted} should be omitted`)
    }

    // Recording a conflicting key is rejected; a free combination is persisted.
    await settingsDialog.getByRole('button', { name: 'Edit shortcut for Search sessions' }).click()
    await settingsDialog.locator('[data-action="session.search"] [data-editing="true"]').waitFor()
    await page.keyboard.press('Control+b')
    await settingsDialog.getByRole('alert').filter({ hasText: 'Shortcut is already used by Toggle left sidebar.' }).waitFor()
    await settingsDialog.locator('[data-action="session.search"] [data-editing="true"]').filter({ hasText: 'Press keys…' }).waitFor()
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('ohmyagent.shortcuts') ?? '{}')), {})
    await page.keyboard.press('Control+Shift+Y')
    assert.equal((await settingsDialog.locator('[data-action="session.search"] kbd').innerText()).trim(), '⌃⇧Y')
    assert.equal(await settingsDialog.locator('[data-action="session.search"] .shortcut-modified').innerText(), 'Modified')
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('ohmyagent.shortcuts') ?? '{}'))
    assert.equal(stored['session.search'], 'Ctrl+Shift+Y')

    // The edited binding actually opens search after closing Settings, and survives reload.
    await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()
    await settingsDialog.waitFor({ state: 'hidden' })
    await searchInput.waitFor({ state: 'hidden' })
    await page.keyboard.press('Control+Shift+Y')
    await searchInput.waitFor()
    await page.reload()
    await chooseOption(page.getByRole('combobox', { name: 'Workspace', exact: true }), 'workspace-one')
    await page.keyboard.press('Control+/')
    await settingsDialog.waitFor()
    await settingsDialog.getByRole('heading', { name: 'Keyboard shortcuts', exact: true }).waitFor()
    assert.equal((await settingsDialog.locator('[data-action="session.search"] kbd').innerText()).trim(), '⌃⇧Y')
    assert.equal(await settingsDialog.locator('[data-action="session.search"] .shortcut-modified').innerText(), 'Modified')

    // Reset all restores defaults and clears storage; individual reset is also available.
    await settingsDialog.getByRole('button', { name: 'Reset all' }).click()
    assert.equal((await settingsDialog.locator('[data-action="session.search"] kbd').innerText()).trim(), '⇧⌘F')
    assert.equal(await settingsDialog.locator('.shortcut-modified').count(), 0)
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('ohmyagent.shortcuts') ?? '{}')), {})
    await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()

    // Fixed font-size shortcuts and the left sidebar toggle use the same registry.
    const fontSize = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--content-font-size').trim())
    assert.equal(await fontSize(), '14px')
    await page.keyboard.press('Control+=')
    assert.equal(await fontSize(), '15px')
    await page.keyboard.press('Control+-')
    assert.equal(await fontSize(), '14px')
    assert.equal(await page.locator('.app-shell').getAttribute('data-sidebar-collapsed'), 'false')
    await page.keyboard.press('Control+b')
    assert.equal(await page.locator('.app-shell').getAttribute('data-sidebar-collapsed'), 'true')
    await page.keyboard.press('Control+b')
    assert.equal(await page.locator('.app-shell').getAttribute('data-sidebar-collapsed'), 'false')

    // Session shortcuts: rename selected chat and start a new draft.
    await page.goto(host.url + '?session=' + session.id)
    await page.locator('.topbar-title').filter({ hasText: 'New session' }).waitFor()
    await page.keyboard.press('Control+Alt+G')
    const renameDialog = page.getByRole('dialog', { name: 'Rename chat' })
    await renameDialog.waitFor()
    await page.keyboard.press('Escape')
    await renameDialog.waitFor({ state: 'hidden' })
    await page.keyboard.press('Control+Alt+B')
    await page.locator('dialog.chat-files[open]').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('dialog.chat-files[open]').waitFor({ state: 'hidden' })
    await page.keyboard.press('Control+n')
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('session'))

    // Settings opens from Cmd/Ctrl+, and the tab is reachable from the Settings navigation.
    await page.keyboard.press('Control+,')
    await settingsDialog.waitFor()
    await settingsDialog.getByRole('heading', { name: 'Models', exact: true }).waitFor()
    await shortcutsNav.click()
    await settingsDialog.getByRole('heading', { name: 'Keyboard shortcuts', exact: true }).waitFor()

    // Narrow layout remains usable without horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)
    assert.equal(await settingsDialog.locator('.shortcut-row').first().evaluate(row => row.getBoundingClientRect().right <= 390), true)

    // Fixed message shortcuts: complementary Queue/Steer on Cmd/Ctrl+Enter and double Esc stop.
    const composerPage = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    await composerPage.addInitScript(() => {
      window.EventSource = class {
        constructor() {
          queueMicrotask(() => this.onmessage?.(new MessageEvent('message', {
            data: JSON.stringify({ busy: true, queue: [], messages: [], partial: '' }),
          })))
        }
        close() {}
      }
    })
    const sentBodies = []
    const stopRequests = []
    await composerPage.route('**/api/sessions/*/messages', async route => {
      if (route.request().method() !== 'POST') return route.continue()
      sentBodies.push(route.request().postDataJSON())
      await route.fulfill({ status: 202, contentType: 'application/json', body: '{}' })
    })
    await composerPage.route('**/api/sessions/*/stop', async route => {
      stopRequests.push(route.request().url())
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    await composerPage.goto(host.url + '?session=' + session.id)
    const composer = composerPage.getByRole('textbox', { name: 'Message' })
    await composer.waitFor()
    assert.equal(await composer.getAttribute('placeholder'), 'Queue a message for the next run…')
    await composerPage.getByRole('button', { name: 'Stop generation' }).waitFor()
    const stopRequest = composerPage.waitForRequest(request => request.url().endsWith('/stop'))
    const stopResponse = composerPage.waitForResponse(response => response.url().endsWith('/stop'))
    await composerPage.keyboard.press('Escape')
    await composerPage.keyboard.press('Escape')
    await Promise.all([stopRequest, stopResponse])
    await composerPage.waitForFunction(() => !document.querySelector('.composer .send')?.disabled)
    assert.equal(stopRequests.length, 1)
    await composer.fill('steer via complementary shortcut')
    await composerPage.keyboard.press('Control+Enter')
    await composerPage.waitForFunction(() => document.querySelector('textarea[aria-label="Message"]')?.value === '')
    assert.equal(sentBodies.length, 1)
    assert.equal(sentBodies[0].text, 'steer via complementary shortcut')
    assert.equal(sentBodies[0].whenBusy, 'steer')
    await composer.fill('queue with Enter')
    await composerPage.keyboard.press('Enter')
    await composerPage.waitForFunction(() => document.querySelector('textarea[aria-label="Message"]')?.value === '')
    assert.equal(sentBodies.length, 2)
    assert.equal(sentBodies[1].whenBusy, 'followUp')
  } finally {
    await browser?.close()
    await working.close()
  }
})
