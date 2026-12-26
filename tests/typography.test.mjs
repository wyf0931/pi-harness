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
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
    await page.addInitScript(() => {
      if (!localStorage.getItem('ohmyagent.appearance')) {
        localStorage.setItem('ohmyagent.appearance', JSON.stringify({ theme: 'meta', appearance: 'light' }))
      }
    })
    const codeSample = 'long-'.repeat(150)
    const reply = [
      '# Heading one', '', '## Heading two', '', '### Heading three', '', '#### Heading four', '',
      '- First item', '- Second item', '',
      'Task list:', '',
      '- [x] Done task', '- [ ] Open task', '',
      'See `app.py:235`，这里使用 `app.render_template` and [Omatelier](https://example.com).', '',
      '> Quoted insight', '',
      '---', '',
      '长路径 `' + '目录/' + 'a'.repeat(256) + '` 结束。', '',
      '```ts', codeSample, '```', '',
      'Closing paragraph.',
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
    const paragraph = markdown.locator('p').filter({ hasText: 'app.py:235' }).first()
    const closing = markdown.locator('p').last()
    const inlineCode = paragraph.locator('code')
    const longCode = markdown.locator('p').filter({ hasText: '长路径' }).locator('code')
    const codeCard = markdown.locator('.md-code-block')
    const code = codeCard.locator('pre')
    const link = paragraph.locator('a')
    const list = markdown.locator('ul').first()
    const taskList = markdown.locator('ul.contains-task-list')
    const quote = markdown.locator('blockquote')
    const rule = markdown.locator('hr')

    assert.deepEqual(await headingSizes(), [21, 19, 18, 14])
    assert.deepEqual(await typography(paragraph), ['14px', '24px'])
    assert.deepEqual(await typography(code), ['11px', '19px'])
    assert.deepEqual(await typography(code.locator('code')), ['11px', '19px'])
    assert.deepEqual(await typography(inlineCode.first()), ['12.25px', 'normal'])
    assert.equal(await paragraph.evaluate(element => element.getBoundingClientRect().height), 24)
    const inlineStyle = () => inlineCode.first().evaluate(element => {
      const { backgroundColor, paddingInlineStart, borderTopLeftRadius, borderTopWidth, verticalAlign } = getComputedStyle(element)
      return [backgroundColor, paddingInlineStart, borderTopLeftRadius, borderTopWidth, verticalAlign]
    })
    const lightStyle = await inlineStyle()
    assert.notEqual(lightStyle[0], 'rgba(0, 0, 0, 0)')
    assert.equal(lightStyle[1], '5px')
    assert.equal(lightStyle[2], '8px')
    assert.notEqual(lightStyle[3], '0px')
    assert.equal(lightStyle[4], 'baseline')
    assert.deepEqual(await typography(composer), ['14px', '24px'])

    // Block rhythm, headings, lists, links, blockquote, hr.
    assert.equal(await markdown.locator('> :first-child').evaluate(el => getComputedStyle(el).marginTop), '0px')
    assert.equal(await closing.evaluate(el => getComputedStyle(el).marginBottom), '0px')
    assert.deepEqual(await paragraph.evaluate(el => {
      const cs = getComputedStyle(el)
      return [cs.marginTop, cs.marginBottom]
    }), ['16px', '16px'])
    assert.deepEqual(await markdown.locator('h2').evaluate(el => {
      const cs = getComputedStyle(el)
      return [cs.fontWeight, cs.marginTop, cs.marginBottom]
    }), ['700', '32px', '16px'])
    assert.equal(await markdown.locator('h4').evaluate(el => getComputedStyle(el).marginBottom), '8px')
    assert.deepEqual(await list.evaluate(el => {
      const cs = getComputedStyle(el)
      return [cs.marginTop, cs.paddingLeft, getComputedStyle(el.querySelectorAll('li')[1]).marginTop]
    }), ['8px', '18px', '6px'])
    assert.deepEqual(await taskList.evaluate(el => {
      const cs = getComputedStyle(el)
      const cb = el.querySelector('input[type="checkbox"]')
      return [cs.listStyleType, getComputedStyle(cb).marginRight]
    }), ['none', '8px'])
    assert.deepEqual(await link.evaluate(el => {
      const cs = getComputedStyle(el)
      return [cs.fontWeight, cs.textDecorationLine]
    }), ['500', 'none'])
    await link.hover()
    assert.deepEqual(await link.evaluate(el => {
      const cs = getComputedStyle(el)
      return [cs.textDecorationLine, cs.textDecorationStyle, cs.textUnderlineOffset]
    }), ['underline', 'dotted', '3px'])
    await page.mouse.move(0, 0)
    assert.deepEqual(await quote.evaluate(el => {
      const cs = getComputedStyle(el)
      return [cs.borderLeftWidth, cs.paddingLeft, cs.marginTop]
    }), ['2px', '14px', '16px'])
    assert.deepEqual(await rule.evaluate(el => {
      const cs = getComputedStyle(el)
      return [cs.marginTop, cs.marginBottom, cs.borderTopWidth, cs.height]
    }), ['32px', '32px', '0px', '0.5px'])

    // Code block card metrics, copy & line-wrap controls.
    assert.equal(await codeCard.evaluate(el => getComputedStyle(el).borderTopLeftRadius), '16px')
    assert.equal(await codeCard.locator('.md-code-block__lang').textContent(), 'ts')
    assert.deepEqual(await code.evaluate(el => {
      const cs = getComputedStyle(el)
      return [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft, cs.whiteSpace]
    }), ['6px', '22px', '20px', '22px', 'pre'])
    await codeCard.getByRole('button', { name: 'Copy code' }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), codeSample)
    const wrapButton = codeCard.getByRole('button', { name: 'Wrap lines' })
    await wrapButton.click()
    assert.equal(await codeCard.getAttribute('data-wrap'), 'true')
    assert.equal(await code.evaluate(el => getComputedStyle(el).whiteSpace), 'pre-wrap')
    await codeCard.getByRole('button', { name: 'Disable line wrap' }).click()
    assert.equal(await codeCard.getAttribute('data-wrap'), 'false')
    assert.equal(await code.evaluate(el => getComputedStyle(el).whiteSpace), 'pre')

    // Multi-theme semantic color tokens (Light/Dark × Meta/Pinterest/Apple).
    for (const palette of ['meta', 'pinterest', 'apple']) {
      for (const appearance of ['light', 'dark']) {
        await page.evaluate(({ palette, appearance }) => {
          document.documentElement.dataset.palette = palette
          document.documentElement.dataset.appearance = appearance
        }, { palette, appearance })
        const colors = await markdown.evaluate(root => {
          const ic = getComputedStyle(root.querySelector('p code')).backgroundColor
          const cb = getComputedStyle(root.querySelector('.md-code-block')).backgroundColor
          const qr = getComputedStyle(root.querySelector('blockquote')).borderLeftColor
          const lk = getComputedStyle(root.querySelector('a')).color
          return { ic, cb, qr, lk }
        })
        for (const [key, value] of Object.entries(colors)) {
          assert.notEqual(value, 'rgba(0, 0, 0, 0)', `${palette} ${appearance} ${key} should not be transparent`)
        }
      }
    }
    await page.evaluate(() => {
      document.documentElement.dataset.palette = 'meta'
      document.documentElement.dataset.appearance = 'light'
    })

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    assert.equal(await settings.getByRole('combobox', { name: 'Enter while Omatelier is running' }).count(), 0)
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
    assert.deepEqual(await typography(code), ['16px', '24px'])
    assert.deepEqual(await typography(inlineCode.first()), ['19.25px', 'normal'])
    assert.equal(await paragraph.evaluate(element => element.getBoundingClientRect().height), 32)
    await page.locator('button.turn-process-toggle').click()
    await page.locator('.tool-card summary').click()
    assert.equal((await typography(page.locator('.tool-detail pre').first()))[0], '16px')

    await page.reload()
    await code.waitFor()
    assert.deepEqual(await headingSizes(), [29, 27, 26, 22])
    assert.deepEqual(await typography(code), ['16px', '24px'])
    await page.evaluate(() => {
      const preferences = JSON.parse(localStorage.getItem('ohmyagent.appearance') ?? '{}')
      localStorage.setItem('ohmyagent.appearance', JSON.stringify({ ...preferences, appearance: 'dark' }))
    })
    await page.reload()
    await inlineCode.first().waitFor()
    const darkStyle = await inlineStyle()
    assert.notEqual(darkStyle[0], 'rgba(0, 0, 0, 0)')
    assert.notEqual(darkStyle[0], lightStyle[0])
    assert.deepEqual(await typography(inlineCode.first()), ['19.25px', 'normal'])
    await page.setViewportSize({ width: 390, height: 720 })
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
