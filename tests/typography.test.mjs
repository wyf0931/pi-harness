import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

test('Chrome applies independent content and code sizes with a responsive heading scale', { timeout: 35_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const session = await json(host, '/sessions', { body: {}, status: 201 })
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.addInitScript(() => {
      if (!localStorage.getItem('ohmyagent.appearance')) {
        localStorage.setItem('ohmyagent.appearance', JSON.stringify({ theme: 'meta', appearance: 'light' }))
      }
    })
    const reply = [
      '# Heading one', '', '## Heading two', '', '### Heading three', '', '#### Heading four', '',
      'See `app.py:235`，这里使用 `app.render_template`。', '', '长路径 `' + '目录/' + 'a'.repeat(256) + '` 结束。', '', '```text', 'long-'.repeat(150), '```',
    ].join('\n')
    const snapshot = {
      busy: false, queue: [], partial: '',
      messages: [
        { kind: 'user', id: 'user', text: 'Example question' },
        { kind: 'assistant', id: 'assistant', text: reply, createdAt: Date.now() },
        { kind: 'tool', id: 'tool', name: 'write', status: 'done', input: '{}', text: 'Tool output' },
      ],
    }
    const serveTranscript = target => target.route('**/api/sessions/' + session.id + '/events', route => route.fulfill({
      contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(snapshot) + '\n\n',
    }))
    await serveTranscript(page)
    await page.goto(host.url + '?session=' + session.id)
    const markdown = page.locator('.assistant-message .markdown')
    await markdown.getByRole('heading', { name: 'Heading one' }).waitFor()
    const headingSizes = () => markdown.getByRole('heading').evaluateAll(elements =>
      elements.map(element => Number.parseFloat(getComputedStyle(element).fontSize)))
    const typography = locator => locator.evaluate(element => {
      const { fontSize, lineHeight } = getComputedStyle(element)
      return [fontSize, lineHeight]
    })
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    const bubble = page.getByText('Example question', { exact: true })
    const paragraph = markdown.locator('p').first()
    const inlineCode = paragraph.locator('code')
    const longCode = markdown.locator('p').last().locator('code')
    const code = markdown.locator('pre')
    assert.deepEqual(await headingSizes(), [21, 19, 18, 14])
    assert.deepEqual(await typography(paragraph), ['14px', '24px'])
    assert.deepEqual(await typography(code), ['11px', '18px'])
    assert.deepEqual(await typography(code.locator('code')), ['11px', '18px'])
    assert.deepEqual(await typography(inlineCode.first()), ['14px', '14px'])
    assert.equal(await paragraph.evaluate(element => element.getBoundingClientRect().height), 24)
    const inlineStyle = () => inlineCode.first().evaluate(element => {
      const { backgroundColor, paddingInlineStart, verticalAlign } = getComputedStyle(element)
      return [backgroundColor, paddingInlineStart, verticalAlign]
    })
    const lightStyle = await inlineStyle()
    assert.notEqual(lightStyle[0], 'rgba(0, 0, 0, 0)')
    assert.ok(Number.parseFloat(lightStyle[1]) > 0)
    assert.equal(lightStyle[2], 'baseline')
    assert.deepEqual(await typography(composer), ['14px', '24px'])

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    assert.equal(await settings.getByRole('combobox', { name: 'Enter while Pi is running' }).count(), 0)
    const content = settings.getByRole('slider', { name: 'Content font size' })
    const codeSize = settings.getByRole('slider', { name: 'Code font size' })
    for (const [slider, min, max, initial] of [[content, '10', '22', '14'], [codeSize, '10', '16', '11']]) {
      assert.equal(await slider.getAttribute('min'), min)
      assert.equal(await slider.getAttribute('max'), max)
      assert.equal(await slider.getAttribute('step'), '1')
      assert.equal(await slider.inputValue(), initial)
      assert.equal(await slider.getAttribute('aria-valuetext'), initial + ' pixels')
      assert.deepEqual(await slider.evaluate(element => {
        const style = getComputedStyle(element)
        return [style.borderTopLeftRadius, style.getPropertyValue('--range-p').trim(),
          style.getPropertyValue('--range-fill').trim(),
          style.getPropertyValue('--range-thumb').trim() === style.getPropertyValue('--accent').trim()]
      }), ['999px', '0px', '0', true])
    }
    await content.press('ArrowRight')
    assert.equal(await content.inputValue(), '15')
    assert.equal(await codeSize.inputValue(), '11')
    assert.equal((await typography(paragraph))[0], '15px')
    await content.press('End')
    await codeSize.press('End')
    assert.equal(await codeSize.getAttribute('aria-valuetext'), '16 pixels')
    await settings.getByText('22 px', { exact: true }).waitFor()
    await settings.getByText('16 px', { exact: true }).waitFor()
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    await composer.waitFor()
    assert.deepEqual(await headingSizes(), [29, 27, 26, 22])
    assert.deepEqual(await typography(paragraph), ['22px', '32px'])
    assert.deepEqual(await typography(bubble), ['22px', '32px'])
    assert.deepEqual(await typography(composer), ['22px', '32px'])
    assert.deepEqual(await typography(code), ['16px', '23px'])
    assert.deepEqual(await typography(inlineCode.first()), ['22px', '22px'])
    assert.equal(await paragraph.evaluate(element => element.getBoundingClientRect().height), 32)
    await page.locator('button.turn-process-toggle').click()
    await page.locator('.tool-card summary').click()
    assert.equal((await typography(page.locator('.tool-detail pre').first()))[0], '16px')

    await page.reload()
    await code.waitFor()
    assert.deepEqual(await headingSizes(), [29, 27, 26, 22])
    assert.deepEqual(await typography(code), ['16px', '23px'])
    await page.evaluate(() => {
      const preferences = JSON.parse(localStorage.getItem('ohmyagent.appearance') ?? '{}')
      localStorage.setItem('ohmyagent.appearance', JSON.stringify({ ...preferences, appearance: 'dark' }))
    })
    await page.reload()
    await inlineCode.first().waitFor()
    const darkStyle = await inlineStyle()
    assert.notEqual(darkStyle[0], 'rgba(0, 0, 0, 0)')
    assert.notEqual(darkStyle[0], lightStyle[0])
    assert.deepEqual(await typography(inlineCode.first()), ['22px', '22px'])
    await page.setViewportSize({ width: 375, height: 720 })
    const wrapping = await longCode.evaluate(element => ({
      lines: element.getClientRects().length,
      scrollWidth: element.parentElement.scrollWidth,
      clientWidth: element.parentElement.clientWidth,
    }))
    assert.ok(wrapping.lines > 1, JSON.stringify(wrapping))
    assert.equal(wrapping.scrollWidth, wrapping.clientWidth)
    assert.equal((await typography(composer))[0], '22px')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth))
    assert.ok(await code.evaluate(element => element.scrollWidth > element.clientWidth))
    await page.evaluate(() => {
      localStorage.setItem('ohmyagent.appearance', JSON.stringify({ contentFontSize: 10, codeFontSize: 1000 }))
    })
    await page.reload()
    await code.waitFor()
    assert.deepEqual(await headingSizes(), [17, 15, 14, 10])
    assert.equal((await typography(code))[0], '11px')
    const mobile = await browser.newPage({ viewport: { width: 375, height: 720 }, hasTouch: true, isMobile: true,
      storageState: await page.context().storageState() })
    await serveTranscript(mobile)
    await mobile.goto(page.url())
    assert.equal((await typography(mobile.getByRole('textbox', { name: 'Message', exact: true })))[0], '16px')
  } finally { await browser?.close(); await working.close() }
})
