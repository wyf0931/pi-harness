import { strict as assert } from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function parseRgb(color) {
  const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color)
  assert.ok(match, `expected rgb color, got ${color}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function luminance([r, g, b]) {
  const channel = v => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrastRatio(foreground, background) {
  const l1 = luminance(parseRgb(foreground))
  const l2 = luminance(parseRgb(background))
  const [bright, dark] = l1 >= l2 ? [l1, l2] : [l2, l1]
  return (bright + 0.05) / (dark + 0.05)
}

test('Chrome switches pluggable color themes with consistent DeepSeek typography, contrast, and persistence', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)

    const baselineWelcome = await page.locator('.welcome').evaluate(el => {
      const style = getComputedStyle(el)
      return { fontFamily: style.fontFamily, fontSize: style.fontSize }
    })

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'General', exact: true }).click()

    const themeSelect = settings.getByRole('combobox', { name: 'Theme', exact: true })
    assert.deepEqual(
      await themeSelect.locator('option').allTextContents(),
      ['DeepSeek Harness', 'Warm canvas', 'Meta', 'Pinterest'],
    )

    const seenLightRails = new Set()
    const seenDarkBackgrounds = new Set()

    for (const id of ['deepseek', 'warm', 'meta', 'pinterest']) {
      await themeSelect.selectOption(id)
      assert.equal(await page.locator('html').getAttribute('data-palette'), id)

      // Typography & shell dimensions must stay identical to DeepSeek Harness baseline
      const welcomeStyle = await page.locator('.welcome').evaluate(el => {
        const style = getComputedStyle(el)
        return { fontFamily: style.fontFamily, fontSize: style.fontSize }
      })
      assert.deepEqual(welcomeStyle, baselineWelcome, `typography changed for theme ${id}`)

      const headingStyle = await settings.getByRole('heading', { name: 'Appearance', exact: true }).evaluate(el => {
        const style = getComputedStyle(el)
        return { fontFamily: style.fontFamily, fontSize: style.fontSize }
      })
      assert.equal(headingStyle.fontFamily, baselineWelcome.fontFamily, `heading font changed for theme ${id}`)

      for (const mode of ['Light', 'Dark']) {
        await settings.getByRole('button', { name: mode, exact: true }).click()
        const colors = await page.evaluate(() => {
          const pane = getComputedStyle(document.querySelector('.main-pane'))
          const sidebar = getComputedStyle(document.querySelector('.sidebar'))
          const body = getComputedStyle(document.body)
          const muted = getComputedStyle(document.querySelector('.appearance-font-value'))
          return { bg: pane.backgroundColor, rail: sidebar.backgroundColor, fg: body.color, muted: muted.color }
        })
        assert.ok(contrastRatio(colors.fg, colors.bg) >= 4.5, `${id} ${mode} ink contrast too low`)
        assert.ok(contrastRatio(colors.muted, colors.bg) >= 3.5, `${id} ${mode} muted contrast too low`)
        if (mode === 'Light') seenLightRails.add(colors.rail)
        else seenDarkBackgrounds.add(colors.bg)
      }
    }

    assert.equal(seenLightRails.size, 4)
    assert.equal(seenDarkBackgrounds.size, 4)

    // Verify narrow screen (390px) and persistence after reload
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    await page.reload()
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'pinterest')
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark')

    await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    await settings.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('meta')
    await settings.getByRole('button', { name: 'Light', exact: true }).click()
    await page.reload()
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'meta')
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'light')
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
