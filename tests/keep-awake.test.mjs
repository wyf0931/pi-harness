import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { DEFAULT_KEEP_AWAKE_SETTINGS } from '../packages/protocol/index.ts'
import { normalizeKeepAwakeSettings } from '../packages/pi-adapter/preferences.ts'
import { en as enMessages } from '../apps/web/src/i18n/en.ts'
import { zhCN as zhMessages } from '../apps/web/src/i18n/zh-CN.ts'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('keep-awake defaults Off, validates input, and persists across Host restarts', async () => {
  assert.deepEqual(normalizeKeepAwakeSettings(), DEFAULT_KEEP_AWAKE_SETTINGS)
  assert.deepEqual(normalizeKeepAwakeSettings({ enabled: true }), { enabled: true })
  assert.deepEqual(normalizeKeepAwakeSettings({ enabled: false }), { enabled: false })
  assert.deepEqual(normalizeKeepAwakeSettings({ enabled: 'yes' }), { enabled: false })

  const temporary = await fixture()
  try {
    const host1 = await temporary.start()
    const initial = await json(host1, '/settings')
    assert.deepEqual(initial.keepAwake, { enabled: false })
    assert.equal(initial.hostPlatform, process.platform)
    assert.deepEqual(await json(host1, '/settings/keep-awake'), { enabled: false })

    const invalid = await fetch(`${host1.url}/api/settings/keep-awake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: 'invalid' }),
    })
    assert.equal(invalid.status, 400)

    const savedOn = await json(host1, '/settings/keep-awake', { body: { enabled: true } })
    assert.deepEqual(savedOn, { enabled: true })
    await host1.stop()

    const host2 = await temporary.start()
    const afterRestart = await json(host2, '/settings')
    assert.deepEqual(afterRestart.keepAwake, { enabled: true })
    assert.deepEqual(await json(host2, '/settings/keep-awake'), { enabled: true })

    const savedOff = await json(host2, '/settings/keep-awake', { body: { enabled: false } })
    assert.deepEqual(savedOff, { enabled: false })
    await host2.stop()

    const host3 = await temporary.start()
    assert.deepEqual(await json(host3, '/settings/keep-awake'), { enabled: false })
  } finally {
    await temporary.close()
  }
})

test('Settings → General Keep system awake toggle works in desktop macOS mode and 390px zh-CN layout', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    browser = await chromium.launch({ executablePath, headless: true })
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 } })
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))

    await page.addInitScript(() => {
      try {
        const persisted = JSON.parse(localStorage.getItem('__mockKeepAwake') || 'null')
        window.__keepAwakeState = persisted ?? { supported: true, enabled: false, active: false }
      } catch {
        window.__keepAwakeState = { supported: true, enabled: false, active: false }
      }
      window.__keepAwakeCalls = []
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          window.__keepAwakeCalls.push({ cmd, args })
          if (cmd === 'keep_awake_status') return { ...window.__keepAwakeState }
          if (cmd === 'set_keep_awake') {
            const enabled = Boolean(args?.enabled)
            window.__keepAwakeState = { supported: true, enabled, active: enabled }
            try { localStorage.setItem('__mockKeepAwake', JSON.stringify(window.__keepAwakeState)) } catch {}
            return { ...window.__keepAwakeState }
          }
          if (cmd === 'notification_permission_status') return 'unsupported'
          if (cmd === 'update_status') return null
          return null
        },
      }
    })

    await page.route('**/api/settings', async route => {
      const response = await route.fetch()
      const data = await response.json()
      data.hostPlatform = 'darwin'
      await route.fulfill({ response, json: data })
    })

    await page.goto(`${host.url}/?page=settings&section=general`, { waitUntil: 'networkidle' })

    const section = page.locator('.keep-awake-section')
    await section.waitFor({ state: 'visible' })
    const toggle = section.getByRole('switch')
    assert.equal(await toggle.isChecked(), false)
    assert.equal(await section.locator('.keep-awake-status-badge').count(), 0)

    await toggle.click()
    await section.locator('.keep-awake-status-badge').waitFor({ state: 'visible' })
    assert.equal(await toggle.isChecked(), true)
    assert.deepEqual(await json(host, '/settings/keep-awake'), { enabled: true })

    const callsAfterOn = await page.evaluate(() => window.__keepAwakeCalls)
    assert.ok(callsAfterOn.some(call => call.cmd === 'set_keep_awake' && call.args?.enabled === true))

    // Reload preserves enabled state and syncs back into the desktop bridge.
    await page.reload({ waitUntil: 'networkidle' })
    await section.waitFor({ state: 'visible' })
    assert.equal(await toggle.isChecked(), true)
    await section.locator('.keep-awake-status-badge').waitFor({ state: 'visible' })

    // Switch to zh-CN and verify 390px narrow viewport has no horizontal overflow.
    await page.evaluate(() => localStorage.setItem('ohmyagent.locale', 'zh-CN'))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload({ waitUntil: 'networkidle' })
    await section.waitFor({ state: 'visible' })
    const headingText = await section.locator('h3').innerText()
    assert.equal(headingText.trim(), zhMessages['settings.keepAwake.title'])
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
    assert.equal(overflow, false, '390px zh-CN Settings → General should not overflow horizontally')

    // Toggle back Off and verify Host + desktop bridge reflect it.
    await toggle.click()
    await section.locator('.keep-awake-status-badge').waitFor({ state: 'hidden' })
    assert.equal(await toggle.isChecked(), false)
    assert.deepEqual(await json(host, '/settings/keep-awake'), { enabled: false })
    const callsAfterOff = await page.evaluate(() => window.__keepAwakeCalls)
    assert.ok(callsAfterOff.some(call => call.cmd === 'set_keep_awake' && call.args?.enabled === false))

    assert.deepEqual(pageErrors, [])
  } finally {
    await browser?.close()
    await temporary.close()
  }
})

test('Keep system awake shows browser fallback on macOS web and hides on non-macOS hosts', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    browser = await chromium.launch({ executablePath, headless: true })
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 } })
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))

    let mockedPlatform = 'darwin'
    await page.route('**/api/settings', async route => {
      const response = await route.fetch()
      const data = await response.json()
      data.hostPlatform = mockedPlatform
      await route.fulfill({ response, json: data })
    })

    await page.goto(`${host.url}/?page=settings&section=general`, { waitUntil: 'networkidle' })
    const section = page.locator('.keep-awake-section')
    await section.waitFor({ state: 'visible' })
    const toggle = section.getByRole('switch')
    await toggle.click()
    await page.getByText(enMessages['settings.keepAwake.hintBrowserFallback']).waitFor({ state: 'visible' })
    assert.equal(await section.locator('.keep-awake-status-badge').count(), 0)

    mockedPlatform = 'linux'
    await page.reload({ waitUntil: 'networkidle' })
    await page.locator('.general-settings').waitFor({ state: 'visible' })
    assert.equal(await page.locator('.keep-awake-section').count(), 0)

    assert.deepEqual(pageErrors, [])
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
