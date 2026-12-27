import { strict as assert } from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { checkUiQuality } from '../scripts/check-ui-quality.mjs'
import { chooseOption, fixture } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('UI quality gate passes on repo and catches injected select, dialog, and raw hex violations', () => {
  const repoViolations = checkUiQuality()
  assert.deepEqual(repoViolations, [], `Expected 0 violations in repo, got:\n${repoViolations.join('\n')}`)

  const tempRoot = mkdtempSync(join(tmpdir(), 'oma-ui-quality-'))
  try {
    mkdirSync(join(tempRoot, 'apps/web/src/styles'), { recursive: true })
    writeFileSync(
      join(tempRoot, 'apps/web/src/BadPage.tsx'),
      `export function BadPage() {
  return <div>
    <select><option>bad</option></select>
    <dialog open>bad</dialog>
  </div>
}
`,
    )
    // Allowed control-ui.tsx dialog should NOT trigger
    writeFileSync(
      join(tempRoot, 'apps/web/src/control-ui.tsx'),
      'export function Overlay() { return <dialog /> }\n',
    )
    writeFileSync(
      join(tempRoot, 'apps/web/src/styles.css'),
      `:root { --accent: #414ee4; }
:root[data-palette="omatelier"] { --accent: light-dark(#414ee4, #8c9eff); }
.bad-rule { color: #ff00aa; }
`,
    )
    writeFileSync(
      join(tempRoot, 'apps/web/src/styles/partial.css'),
      `/* comment #123 should be ignored */
.partial-bad { background: #123456; }
`,
    )

    const violations = checkUiQuality(tempRoot)
    assert.equal(violations.length, 4, `Expected 4 violations, got:\n${violations.join('\n')}`)
    assert.ok(violations.some(v => v.includes('BadPage.tsx') && v.includes('<select>')))
    assert.ok(violations.some(v => v.includes('BadPage.tsx') && v.includes('<dialog>')))
    assert.ok(violations.some(v => v.includes('styles.css') && v.includes('#ff00aa')))
    assert.ok(violations.some(v => v.includes('styles/partial.css') && v.includes('#123456')))
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
})

test('Chrome E2E: W2 Omatelier default theme, Toast, EmptyState (390px), and Sidebar resize handle', { timeout: 90_000 }, async t => {
  const working = await fixture()
  t.after(() => working.close())

  const host = await working.start()
  const browser = await chromium.launch({ headless: true, executablePath })
  t.after(() => browser.close())

  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  await page.goto(host.url)
  await page.locator('.welcome').waitFor()

  // ── 1. Omatelier is default theme in Light & Dark, switches to Meta/Pinterest/Apple and persists ──
  assert.equal(await page.locator('html').getAttribute('data-palette'), 'omatelier')

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('button', { name: 'General', exact: true }).click()

  await settings.getByRole('button', { name: 'Light', exact: true }).click()
  const lightCanvas = await page.locator('.main-pane').evaluate(el => getComputedStyle(el).backgroundColor)
  await settings.getByRole('button', { name: 'Dark', exact: true }).click()
  const darkCanvas = await page.locator('.main-pane').evaluate(el => getComputedStyle(el).backgroundColor)
  assert.notEqual(lightCanvas, darkCanvas, 'Omatelier Light and Dark canvases should differ')

  const themeSelect = settings.getByRole('combobox', { name: 'Theme', exact: true })
  for (const id of ['meta', 'pinterest', 'apple', 'omatelier']) {
    await chooseOption(themeSelect, id)
    assert.equal(await page.locator('html').getAttribute('data-palette'), id)
  }

  await chooseOption(themeSelect, 'meta')
  await settings.getByRole('button', { name: 'Light', exact: true }).click()
  await settings.getByRole('button', { name: 'Close dialog' }).click()
  await page.reload()
  assert.equal(await page.locator('html').getAttribute('data-palette'), 'meta')
  assert.equal(await page.locator('html').getAttribute('data-appearance'), 'light')

  // Switch back to Omatelier for the rest of the checks
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await settings.getByRole('button', { name: 'General', exact: true }).click()
  await chooseOption(settings.getByRole('combobox', { name: 'Theme', exact: true }), 'omatelier')

  // ── 2. Toast appears (role="status") on save and dismisses cleanly ──
  await settings.getByRole('button', { name: 'Conversation', exact: true }).click()
  const saveButton = settings.getByRole('button', { name: 'Save guardrails', exact: true })
  await saveButton.click()

  const toastItem = page.locator('.toast-viewport [role="status"]').first()
  await toastItem.waitFor({ state: 'visible' })
  assert.match(await toastItem.textContent() ?? '', /Settings saved/i)

  await settings.getByRole('button', { name: 'Close dialog' }).click()
  await toastItem.getByRole('button', { name: 'Dismiss notification' }).click()
  await toastItem.waitFor({ state: 'detached' })

  // ── 3. Sidebar resize handle drags & double-click resets width cleanly ──
  const sidebar = page.locator('#navigation')
  const handle = page.locator('.sidebar-resize-handle')
  const initialBox = await sidebar.boundingBox()
  const handleBox = await handle.boundingBox()
  assert.ok(initialBox && handleBox, 'sidebar and resize handle should be visible on desktop')
  assert.ok(Math.abs(initialBox.width - 280) <= 2, `expected default sidebar width ~280px, got ${initialBox.width}`)

  const startX = handleBox.x + handleBox.width / 2
  const startY = handleBox.y + handleBox.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 60, startY, { steps: 6 })
  await page.mouse.up()

  const resizedBox = await sidebar.boundingBox()
  assert.ok(resizedBox && resizedBox.width >= 330 && resizedBox.width <= 350, `expected resized width ~340px, got ${resizedBox?.width}`)
  assert.equal(await page.evaluate(() => localStorage.getItem('ohmyagent.sidebar-width')), String(Math.round(resizedBox.width)))

  await handle.dblclick()
  const resetBox = await sidebar.boundingBox()
  assert.ok(resetBox && Math.abs(resetBox.width - 280) <= 2, `expected reset width ~280px, got ${resetBox?.width}`)
  assert.equal(await page.evaluate(() => localStorage.getItem('ohmyagent.sidebar-width')), null)

  // ── 4. Actionable EmptyState renders with CTA on empty Teams / Automations / Library / MCP (390px no overflow) ──
  await page.setViewportSize({ width: 390, height: 844 })

  const openPanel = async name => {
    await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
    await page.getByRole('navigation', { name: 'Panels' }).getByRole('button', { name, exact: true }).click()
  }

  // Teams
  await openPanel('Teams')
  const teamsEmpty = page.locator('.empty-state')
  await teamsEmpty.waitFor({ state: 'visible' })
  assert.ok(await teamsEmpty.getByRole('button').count() >= 1, 'Teams EmptyState should have CTA')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true, 'Teams empty state should not overflow 390px')

  // Automations
  await openPanel('Automations')
  const autoEmpty = page.locator('.empty-state')
  await autoEmpty.waitFor({ state: 'visible' })
  assert.ok(await autoEmpty.getByRole('button').count() >= 1, 'Automations EmptyState should have CTA')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true, 'Automations empty state should not overflow 390px')

  // Library
  await openPanel('Library')
  const libEmpty = page.locator('.empty-state')
  await libEmpty.waitFor({ state: 'visible' })
  assert.ok(await libEmpty.getByRole('button').count() >= 1, 'Library EmptyState should have CTA')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true, 'Library empty state should not overflow 390px')

  // MCP (under Plugins -> MCP tab, with empty server list)
  await page.route('**/api/mcp', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ servers: [] }),
  }))
  await openPanel('Plugins')
  await page.getByRole('tab', { name: /MCP/i }).click()
  const mcpEmpty = page.getByRole('tabpanel', { name: /MCP/i }).locator('.empty-state')
  await mcpEmpty.waitFor({ state: 'visible' })
  assert.ok(await mcpEmpty.getByRole('button').count() >= 1, 'MCP EmptyState should have CTA')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true, 'MCP empty state should not overflow 390px')

  assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join('; ')}`)
})
