import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('web controls use the shared Select component and Overlay dialog', async () => {
  const files = (await readdir('apps/web/src')).filter(file => file.endsWith('.tsx'))
  const rawSelects = []
  const dialogHosts = []
  for (const file of files) {
    const source = await readFile('apps/web/src/' + file, 'utf8')
    if (file !== 'SelectMenu.tsx' && /<select[\s>]/.test(source)) rawSelects.push(file)
    if (source.includes('<dialog')) dialogHosts.push(file)
  }
  assert.deepEqual(rawSelects, [], 'use the shared Select component instead of native <select> elements')
  assert.deepEqual(dialogHosts.sort(), ['ChatFiles.tsx', 'control-ui.tsx'],
    'control dialogs should be rendered through the shared Overlay component')
})

test('Chrome dialogs focus the dialog surface and share non-native select styling', { timeout: 45_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    await page.goto(host.url + '/?page=teams')
    await page.getByRole('button', { name: 'New team', exact: true }).first().click()
    const teamDialog = page.getByRole('dialog', { name: 'New team' })
    await teamDialog.waitFor()
    assert.equal(await page.locator('select').count(), 0)
    assert.equal(await teamDialog.evaluate(dialog => document.activeElement === dialog), true)
    const close = teamDialog.getByRole('button', { name: 'Close dialog' })
    const closePaint = await close.evaluate(element => {
      const style = getComputedStyle(element)
      return { borderWidth: style.borderTopWidth, outlineStyle: style.outlineStyle }
    })
    assert.deepEqual(closePaint, { borderWidth: '0px', outlineStyle: 'none' })
    const mode = teamDialog.getByRole('combobox', { name: 'Collaboration mode' })
    const teamName = teamDialog.getByLabel('Team name')
    const modeHeight = await mode.evaluate(element => getComputedStyle(element).height)
    assert.equal(modeHeight, await teamName.evaluate(element => getComputedStyle(element).height))
    await mode.click()
    await page.getByRole('option', { name: 'Parallel collaboration', exact: true }).click()
    assert.equal(await mode.getAttribute('data-value'), 'parallel')
    assert.match(await mode.textContent(), /Parallel collaboration/)
    await close.click()
    await teamDialog.waitFor({ state: 'hidden' })

    await page.goto(host.url + '/?page=evaluations')
    await page.getByRole('button', { name: 'Eval settings', exact: true }).click()
    const evalDialog = page.getByRole('dialog', { name: 'Evaluation settings' })
    await evalDialog.waitFor()
    assert.equal(await evalDialog.evaluate(dialog => document.activeElement === dialog), true)
    const judge = evalDialog.getByRole('combobox', { name: 'Default LLM-as-a-Judge model (any enabled Chat provider)' })
    assert.equal(await judge.getAttribute('data-value'), '')
    await judge.click()
    assert.equal(await page.getByRole('listbox').getAttribute('aria-label'), 'Default LLM-as-a-Judge model (any enabled Chat provider)')
    await page.keyboard.press('Escape')
    assert.equal(await evalDialog.isVisible(), true)
    await evalDialog.getByRole('button', { name: 'Close dialog' }).click()
    await evalDialog.waitFor({ state: 'hidden' })

    await page.getByRole('button', { name: 'HuggingFace Hub', exact: true }).click()
    const hfDialog = page.getByRole('dialog', { name: 'Import from HuggingFace Datasets Hub' })
    await hfDialog.waitFor()
    assert.equal(await page.locator('select').count(), 0)
    assert.equal(await hfDialog.evaluate(dialog => document.activeElement === dialog), true)
    const hfClose = await hfDialog.getByRole('button', { name: 'Close dialog' }).evaluate(element => {
      const style = getComputedStyle(element)
      return { borderWidth: style.borderTopWidth, outlineStyle: style.outlineStyle }
    })
    assert.deepEqual(hfClose, { borderWidth: '0px', outlineStyle: 'none' })
  } finally {
    await browser?.close()
    await working.close()
  }
})
