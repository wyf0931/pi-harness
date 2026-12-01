import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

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
    await page.getByRole('heading', { name: 'New session' }).waitFor(wait)
    assert.equal(await page.locator('.sidebar').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(249, 250, 251)')
    assert.equal(await page.locator('.sidebar').evaluate(element => element.getBoundingClientRect().width), 280)
    assert.equal(await page.locator('.composer').evaluate(element => getComputedStyle(element).borderRadius), '28px')
    await page.emulateMedia({ colorScheme: 'dark' })
    assert.equal(await page.locator('.main-pane').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(21, 21, 23)')
    await page.emulateMedia({ colorScheme: 'light' })

    await page.getByRole('textbox', { name: 'Message' }).fill('Call workspace_files and return the filename it found.')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.locator('.assistant-message').getByText(/example\.txt/).last().waitFor(wait)
    await page.locator('summary').filter({ hasText: 'workspace_files' }).click()
    await page.locator('.tool-detail').getByText('example.txt', { exact: true }).waitFor(wait)
    const firstUrl = page.url()
    await page.reload()
    await page.locator('.assistant-message').getByText(/example\.txt/).last().waitFor(wait)

    await page.getByRole('combobox', { name: 'Workspace' }).selectOption({ label: 'workspace-two' })
    await page.getByRole('button', { name: 'New session' }).click()
    await page.waitForURL(url => url.searchParams.has('session') && url.href !== firstUrl)
    await page.getByRole('textbox', { name: 'Message' }).fill('Write a detailed 500 word essay about rural observatories.')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByRole('button', { name: 'Stop generation' }).click(wait)
    await page.getByText('Generation stopped.', { exact: true }).waitFor(wait)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Open navigation' }).click()
    await page.getByRole('button', { name: 'Search workspaces and sessions' }).click()
    await page.getByRole('textbox', { name: 'Find workspaces or sessions' }).fill('workspace_files')
    await page.getByRole('navigation', { name: 'Sessions' }).getByRole('button', { name: /Call workspace_files/ }).click()
    assert.equal(page.url(), firstUrl)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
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
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('heading', { name: /Qwen Token Plan/ }).waitFor(wait)
    assert.match(await page.locator('.provider-list button').first().innerText(), /^Qwen Token Plan/)
    await page.getByLabel(/Qwen.*API key/).waitFor(wait)
    assert.equal(await page.getByLabel(/Qwen.*API key/).inputValue(), '')
    await page.getByRole('button', { name: 'Appearance' }).click()
    await page.getByLabel('Theme').selectOption('warm')
    assert.equal(await page.locator('.main-pane').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(250, 249, 245)')
    await page.reload()
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'warm')

    await page.getByRole('button', { name: 'Plugins' }).click()
    await page.getByRole('heading', { name: 'Installed plugins' }).waitFor(wait)
    await page.getByRole('heading', { name: 'Management pages' }).waitFor(wait)
    await page.getByRole('button', { name: 'Skills' }).click()
    await page.getByRole('textbox', { name: 'Search skills' }).fill('explain-fixture')
    await page.getByRole('button', { name: /explain-fixture/ }).click()
    await page.getByRole('button', { name: 'Use in new session' }).click()
    assert.match(await page.getByRole('textbox', { name: 'Message' }).inputValue(), /Explain this project concisely/)

    await page.getByRole('button', { name: 'Add workspace' }).click()
    const folder = page.getByRole('dialog', { name: 'Add workspace' })
    await folder.getByLabel('Folder path').fill(join(working.projects, 'chrome'))
    await folder.getByLabel('Name').fill('Chrome project')
    await folder.getByLabel('Create a new folder').check()
    await folder.getByRole('button', { name: 'Add workspace' }).click()
    await page.getByRole('button', { name: 'Chrome project', exact: true }).waitFor(wait)

    await page.getByRole('button', { name: 'MCP', exact: true }).click()
    await page.getByRole('heading', { name: 'installed_files' }).waitFor(wait)
    await page.getByRole('button', { name: 'Add server' }).click()
    const mcp = page.getByRole('dialog', { name: 'Add MCP server' })
    await mcp.getByLabel('Name').fill('chrome_files')
    await mcp.getByLabel('Command').fill(process.execPath)
    await mcp.getByLabel('Arguments').fill(working.mcpScript + '\n' + join(working.paths[0], 'example.txt'))
    await mcp.getByRole('button', { name: 'Save server' }).click()
    const row = page.locator('.mcp-row').filter({ has: page.getByRole('heading', { name: 'chrome_files' }) })
    await row.getByRole('button', { name: 'Connect', exact: true }).click()
    await row.getByRole('button', { name: 'Disconnect' }).waitFor(wait)

    await page.getByRole('button', { name: 'Automations' }).click()
    await page.getByRole('button', { name: 'New automation' }).click()
    const task = page.getByRole('dialog', { name: 'New automation' })
    await task.getByLabel('Name').fill('Chromium task')
    await task.getByLabel('Prompt').fill('Summarize this workspace.')
    await task.getByRole('button', { name: 'Create automation' }).click()
    await page.getByRole('heading', { name: 'Chromium task' }).waitFor(wait)
    await page.getByRole('button', { name: 'Pause' }).click()
    await page.getByRole('button', { name: 'Resume' }).waitFor(wait)
    if (process.env.PI_SCREENSHOT) await page.screenshot({ path: process.env.PI_SCREENSHOT })
    assert.deepEqual(errors, [])
  } finally { await browser?.close(); await working.close() }
})
