import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function center(box) {
  return box.y + box.height / 2
}

function assertSameRow(left, right, label) {
  assert.ok(Math.abs(center(left) - center(right)) <= 3,
    `${label}: expected centers on the same row, got ${JSON.stringify({ left, right })}`)
}

async function gridColumns(locator) {
  const style = await locator.evaluate(element => {
    const computed = getComputedStyle(element)
    return { columns: computed.gridTemplateColumns, gap: computed.gap }
  })
  return { count: style.columns.split(' ').filter(Boolean).length, gap: style.gap }
}

test('Chrome Plugins -> MCP servers Installed uses the shared two-column control grid (#141)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const longName = 'very_long_mcp_server_name_for_two_column_wrapping_check'
    let host = await temporary.start()
    await json(host, '/mcp', { status: 201, body: {
      transport: 'stdio', name: longName, command: process.execPath,
      args: [temporary.mcpScript, join(temporary.paths[1], 'other.txt')], env: {},
    } })
    await json(host, '/profiles', { status: 201, body: {
      name: 'MCP Grid Agent', description: 'Mounts the long MCP server for tool-list rendering.',
      instructions: 'Read fixture files.', skillIds: [], mcpServers: [longName], extensionIds: [],
    } })
    await host.stop()
    host = await temporary.start()

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(10_000)
    await page.goto(host.url + '/?page=plugins&tab=integrations')
    await page.getByRole('heading', { name: 'Available MCP servers', exact: true }).waitFor()

    const grid = page.locator('.control-grid')
    await grid.waitFor()
    const cards = grid.locator('.mcp-card')
    await page.waitForFunction(() => document.querySelectorAll('.control-grid > .mcp-card').length === 2)
    assert.equal(await page.locator('.control-list > .mcp-card').count(), 0, 'MCP cards must render inside .control-grid')

    const desktopGrid = await gridColumns(grid)
    assert.equal(desktopGrid.count, 2)
    assert.equal(desktopGrid.gap, '10px')
    const [first, second] = await cards.evaluateAll(items => items.slice(0, 2).map(item => {
      const box = item.getBoundingClientRect()
      return { x: box.x, y: box.y, width: box.width, right: box.right, bottom: box.bottom }
    }))
    assert.ok(Math.abs(first.y - second.y) <= 1)
    assert.ok(first.x < second.x)

    const longCard = cards.filter({ has: page.getByRole('heading', { name: longName, exact: true }) })
    const longTools = longCard.locator('details.mcp-tools')
    await longTools.waitFor()
    assert.match(await longTools.locator('summary').textContent(), /1 tool/)
    const beforeBox = await longCard.boundingBox()
    await longTools.locator('summary').click()
    await longTools.locator('.mcp-tool-list code').first().waitFor()
    assert.equal(await longTools.evaluate(element => element.open), true)
    const layout = await longCard.evaluate(element => {
      const card = element.getBoundingClientRect()
      const tools = [...element.querySelectorAll('.mcp-tool-list code')].map(code => {
        const box = code.getBoundingClientRect()
        return { left: box.left, right: box.right, width: box.width }
      })
      const actions = element.querySelector('.mcp-card-actions')?.getBoundingClientRect()
      return {
        card: { left: card.left, right: card.right, width: card.width },
        overflow: element.scrollWidth > element.clientWidth,
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
        tools,
        actions: actions ? { left: actions.left, right: actions.right, width: actions.width } : null,
      }
    })
    assert.equal(layout.overflow, false)
    assert.equal(layout.pageOverflow, false)
    assert.ok(layout.card.width > 300, 'two-column MCP card should keep a usable column width')
    assert.ok(layout.tools.length > 0)
    for (const tool of layout.tools) {
      assert.ok(tool.left >= layout.card.left - 0.5 && tool.right <= layout.card.right + 0.5,
        `tool label overflowed the card: ${JSON.stringify({ tool, card: layout.card })}`)
    }
    const afterBox = await longCard.boundingBox()
    assert.ok(afterBox && beforeBox && afterBox.height > beforeBox.height)

    const editButton = longCard.getByRole('button', { name: `Edit ${longName}`, exact: true })
    const deleteButton = longCard.getByRole('button', { name: `Delete ${longName}`, exact: true })
    await editButton.waitFor()
    await deleteButton.waitFor()
    assert.ok(layout.actions && layout.actions.left >= layout.card.left && layout.actions.right <= layout.card.right)
    await editButton.click()
    const editDialog = page.getByRole('dialog', { name: `Edit ${longName}` })
    await editDialog.waitFor()
    await editDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await editDialog.waitFor({ state: 'hidden' })

    assert.equal((await gridColumns(grid)).count, 2, 'expanding tools must not collapse the two-column grid')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForFunction(() => document.documentElement.scrollWidth <= 390)
    assert.equal((await gridColumns(grid)).count, 1)
    const narrow = await grid.evaluate(element => {
      const gridBox = element.getBoundingClientRect()
      const cards = [...element.querySelectorAll('.mcp-card')].map(card => {
        const box = card.getBoundingClientRect()
        return {
          left: box.left, right: box.right, width: box.width,
          overflow: card.scrollWidth > card.clientWidth,
          toolOverflow: [...card.querySelectorAll('.mcp-tool-list code')]
            .some(code => code.getBoundingClientRect().right > box.right + 0.5),
        }
      })
      return {
        grid: { left: gridBox.left, right: gridBox.right, width: gridBox.width },
        cards,
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
      }
    })
    assert.equal(narrow.pageOverflow, false)
    for (const card of narrow.cards) {
      assert.ok(card.left >= -0.5 && card.right <= 390.5, `MCP card overflows at 390px: ${JSON.stringify(card)}`)
      assert.equal(card.overflow, false)
      assert.equal(card.toolOverflow, false)
    }
  } finally {
    await browser?.close()
    await temporary.close()
  }
})

function extensionSource({ tools = 0, hook = false, command = false }) {
  const registrations = []
  if (hook) registrations.push("  pi.on('tool_call', async () => undefined)")
  if (command) registrations.push("  pi.registerCommand('layout_command')")
  for (let index = 0; index < tools; index += 1) {
    registrations.push(`  pi.registerTool({
    name: 'layout_tool_${index}',
    description: 'Layout fixture tool ${index}',
    parameters: { type: 'object', properties: {} },
    async execute() { return { content: [{ type: 'text', text: 'ok' }] } },
  })`)
  }
  return `export default function extension(pi) {\n${registrations.join('\n')}\n}\n`
}

test('Chrome Plugins -> Extensions details share the stats row without changing other profile cards (#142)', { timeout: 90_000 }, async () => {
  const temporary = await fixture()
  const agentDir = await mkdtemp(join(tmpdir(), 'oma-plugins-layout-agent-'))
  let browser
  try {
    const extensionDir = join(temporary.paths[0], '.pi', 'extensions')
    await mkdir(extensionDir, { recursive: true })
    const longName = 'long-extension-name-for-narrow-plugin-card-wrapping-check'
    await writeFile(join(extensionDir, `${longName}.ts`), extensionSource({ tools: 8, hook: true, command: true }))
    await writeFile(join(extensionDir, 'plain-extension.ts'), extensionSource({ tools: 1 }))
    await writeFile(join(extensionDir, 'broken-extension.ts'),
      "export default function broken() { throw new Error('Layout failure marker') }\n")

    const host = await temporary.start({ providerEnv: { PI_CODING_AGENT_DIR: agentDir } })
    await json(host, '/workspaces/default', { body: { path: temporary.paths[0] } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(10_000)
    await page.goto(host.url + '/?page=plugins&tab=extensions')
    await page.getByRole('heading', { name: 'Available extensions', exact: true }).waitFor()

    const grid = page.locator('.control-grid')
    const longCard = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: longName, exact: true }) })
    const plainCard = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'plain-extension', exact: true }) })
    const brokenCard = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'broken-extension', exact: true }) })
    await longCard.waitFor()
    await plainCard.waitFor()
    await brokenCard.waitFor()
    assert.equal((await gridColumns(grid)).count, 2)

    const longSummary = longCard.locator('details.extension-details > summary')
    const longCounts = longSummary.locator('.extension-counts')
    const longToggle = longSummary.locator('.extension-details-toggle')
    assert.equal((await longCounts.textContent()).replace(/\s+/g, ' ').trim(), '8 tools · 1 hook · 1 command')
    const [longCountsBox, longToggleBox, longSummaryBox, longCardBox] = await Promise.all([
      longCounts.boundingBox(), longToggle.boundingBox(), longSummary.boundingBox(), longCard.boundingBox(),
    ])
    assert.ok(longCountsBox && longToggleBox && longSummaryBox && longCardBox)
    assertSameRow(longCountsBox, longToggleBox, 'Extensions counts and Details')
    assert.ok(longCountsBox.x + longCountsBox.width <= longToggleBox.x + 0.5,
      'counts and Details toggle must not overlap')
    assert.ok(longToggleBox.x > longCardBox.x + longCardBox.width / 2,
      'Details toggle should align to the right side of the stats row')
    assert.ok(longToggleBox.x + longToggleBox.width <= longCardBox.x + longCardBox.width - 13.5)
    assert.ok(longSummaryBox.width >= longCardBox.width - 30)
    assert.ok(longSummaryBox.y < longCountsBox.y + longCountsBox.height && longSummaryBox.y + longSummaryBox.height > longCountsBox.y)

    const plainSummary = plainCard.locator('details.extension-details > summary')
    const plainCounts = plainSummary.locator('.extension-counts')
    const plainToggle = plainSummary.locator('.extension-details-toggle')
    assert.equal((await plainCounts.textContent()).replace(/\s+/g, ' ').trim(), '1 tool · 0 hooks')
    const [plainCountsBox, plainToggleBox] = await Promise.all([
      plainCounts.boundingBox(), plainToggle.boundingBox(),
    ])
    assert.ok(plainCountsBox && plainToggleBox)
    assertSameRow(plainCountsBox, plainToggleBox, 'counts without commands and Details')
    assert.ok(plainCountsBox.x + plainCountsBox.width <= plainToggleBox.x + 0.5)

    // Native <details>/<summary> keyboard and expand behavior, with full-width detail content.
    assert.ok(await longSummary.evaluate(element => element.tabIndex >= 0))
    await longSummary.focus()
    await page.keyboard.press('Enter')
    assert.equal(await longCard.locator('details.extension-details').evaluate(element => element.open), true)
    const opened = await longCard.evaluate(element => {
      const card = element.getBoundingClientRect()
      const details = element.querySelector('details.extension-details')
      const paragraphs = [...details.querySelectorAll('p')].map(p => {
        const box = p.getBoundingClientRect()
        return { left: box.left, right: box.right, width: box.width, text: p.textContent ?? '' }
      })
      const chevron = details.querySelector('summary svg')
      return {
        card: { left: card.left, right: card.right, width: card.width },
        paragraphs,
        overflow: element.scrollWidth > element.clientWidth,
        rotate: chevron ? getComputedStyle(chevron).rotate : '',
      }
    })
    assert.equal(opened.overflow, false)
    assert.ok(opened.rotate && opened.rotate !== 'none', 'open details should rotate the chevron')
    assert.ok(opened.paragraphs.length >= 2)
    assert.match(opened.paragraphs[0].text, /Entry/)
    assert.match(opened.paragraphs[1].text, /layout_tool_0/)
    for (const paragraph of opened.paragraphs) {
      assert.ok(paragraph.left >= opened.card.left && paragraph.right <= opened.card.right + 0.5)
      assert.ok(paragraph.width >= opened.card.width - 40, 'detail content should span the card width')
    }
    assert.equal((await gridColumns(grid)).count, 2, 'expanding details must not break the grid')
    await page.keyboard.press('Space')
    assert.equal(await longCard.locator('details.extension-details').evaluate(element => element.open), false)

    // Error state keeps the Details trigger without overlapping the alert or losing its contents.
    const alert = brokenCard.getByRole('alert')
    await alert.waitFor()
    assert.match(await alert.textContent(), /Layout failure marker/)
    const brokenSummary = brokenCard.locator('details.extension-details > summary')
    const brokenToggle = brokenSummary.locator('.extension-details-toggle')
    assert.equal(await brokenSummary.locator('.extension-counts').count(), 0)
    const [alertBox, brokenToggleBox, brokenSummaryBox, brokenCardBox] = await Promise.all([
      alert.boundingBox(), brokenToggle.boundingBox(), brokenSummary.boundingBox(), brokenCard.boundingBox(),
    ])
    assert.ok(alertBox && brokenToggleBox && brokenSummaryBox && brokenCardBox)
    assert.ok(alertBox.y + alertBox.height <= brokenSummaryBox.y + 0.5, 'alert and Details row must not overlap')
    assert.ok(brokenToggleBox.x + brokenToggleBox.width <= brokenCardBox.x + brokenCardBox.width - 13.5)
    assert.ok(brokenToggleBox.x > brokenCardBox.x + brokenCardBox.width / 2)
    await brokenSummary.click()
    assert.equal(await brokenCard.locator('details.extension-details').evaluate(element => element.open), true)
    assert.match(await brokenCard.locator('details.extension-details').textContent(), /Entry/)
    assert.equal(await brokenCard.evaluate(element => element.scrollWidth > element.clientWidth), false)

    // Other cards reusing .profile-details keep their compact inline trigger.
    await page.goto(host.url + '/?page=profiles')
    const agentCard = page.locator('.profile-card').first()
    await agentCard.waitFor()
    const agentSummary = agentCard.locator('details.profile-details > summary').first()
    const agentLayout = await agentSummary.evaluate(element => {
      const summary = element.getBoundingClientRect()
      const card = element.closest('.profile-card').getBoundingClientRect()
      return { display: getComputedStyle(element).display, width: summary.width, cardWidth: card.width }
    })
    assert.equal(agentLayout.display, 'inline-flex')
    assert.ok(agentLayout.width < agentLayout.cardWidth / 2, 'Agents details trigger should stay inline, not full-width')

    // Narrow layout keeps both endpoints on one row and does not overflow.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(host.url + '/?page=plugins&tab=extensions')
    await longCard.waitFor()
    await page.waitForFunction(() => document.documentElement.scrollWidth <= 390)
    assert.equal((await gridColumns(grid)).count, 1)
    const narrow = await longCard.evaluate(element => {
      const card = element.getBoundingClientRect()
      const summary = element.querySelector('summary.extension-details-summary').getBoundingClientRect()
      const counts = element.querySelector('.extension-counts').getBoundingClientRect()
      const toggle = element.querySelector('.extension-details-toggle').getBoundingClientRect()
      return {
        card: { left: card.left, right: card.right },
        summary: { left: summary.left, right: summary.right, top: summary.top, bottom: summary.bottom },
        counts: { left: counts.left, right: counts.right, top: counts.top, bottom: counts.bottom,
          y: counts.top, height: counts.bottom - counts.top },
        toggle: { left: toggle.left, right: toggle.right, top: toggle.top, bottom: toggle.bottom,
          y: toggle.top, height: toggle.bottom - toggle.top },
        overflow: element.scrollWidth > element.clientWidth,
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
      }
    })
    assert.equal(narrow.overflow, false)
    assert.equal(narrow.pageOverflow, false)
    assert.ok(narrow.counts.right <= narrow.toggle.left + 0.5)
    assert.ok(narrow.toggle.right <= narrow.card.right - 13.5)
    assert.ok(narrow.counts.bottom > narrow.summary.top && narrow.counts.top < narrow.summary.bottom)
    assert.ok(narrow.toggle.bottom > narrow.summary.top && narrow.toggle.top < narrow.summary.bottom)
    assertSameRow(narrow.counts, narrow.toggle, '390px Extensions counts and Details')
    await longCard.locator('details.extension-details > summary').click()
    assert.equal(await longCard.evaluate(element => element.scrollWidth > element.clientWidth), false)
    assert.equal(await brokenCard.evaluate(element => element.scrollWidth > element.clientWidth), false)

    // Alignment stays stable across Light/Dark and all palettes.
    await page.setViewportSize({ width: 1280, height: 800 })
    for (const palette of ['meta', 'pinterest', 'apple']) {
      for (const appearance of ['light', 'dark']) {
        await page.evaluate(({ theme, mode }) => {
          localStorage.setItem('ohmyagent.appearance', JSON.stringify({
            theme, appearance: mode, contentFontSize: 14, codeFontSize: 11,
          }))
        }, { theme: palette, mode: appearance })
        await page.goto(host.url + '/?page=plugins&tab=extensions')
        await longCard.waitFor()
        const boxes = await longCard.evaluate(element => {
          const read = selector => {
            const box = element.querySelector(selector).getBoundingClientRect()
            return { x: box.x, y: box.y, width: box.width, height: box.height }
          }
          return { counts: read('.extension-counts'), toggle: read('.extension-details-toggle') }
        })
        assertSameRow(boxes.counts, boxes.toggle, `Extensions row (${palette} ${appearance})`)
        assert.ok(boxes.counts.x + boxes.counts.width <= boxes.toggle.x + 0.5)
      }
    }
  } finally {
    await browser?.close()
    await temporary.close()
    await rm(agentDir, { recursive: true, force: true })
  }
})
