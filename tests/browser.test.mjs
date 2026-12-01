import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('the browser sends, renders tool results, restores history, and switches workspaces', { timeout: 45_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ colorScheme: 'light', viewport: { width: 1280, height: 800 } })
    const errors = []
    page.on('pageerror', error => { errors.push(error.message); console.error(error) })
    page.on('response', response => { if (response.status() >= 400) console.error(response.status(), response.url()) })
    const wait = { timeout: 12_000 }
    await page.goto(host.url)
    await page.getByRole('heading', { name: 'New session' }).waitFor(wait)
    assert.equal(await page.locator('.sidebar').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(249, 250, 251)')
    assert.equal(await page.locator('.sidebar').evaluate(element => element.getBoundingClientRect().width), 280)
    assert.equal(await page.locator('.composer').evaluate(element => getComputedStyle(element).borderRadius), '28px')
    assert.ok(await page.locator('.hero-workspace').getByRole('combobox').isVisible())
    await page.emulateMedia({ colorScheme: 'dark' })
    assert.equal(await page.locator('.main-pane').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(21, 21, 23)')
    await page.emulateMedia({ colorScheme: 'light' })
    if (process.env.PI_SCREENSHOT) await page.screenshot({ path: process.env.PI_SCREENSHOT.replace(/\.png$/, '-desktop.png') })
    await page.getByText('Local simulation', { exact: true }).waitFor(wait)
    await page.getByRole('textbox', { name: 'Message' }).fill('List the files at the workspace root.')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByRole('button', { name: 'Stop generation' }).waitFor(wait)
    await page.getByText('The workspace inspection is complete.', { exact: false }).waitFor(wait)
    await page.locator('summary').filter({ hasText: 'workspace_files' }).click()
    await page.getByText('example.txt', { exact: true }).waitFor(wait)
    await page.getByRole('button', { name: 'Send message' }).waitFor(wait)
    const firstUrl = page.url()
    assert.match(firstUrl, /\?session=\d+/)
    await page.reload()
    await page.getByText('The workspace inspection is complete.', { exact: false }).waitFor(wait)

    await page.getByRole('combobox', { name: 'Workspace' }).selectOption({ label: 'workspace-two' })
    await page.getByRole('button', { name: 'New session' }).click()
    await page.waitForURL(url => url.searchParams.has('session') && url.href !== firstUrl)
    assert.equal(await page.locator('select[aria-label="Workspace"] option:checked').textContent(), 'workspace-two')

    await page.getByRole('textbox', { name: 'Message' }).fill('Start a response to stop')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByRole('button', { name: 'Stop generation' }).click(wait)
    await page.getByText('Generation stopped.', { exact: true }).waitFor(wait)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Open navigation' }).click()
    await page.getByRole('navigation', { name: 'Sessions' }).getByRole('button', { name: /List the files/ }).click()
    assert.equal(page.url(), firstUrl)
    await page.getByText('The workspace inspection is complete.', { exact: false }).waitFor(wait)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    if (process.env.PI_SCREENSHOT) await page.screenshot({ path: process.env.PI_SCREENSHOT })
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await working.close()
  }
})
