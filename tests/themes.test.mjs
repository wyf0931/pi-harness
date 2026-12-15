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
      ['Meta', 'Pinterest', 'Apple'],
    )

    // #75: Font size sliders render side-by-side (1 row, 2 columns) at desktop width
    const desktopSliders = await settings.locator('.appearance-font-sliders > label').evaluateAll(labels =>
      labels.map(el => el.getBoundingClientRect()))
    assert.equal(desktopSliders.length, 2)
    assert.ok(Math.abs(desktopSliders[0].top - desktopSliders[1].top) <= 2, 'font sliders should align on one row')
    assert.ok(desktopSliders[1].left > desktopSliders[0].right, 'code slider should sit to the right of content slider')

    const seenLightRails = new Set()
    const seenDarkBackgrounds = new Set()

    for (const id of ['meta', 'pinterest', 'apple']) {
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
        // #78: Select focus border/outline uses theme --accent rather than black base-content
        await themeSelect.focus()
        const selectFocus = await themeSelect.evaluate(async el => {
          await Promise.allSettled(el.getAnimations().map(animation => animation.finished))
          const style = getComputedStyle(el)
          const probe = document.createElement('span')
          probe.style.color = 'var(--accent)'
          document.body.append(probe)
          const accent = getComputedStyle(probe).color
          probe.remove()
          return { borderTopColor: style.borderTopColor, outlineStyle: style.outlineStyle, outlineColor: style.outlineColor, accent }
        })
        assert.equal(selectFocus.borderTopColor, selectFocus.accent, `${id} ${mode} select focus border should match --accent`)
        if (selectFocus.outlineStyle !== 'none') {
          assert.equal(selectFocus.outlineColor, selectFocus.accent, `${id} ${mode} select outline should match --accent`)
        }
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

    assert.equal(seenLightRails.size, 3)
    assert.equal(seenDarkBackgrounds.size, 3)

    // Verify narrow screen (390px), stacked font sliders, and persistence after reload
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)
    const narrowSliders = await settings.locator('.appearance-font-sliders > label').evaluateAll(labels =>
      labels.map(el => el.getBoundingClientRect()))
    assert.ok(narrowSliders[1].top > narrowSliders[0].bottom - 2, 'font sliders should stack on 390px narrow screen')
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    await page.reload()
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'apple')
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark')

    await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    await settings.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('meta')
    await settings.getByRole('button', { name: 'Light', exact: true }).click()
    await page.reload()
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'meta')
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'light')

    // Verify sidebar footer color mode quick-switch (narrow drawer + desktop, sync, tooltips, persistence)
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
    const footer = page.locator('.sidebar-footer')
    const footerSwitch = footer.getByRole('group', { name: 'Color mode' })
    const footerSettings = footer.getByRole('button', { name: 'Settings', exact: true })
    const [settingsBox, switchBox] = await Promise.all([footerSettings.boundingBox(), footerSwitch.boundingBox()])
    assert.ok(settingsBox && switchBox, 'sidebar footer Settings and Color mode switch should be visible')
    assert.ok(settingsBox.width >= 90, `Settings button should not be squeezed (got ${settingsBox.width}px)`)
    assert.ok(settingsBox.x + settingsBox.width <= switchBox.x + 1, 'Settings and Color mode switch should not overlap')

    await page.emulateMedia({ colorScheme: 'dark' })
    const [lightBtn, darkBtn, systemBtn] = [
      footerSwitch.locator('button').nth(0),
      footerSwitch.locator('button').nth(1),
      footerSwitch.locator('button').nth(2),
    ]
    assert.equal(await lightBtn.getAttribute('aria-pressed'), 'true')
    await page.waitForFunction(() =>
      document.querySelector('.sidebar-color-mode button:nth-child(3)')?.getAttribute('title')?.includes('System (Dark)'))

    await darkBtn.click()
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark')
    assert.equal(await darkBtn.getAttribute('aria-pressed'), 'true')

    await systemBtn.click()
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'system')
    assert.equal(await systemBtn.getAttribute('aria-pressed'), 'true')
    assert.equal(await systemBtn.getAttribute('title'), 'Color mode: System (Dark)')

    await page.emulateMedia({ colorScheme: 'light' })
    await page.waitForFunction(() =>
      document.querySelector('.sidebar-color-mode button:nth-child(3)')?.getAttribute('title') === 'Color mode: System (Light)')

    await page.reload()
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'system')
    await page.setViewportSize({ width: 1280, height: 800 })
    assert.equal(await footerSwitch.locator('button').nth(2).getAttribute('aria-pressed'), 'true')

    // Bidirectional sync with Settings -> Appearance
    await footerSettings.click()
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    assert.equal(await settings.getByRole('button', { name: 'System', exact: true }).getAttribute('aria-pressed'), 'true')
    await settings.getByRole('button', { name: 'Dark', exact: true }).click()
    assert.equal(await footerSwitch.locator('button').nth(1).getAttribute('aria-pressed'), 'true')
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
