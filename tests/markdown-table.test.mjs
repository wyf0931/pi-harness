import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined)

const MARKDOWN_TABLES = [
  'Intro paragraph.',
  '',
  '| Key | Value |',
  '| --- | --- |',
  '| answer | 42 |',
  '',
  '| Module | Status | Notes |',
  '| :--- | :---: | ---: |',
  '| Sidebar | Done | `var(--accent)` |',
  '|  |  | 123456 |',
  '',
  '| A | B | C | D |',
  '| --- | --- | --- | --- |',
  '| alpha | beta | gamma | delta |',
  '| one | two | three | four |',
  '',
  '| H1 | H2 | H3 | H4 | H5 | H6 | H7 | H8 |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  '| a | b | c | d | e | f | g | `--dsw-alias-border-l2` |',
  '| 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |',
  '',
  '> | Q1 | Q2 | Q3 | Q4 |',
  '> | --- | --- | --- | --- |',
  '> | quoted | wide | table | fill |',
].join('\n')

test('Chrome renders the editorial rule-only Markdown table across chat, library preview, chat files and team artifacts', { timeout: 90_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: {} })
    const snapshot = {
      busy: false, queue: [], partial: '',
      messages: [
        { kind: 'user', id: 'user', text: 'Render tables' },
        { kind: 'assistant', id: 'assistant', text: MARKDOWN_TABLES, createdAt: Date.now() },
        { kind: 'team-artifact', id: 'artifact', label: 'Review note', role: 'Reviewer', text: MARKDOWN_TABLES, failed: false },
      ],
    }
    const artifact = {
      id: 9001, sessionId: session.id, sessionTitle: 'Render tables', title: 'Table report', source: 'text',
      workspace: workspace.id, workspaceLabel: workspace.label, createdAt: Date.now(), size: MARKDOWN_TABLES.length,
      kind: 'markdown', mime: 'text/markdown',
    }
    const chatFile = { id: 'output-9001', group: 'output', title: 'Table report', kind: 'markdown', size: MARKDOWN_TABLES.length, available: true }

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
    await page.route('**/api/sessions/' + session.id + '/events', route => route.fulfill({
      contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(snapshot) + '\n\n',
    }))
    await page.route(url => new URL(url).pathname === '/api/artifacts', route => route.fulfill({
      contentType: 'application/json', body: JSON.stringify([artifact]),
    }))
    await page.route(url => new URL(url).pathname === '/api/artifacts/' + artifact.id, route => route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ ...artifact, text: MARKDOWN_TABLES }),
    }))
    await page.route(url => new URL(url).pathname === '/api/sessions/' + session.id + '/files', route => route.fulfill({
      contentType: 'application/json', body: JSON.stringify([chatFile]),
    }))
    await page.route(url => new URL(url).pathname === '/api/sessions/' + session.id + '/files/' + chatFile.id, route => route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ ...chatFile, text: MARKDOWN_TABLES }),
    }))

    await page.goto(host.url + '?session=' + session.id)
    const assistant = page.locator('.assistant-message .markdown')
    await assistant.locator('.md-table').first().waitFor()
    assert.equal(await assistant.locator('.md-table').count(), 5)
    assert.equal(await assistant.locator('.md-table--fill').count(), 3)
    assert.equal(await assistant.locator('.md-table--wide').count(), 2)

    // 2 / 3 / 4 / 8-column dispatch and blockquote fallback to fill.
    const wrappers = assistant.locator('.md-table')
    assert.deepEqual(await wrappers.evaluateAll(list => list.map(el => el.className)),
      ['md-table md-table--fill', 'md-table md-table--fill', 'md-table md-table--wide', 'md-table md-table--wide', 'md-table md-table--fill'])
    assert.equal(await assistant.locator('blockquote .md-table--fill').count(), 1)
    const wideScroller = wrappers.nth(3).locator('.md-table__scroll')
    assert.equal(await wideScroller.getAttribute('tabindex'), '0')
    assert.equal(await wideScroller.getAttribute('role'), 'region')
    assert.equal(await wideScroller.getAttribute('aria-label'), 'Table: H1, H2, H3, H4, H5, H6, H7, H8')
    assert.equal(await wrappers.nth(0).locator('.md-table__scroll').getAttribute('tabindex'), null)
    assert.equal(await wrappers.nth(0).locator('.md-table__scroll').getAttribute('role'), null)
    assert.equal(await wrappers.nth(0).locator('.md-table__scroll').getAttribute('aria-label'), null)
    assert.deepEqual(await wrappers.nth(3).locator('th').evaluateAll(list => list.map(el => el.getAttribute('scope'))), ['col', 'col', 'col', 'col', 'col', 'col', 'col', 'col'])

    // Header/body metric, padding, alignment, code scaling and empty-cell placeholder.
    const style = await wrappers.nth(1).locator('table').evaluate(table => {
      const wrapper = table.closest('.md-table')
      const scroller = table.parentElement
      const cs = (el, pseudo) => getComputedStyle(el, pseudo)
      const th = table.querySelector('thead th')
      const thCenter = table.querySelector('thead th:nth-child(2)')
      const thRight = table.querySelector('thead th:nth-child(3)')
      const td = table.querySelector('tbody tr:first-child td')
      const tdLast = table.querySelector('tbody tr:first-child td:last-child')
      const code = table.querySelector('code')
      const empty = [...table.querySelectorAll('tbody td')].find(cell => cell.childNodes.length === 0)
      return {
        wrapperClass: wrapper.className,
        overflowX: cs(scroller).overflowX,
        scrollbarWidth: cs(scroller).scrollbarWidth,
        scrollbarColor: cs(scroller).scrollbarColor,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        tableWidth: cs(table).width,
        th: {
          fontSize: cs(th).fontSize, lineHeight: cs(th).lineHeight, fontWeight: cs(th).fontWeight,
          color: cs(th).color, whiteSpace: cs(th).whiteSpace, fontVariantNumeric: cs(th).fontVariantNumeric,
          paddingTop: cs(th).paddingTop, paddingBottom: cs(th).paddingBottom, paddingLeft: cs(th).paddingLeft, paddingRight: cs(th).paddingRight,
          borderTopWidth: cs(th).borderTopWidth, borderLeftWidth: cs(th).borderLeftWidth, borderRightWidth: cs(th).borderRightWidth,
          borderBottomColor: cs(th).borderBottomColor, background: cs(th).backgroundColor,
        },
        td: {
          fontSize: cs(td).fontSize, lineHeight: cs(td).lineHeight, fontWeight: cs(td).fontWeight,
          color: cs(td).color, fontVariantNumeric: cs(td).fontVariantNumeric,
          paddingTop: cs(td).paddingTop, paddingBottom: cs(td).paddingBottom, paddingLeft: cs(td).paddingLeft, paddingRight: cs(td).paddingRight,
          borderTopWidth: cs(td).borderTopWidth, borderLeftWidth: cs(td).borderLeftWidth, borderRightWidth: cs(td).borderRightWidth,
          borderBottomColor: cs(td).borderBottomColor, background: cs(td).backgroundColor,
        },
        lastCellPaddingRight: cs(tdLast).paddingRight,
        firstCellPaddingLeft: cs(td).paddingLeft,
        middleHeaderPaddingLeft: cs(thCenter).paddingLeft,
        middleHeaderPaddingRight: cs(thCenter).paddingRight,
        align: [cs(thCenter).textAlign, cs(thRight).textAlign],
        code: { fontSize: cs(code).fontSize, whiteSpace: cs(code).whiteSpace },
        empty: { content: cs(empty, '::after').content, color: cs(empty, '::after').color, height: empty.getBoundingClientRect().height },
      }
    })
    assert.equal(style.wrapperClass, 'md-table md-table--fill')
    assert.equal(style.overflowX, 'auto')
    assert.equal(style.scrollbarWidth, 'thin')
    assert.match(style.scrollbarColor, /0\.32/)
    assert.equal(style.scrollWidth, style.clientWidth)
    assert.equal(style.th.fontSize, '13px')
    assert.equal(style.th.lineHeight, '22px')
    assert.equal(style.td.fontSize, '13px')
    assert.equal(style.td.lineHeight, '22px')
    assert.equal(style.th.fontWeight, '500')
    assert.equal(style.td.fontWeight, '400')
    assert.equal(style.th.whiteSpace, 'nowrap')
    assert.equal(style.th.fontVariantNumeric, 'tabular-nums')
    assert.equal(style.td.fontVariantNumeric, 'tabular-nums')
    assert.equal(style.th.paddingTop, '10px')
    assert.equal(style.th.paddingBottom, '10px')
    assert.equal(style.middleHeaderPaddingLeft, '16px')
    assert.equal(style.middleHeaderPaddingRight, '16px')
    assert.equal(style.firstCellPaddingLeft, '0px')
    assert.equal(style.lastCellPaddingRight, '0px')
    assert.equal(style.th.borderTopWidth, '0px')
    assert.equal(style.th.borderLeftWidth, '0px')
    assert.equal(style.th.borderRightWidth, '0px')
    assert.equal(style.td.borderTopWidth, '0px')
    assert.equal(style.td.borderLeftWidth, '0px')
    assert.equal(style.td.borderRightWidth, '0px')
    assert.equal(style.th.background, 'rgba(0, 0, 0, 0)')
    assert.equal(style.td.background, 'rgba(0, 0, 0, 0)')
    assert.deepEqual(style.align, ['center', 'right'])
    assert.equal(style.code.fontSize, '11.375px')
    assert.equal(style.code.whiteSpace, 'nowrap')
    assert.match(style.empty.content, /—/)
    assert.equal(style.empty.color, 'rgb(93, 108, 123)')
    assert.ok(style.empty.height > 20)
    assert.notEqual(style.th.borderBottomColor, style.td.borderBottomColor)

    // 0.5px hairline declarations stay in the stylesheet even though Chrome rounds computed border widths.
    const rules = await page.evaluate(() => {
      const found = []
      for (const sheet of document.styleSheets) {
        const walk = list => {
          for (const rule of list) {
            if (rule.cssRules) walk(rule.cssRules)
            if (rule.selectorText?.includes('.md-table th') || rule.selectorText?.includes('.md-table td')) found.push(rule.cssText)
          }
        }
        walk(sheet.cssRules)
      }
      return found.join('\n')
    })
    assert.match(rules, /border-bottom:?\s*(?:0?\.5px)/)

    // Wide table overflow fade, discoverable 5px scrollbar, and right-edge dismissal.
    const fade = wrappers.nth(3).locator('.md-table__fade')
    await page.waitForFunction(() => document.querySelectorAll('.assistant-message .md-table')[3]?.dataset.overflow === 'right')
    await page.waitForFunction(() => getComputedStyle(document.querySelectorAll('.assistant-message .md-table')[3].querySelector('.md-table__fade')).opacity === '1')
    assert.equal(await fade.evaluate(el => getComputedStyle(el).width), '44px')
    const scrollWidth = await wideScroller.evaluate(el => el.scrollWidth)
    const clientWidth = await wideScroller.evaluate(el => el.clientWidth)
    assert.ok(scrollWidth > clientWidth)
    await wideScroller.evaluate(el => el.scrollLeft = el.scrollWidth)
    await page.waitForFunction(() => {
      const wrapper = document.querySelectorAll('.assistant-message .md-table')[3]
      return wrapper?.dataset.overflow !== 'right' && wrapper?.dataset.overflow !== 'both'
    })
    await page.waitForFunction(() => getComputedStyle(document.querySelectorAll('.assistant-message .md-table')[3].querySelector('.md-table__fade')).opacity === '0')
    await wideScroller.evaluate(el => el.scrollLeft = 0)
    await page.waitForFunction(() => document.querySelectorAll('.assistant-message .md-table')[3]?.dataset.overflow === 'right')

    // 4-column wide table fits 736px chat column without a false scrollbar.
    assert.equal(await wrappers.nth(2).locator('.md-table__scroll').evaluate(el => el.scrollWidth), await wrappers.nth(2).locator('.md-table__scroll').evaluate(el => el.clientWidth))

    // Theme/palette tokens: head rule is darker than body rule; dark lines are lighter than light lines; no zebra/frame.
    const themeColors = {}
    for (const palette of ['meta', 'pinterest', 'apple']) {
      for (const appearance of ['light', 'dark']) {
        await page.evaluate(({ palette, appearance }) => {
          document.documentElement.dataset.palette = palette
          document.documentElement.dataset.appearance = appearance
        }, { palette, appearance })
        const colors = await page.evaluate(() => {
          const table = document.querySelectorAll('.assistant-message .md-table')[1]
          const th = table.querySelector('th')
          const td = table.querySelector('td')
          const cell = table.querySelector('tbody tr:nth-child(2) td')
          const canvas = document.createElement('canvas')
          canvas.width = 1
          canvas.height = 1
          const context = canvas.getContext('2d')
          const rgba = color => {
            context.clearRect(0, 0, 1, 1)
            context.fillStyle = color
            context.fillRect(0, 0, 1, 1)
            return [...context.getImageData(0, 0, 1, 1).data]
          }
          return {
            head: rgba(getComputedStyle(th).borderBottomColor),
            body: rgba(getComputedStyle(td).borderBottomColor),
            thBackground: getComputedStyle(th).backgroundColor,
            oddBackground: getComputedStyle(td).backgroundColor,
            evenBackground: getComputedStyle(cell).backgroundColor,
            ink: getComputedStyle(td).color,
            paragraphInk: getComputedStyle(document.querySelector('.assistant-message .markdown p')).color,
          }
        })
        assert.ok(colors.head[3] > colors.body[3] && colors.body[3] > 0, `${palette} ${appearance} line hierarchy ${JSON.stringify(colors)}`)
        assert.equal(colors.thBackground, 'rgba(0, 0, 0, 0)')
        assert.equal(colors.oddBackground, colors.evenBackground)
        assert.equal(colors.ink, colors.paragraphInk)
        themeColors[palette + '-' + appearance] = colors
      }
    }
    for (const palette of ['meta', 'pinterest', 'apple']) {
      assert.ok(themeColors[palette + '-dark'].body[3] < themeColors[palette + '-light'].body[3])
      assert.ok(themeColors[palette + '-dark'].head[3] < themeColors[palette + '-light'].head[3])
    }
    await page.evaluate(() => {
      document.documentElement.dataset.palette = 'meta'
      document.documentElement.dataset.appearance = 'light'
    })

    // Font size setting derives the secondary table scale: min(size - 1, max(13, size - 2)).
    await page.evaluate(() => document.documentElement.style.setProperty('--content-font-size', '16px'))
    assert.deepEqual(await wrappers.nth(0).locator('th').first().evaluate(el => [getComputedStyle(el).fontSize, getComputedStyle(el).lineHeight]), ['14px', '23px'])
    await page.evaluate(() => document.documentElement.style.setProperty('--content-font-size', '14px'))
    assert.deepEqual(await wrappers.nth(0).locator('th').first().evaluate(el => [getComputedStyle(el).fontSize, getComputedStyle(el).lineHeight]), ['13px', '22px'])

    // Hover only changes background + 6px row-end radius, not geometry.
    assert.equal(await page.evaluate(() => matchMedia('(hover: hover)').matches), true)
    const hoverRow = wrappers.nth(0).locator('tbody tr').first()
    const beforeHover = await hoverRow.evaluate(row => {
      const box = row.getBoundingClientRect()
      const first = row.querySelector('td:first-child')
      const last = row.querySelector('td:last-child')
      return {
        background: getComputedStyle(row).backgroundColor,
        width: box.width, height: box.height,
        firstRadius: getComputedStyle(first).borderTopLeftRadius,
        lastRadius: getComputedStyle(last).borderTopRightRadius,
        padding: getComputedStyle(first).padding,
      }
    })
    await hoverRow.hover()
    await page.waitForFunction(() => {
      const row = document.querySelector('.assistant-message .md-table tbody tr')
      return getComputedStyle(row).backgroundColor !== 'rgba(0, 0, 0, 0)'
    })
    const afterHover = await hoverRow.evaluate(row => {
      const box = row.getBoundingClientRect()
      const first = row.querySelector('td:first-child')
      const last = row.querySelector('td:last-child')
      return {
        background: getComputedStyle(row).backgroundColor,
        width: box.width, height: box.height,
        firstRadius: getComputedStyle(first).borderTopLeftRadius,
        lastRadius: getComputedStyle(last).borderTopRightRadius,
        padding: getComputedStyle(first).padding,
      }
    })
    assert.equal(beforeHover.background, 'rgba(0, 0, 0, 0)')
    assert.notEqual(afterHover.background, beforeHover.background)
    assert.equal(afterHover.width, beforeHover.width)
    assert.equal(afterHover.height, beforeHover.height)
    assert.equal(afterHover.padding, beforeHover.padding)
    assert.equal(afterHover.firstRadius, '6px')
    assert.equal(afterHover.lastRadius, '6px')
    await page.mouse.move(0, 0)

    // Keyboard focus ring on wide table; mouse click leaves no ring.
    await page.locator('body').click({ position: { x: 2, y: 2 } })
    let focused = false
    for (let index = 0; index < 80 && !focused; index++) {
      await page.keyboard.press('Tab')
      focused = await wideScroller.evaluate(el => document.activeElement === el)
    }
    assert.equal(focused, true, 'wide table scroll container should be reachable by Tab')
    const focusRing = await wideScroller.evaluate(el => {
      const style = getComputedStyle(el)
      const probe = document.createElement('span')
      probe.style.color = 'var(--accent)'
      document.body.append(probe)
      const accent = getComputedStyle(probe).color
      probe.remove()
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineColor: style.outlineColor, accent }
    })
    assert.equal(focusRing.outlineStyle, 'solid')
    assert.equal(focusRing.outlineWidth, '2px')
    assert.equal(focusRing.outlineColor, focusRing.accent)
    await page.locator('body').click({ position: { x: 2, y: 2 } })
    await wideScroller.click({ position: { x: 5, y: 5 } })
    await page.waitForFunction(() => document.activeElement?.classList.contains('md-table__scroll'))
    assert.equal(await wideScroller.evaluate(el => getComputedStyle(el).outlineStyle), 'none')
    // Arrow keys scroll the focused wide container.
    await wideScroller.evaluate(el => el.scrollLeft = 0)
    await wideScroller.press('ArrowRight')
    await page.waitForFunction(() => document.querySelectorAll('.assistant-message .md-table__scroll')[3].scrollLeft > 0)

    // Print removes clipping, uses full width, keeps rows together and hides the fade.
    await page.emulateMedia({ media: 'print' })
    assert.deepEqual(await wideScroller.evaluate(el => {
      const table = el.querySelector('table')
      const row = table.querySelector('tbody tr')
      return [getComputedStyle(el).overflowX, getComputedStyle(table).width !== 'max-content', getComputedStyle(row).breakInside, getComputedStyle(el.parentElement.querySelector('.md-table__fade')).display]
    }), ['visible', true, 'avoid', 'none'])
    const printWidth = await wideScroller.evaluate(el => [el.querySelector('table').getBoundingClientRect().width, el.getBoundingClientRect().width])
    assert.ok(Math.abs(printWidth[0] - printWidth[1]) <= 1, JSON.stringify(printWidth))
    await page.emulateMedia({ media: 'screen' })

    // Selection text keeps plain text and original inline code.
    const selectedText = await wrappers.nth(1).locator('table').evaluate(table => {
      const range = document.createRange()
      range.selectNodeContents(table)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      const text = selection.toString()
      selection.removeAllRanges()
      return text
    })
    assert.match(selectedText, /Sidebar/)
    assert.match(selectedText, /var\(--accent\)/)

    // Responsive container widths: page never gains a horizontal scrollbar; narrow tables use 8/12px padding and free wrapping.
    for (const width of [320, 1449, 1600]) {
      await page.setViewportSize({ width, height: 800 })
      await page.waitForTimeout(100)
      const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      assert.ok(pageOverflow <= 1, `${width}px viewport overflows by ${pageOverflow}px`)
      if (width === 320) {
        const narrow = await wrappers.nth(0).locator('th').first().evaluate(el => [getComputedStyle(el).paddingTop, getComputedStyle(el).paddingLeft, getComputedStyle(el).minWidth])
        assert.equal(narrow[0], '8px')
        assert.equal(narrow[2], '0px')
        assert.equal(await wrappers.nth(0).locator('.md-table__scroll').evaluate(el => el.scrollWidth), await wrappers.nth(0).locator('.md-table__scroll').evaluate(el => el.clientWidth))
      } else {
        const desktop = await wrappers.nth(0).locator('th').first().evaluate(el => [getComputedStyle(el).paddingTop, getComputedStyle(el).paddingLeft, getComputedStyle(el).minWidth])
        assert.equal(desktop[0], '10px')
        assert.equal(desktop[2], '120px')
        const four = wrappers.nth(2).locator('.md-table__scroll')
        assert.equal(await four.evaluate(el => el.scrollWidth), await four.evaluate(el => el.clientWidth), `${width}px 4-column wide table should fit`)
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 })

    // Team artifact host uses the same table component and geometry.
    await page.locator('.team-artifact summary').click()
    const teamTable = page.locator('.team-artifact .md-table').nth(1)
    await teamTable.waitFor()
    const teamStyle = await teamTable.locator('table').evaluate(table => {
      const cs = el => getComputedStyle(el)
      const wrapper = table.closest('.md-table')
      const th = table.querySelector('th')
      const td = table.querySelector('td')
      return {
        cls: wrapper.className,
        thFont: [cs(th).fontSize, cs(th).lineHeight, cs(th).fontWeight],
        tdFont: [cs(td).fontSize, cs(td).lineHeight, cs(td).fontWeight],
        thBorder: cs(th).borderBottomColor,
        tdBorder: cs(td).borderBottomColor,
        padding: [cs(th).paddingTop, cs(table.querySelector('th:nth-child(2)')).paddingLeft],
      }
    })
    assert.deepEqual(teamStyle, {
      cls: 'md-table md-table--fill',
      thFont: ['13px', '22px', '500'],
      tdFont: ['13px', '22px', '400'],
      thBorder: style.th.borderBottomColor,
      tdBorder: style.td.borderBottomColor,
      padding: ['10px', '16px'],
    })
    assert.equal(await page.locator('.team-artifact .md-table--wide').count(), 2)
    assert.equal(await page.locator('.team-artifact .md-table--fill').count(), 3)

    // Library preview host.
    await page.getByRole('button', { name: 'Library', exact: true }).click()
    const deliverables = page.getByRole('table', { name: 'Chat deliverables' })
    await deliverables.waitFor()
    await deliverables.getByRole('button', { name: 'Preview Table report', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Table report' })
    const libraryTable = dialog.locator('.markdown .md-table').nth(1)
    await libraryTable.waitFor()
    assert.equal(await libraryTable.locator('th').first().evaluate(el => getComputedStyle(el).fontSize), '13px')
    assert.equal(await libraryTable.locator('tbody td').first().evaluate(el => getComputedStyle(el).paddingTop), '10px')
    assert.equal(await dialog.locator('.markdown .md-table--wide').count(), 2)
    await dialog.getByRole('button', { name: 'Close dialog' }).click()

    // Chat files preview host.
    await page.goto(host.url + '?session=' + session.id)
    await page.getByRole('button', { name: 'Chat files', exact: true }).click()
    const filesPanel = page.getByRole('dialog', { name: 'Chat files' })
    await filesPanel.getByRole('tab', { name: /^Output/ }).click()
    await filesPanel.getByRole('button', { name: 'Preview Table report', exact: true }).click()
    const filesPreview = page.locator('dialog.chat-files')
    const chatFileTable = filesPreview.locator('.chat-file-preview .md-table').nth(1)
    await chatFileTable.waitFor()
    assert.equal(await chatFileTable.locator('th').first().evaluate(el => getComputedStyle(el).fontSize), '13px')
    assert.equal(await chatFileTable.locator('th').first().evaluate(el => getComputedStyle(el).fontWeight), '500')
    assert.equal(await filesPreview.locator('.chat-file-preview .md-table--wide').count(), 2)
  } finally {
    await browser?.close()
    await working.close()
  }
})

test('Chrome streams Markdown tables without duplicating or breaking the rendered table', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const gate = () => {
    let resolve
    const promise = new Promise(done => { resolve = done })
    return { promise, resolve }
  }
  const firstGate = gate()
  const secondGate = gate()
  const thirdGate = gate()
  let browser
  let endpoint
  try {
    endpoint = createServer(async (request, response) => {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const { model } = JSON.parse(Buffer.concat(chunks))
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const frame = (delta, finish = null) => 'data: ' + JSON.stringify({
        id: 'fixture', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason: finish }],
      }) + '\n\n'
      response.write(frame({ role: 'assistant', content: '| Name | Value |\n' }))
      await firstGate.promise
      response.write(frame({ content: '| --- | --- |\n| Alpha | 1 |\n' }))
      await secondGate.promise
      response.write(frame({ content: '| Beta | 2 |\n' }))
      await thirdGate.promise
      response.end(frame({}, 'stop') + 'data: [DONE]\n\n')
    })
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const host = await working.start()
    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Local table mock',
      baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
      api: 'openai-completions',
      models: [{ id: 'mock-1', name: 'Mock 1', contextWindow: 32_000, maxTokens: 4_000 }],
      key: 'test-key',
    } })
    const provider = catalog.providers.find(item => item.name === 'Local table mock').id
    const model = { provider, modelId: 'mock-1' }
    await json(host, '/models/default', { body: model })
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(host.url + '?session=' + session.id)
    await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { text: 'Stream a table', requestId: randomUUID() } })
    const markdown = page.locator('.assistant-message .markdown')
    await markdown.getByText('| Name | Value |', { exact: true }).waitFor()
    assert.equal(await markdown.locator('.md-table').count(), 0)
    firstGate.resolve()
    await markdown.locator('.md-table').waitFor()
    const tableHandle = await markdown.locator('.md-table').elementHandle()
    assert.equal(await markdown.locator('.md-table').count(), 1)
    assert.equal(await markdown.locator('.md-table--fill').count(), 1)
    await markdown.getByRole('cell', { name: '1', exact: true }).waitFor()
    secondGate.resolve()
    await markdown.getByRole('cell', { name: '2', exact: true }).waitFor()
    assert.equal(await markdown.locator('.md-table').count(), 1)
    assert.equal(await markdown.locator('table').count(), 1)
    assert.equal(await tableHandle.evaluate(el => el.isConnected), true)
    assert.equal(await markdown.locator('th').first().evaluate(el => getComputedStyle(el).fontSize), '13px')
    assert.equal(await markdown.locator('td').first().evaluate(el => getComputedStyle(el).paddingTop), '10px')
    thirdGate.resolve()
    await page.getByRole('button', { name: 'Stop' }).waitFor({ state: 'hidden' })
    assert.equal(await markdown.locator('table').count(), 1)
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await working.close()
    endpoint?.close()
    endpoint?.closeAllConnections?.()
  }
})
