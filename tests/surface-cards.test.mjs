import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)
const registryKinds = ['skill', 'command', 'mcp', 'extension', 'agent']

function parseRgb(color) {
  const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color)
  assert.ok(match, `expected rgb color, got ${color}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function luminance([r, g, b]) {
  const channel = value => {
    const s = value / 255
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

async function isolatedFixture() {
  const temporary = await fixture()
  const agentDir = await mkdtemp(join(tmpdir(), 'oma-surface-agent-'))
  const home = join(temporary.projects, 'surface-home')
  await mkdir(home, { recursive: true })
  return {
    temporary,
    start: () => temporary.start({ home, providerEnv: { PI_CODING_AGENT_DIR: agentDir } }),
    close: async () => {
      await temporary.close()
      await rm(agentDir, { recursive: true, force: true })
    },
  }
}

async function seedWorkspace(host) {
  const workspace = (await json(host, '/workspaces'))[0]
  await json(host, '/workspaces/default', { body: { path: workspace.path } })
  for (const kind of registryKinds) {
    const body = {
      sources: [{ id: 'official', name: 'Official Index', kind: 'official', enabled: true }],
      ...(kind === 'skill' || kind === 'extension' ? { installScope: 'workspace' } : {}),
    }
    await json(host, `/registry/${kind}/sources`, { body })
  }
  const agent = await json(host, '/profiles', {
    status: 201,
    body: {
      name: 'Surface Agent',
      description: 'Card appearance fixture',
      instructions: 'Verify the Surface over Border card style.',
      skillIds: [],
      mcpServers: [],
    },
  })
  await json(host, '/teams', {
    status: 201,
    body: {
      name: 'Surface Team',
      workflow: 'Inspect the card surface and spacing.',
      mode: 'sequential',
      leaderProfileId: 'default',
      members: [{ profileId: agent.id, role: 'Inspector', artifact: 'Style report', handoff: 'Keep it concise.' }],
    },
  })
  const localExtDir = join(workspace.path, '.pi', 'extensions')
  await mkdir(localExtDir, { recursive: true })
  await writeFile(join(localExtDir, 'workspace-notes.ts'), `export default function workspaceNotes(pi) {
  pi.registerTool({
    name: 'read_workspace_notes_fixture',
    description: 'Fixture extension for surface card checks.',
    parameters: { type: 'object', properties: {} },
    async execute() { return { content: [{ type: 'text', text: 'ok' }] } },
  })
}
`)
  await json(host, '/commands/save', {
    body: {
      workspace: workspace.id,
      command: {
        name: 'surface-command',
        description: 'Command card fixture',
        argumentHint: '<target>',
        source: 'prompt',
        body: 'Check the surface for {{args}}.',
      },
    },
  })
  return { workspace, agent }
}

async function surfaceTokens(page) {
  return page.evaluate(() => {
    const read = property => {
      const probe = document.createElement('span')
      probe.style.backgroundColor = `var(${property})`
      document.body.append(probe)
      const color = getComputedStyle(probe).backgroundColor
      probe.remove()
      return color
    }
    return { surface: read('--surface'), surfaceHover: read('--surface-hover'), input: read('--input') }
  })
}

async function waitBackground(locator, expected) {
  await locator.evaluate(async (element, color) => {
    const deadline = performance.now() + 1500
    while (getComputedStyle(element).backgroundColor !== color && performance.now() < deadline) {
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
    await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
  }, expected)
}

async function cardPaint(locator) {
  return locator.evaluate(element => {
    const style = getComputedStyle(element)
    return {
      borders: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
      backgroundColor: style.backgroundColor,
      borderRadius: style.borderTopLeftRadius,
    }
  })
}

async function assertSurfaceCard(page, locator, label, { hover = true, contrast = false } = {}) {
  await locator.waitFor()
  try { await locator.scrollIntoViewIfNeeded() }
  catch (error) { throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`) }
  const tokens = await surfaceTokens(page)
  await waitBackground(locator, tokens.surface)
  const idle = await cardPaint(locator)
  assert.deepEqual(idle.borders, ['0px', '0px', '0px', '0px'], `${label} must not draw a border`)
  assert.equal(idle.backgroundColor, tokens.surface, `${label} must use --surface`)
  assert.notEqual(idle.backgroundColor, tokens.input, `${label} must not use --input`)
  assert.equal(idle.borderRadius, '12px', `${label} must use --radius-box`)
  if (contrast) {
    const colors = await locator.evaluate(element => {
      const heading = element.querySelector('h3, strong')
      const muted = element.querySelector('.control-muted')
      return {
        background: getComputedStyle(element).backgroundColor,
        ink: heading ? getComputedStyle(heading).color : getComputedStyle(element).color,
        muted: muted ? getComputedStyle(muted).color : undefined,
      }
    })
    assert.ok(contrastRatio(colors.ink, colors.background) >= 4.5, `${label} text contrast too low`)
    if (colors.muted) assert.ok(contrastRatio(colors.muted, colors.background) >= 3.5, `${label} muted contrast too low`)
  }
  if (!hover) return
  await locator.hover()
  await waitBackground(locator, tokens.surfaceHover)
  const hovered = await cardPaint(locator)
  assert.equal(hovered.backgroundColor, tokens.surfaceHover, `${label} hover must use --surface-hover`)
  assert.deepEqual(hovered.borders, ['0px', '0px', '0px', '0px'], `${label} hover must stay borderless`)
  await page.mouse.move(1, 1)
  await waitBackground(locator, tokens.surface)
}

async function openDiscover(page, heading) {
  await page.getByRole('tab', { name: 'Discover', exact: true }).click()
  await page.getByRole('heading', { name: heading, exact: true }).waitFor()
  const card = page.locator('.skill-discover-card').first()
  await card.waitFor()
  return card
}

test('Chrome Agents, Extensions, Teams, and Discover cards use Surface over Border without breaking controls', { timeout: 90_000 }, async () => {
  const working = await isolatedFixture()
  let browser
  try {
    const host = await working.start()
    await seedWorkspace(host)
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(10_000)
    await page.addInitScript(() => {
      localStorage.setItem('ohmyagent.appearance', JSON.stringify({ theme: 'meta', appearance: 'light', contentFontSize: 14, codeFontSize: 11 }))
    })
    await page.goto(host.url)

    // Agents Installed
    await page.goto(host.url + '/?page=profiles')
    const agentCard = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'Surface Agent', exact: true }) })
    await assertSurfaceCard(page, agentCard, 'Agents Installed card', { contrast: true })
    const defaultCard = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'Default', exact: true }) })
    await assertSurfaceCard(page, defaultCard, 'Agents Installed Default card')

    const details = agentCard.locator('details.profile-details')
    await details.locator('summary').click()
    assert.ok(await details.evaluate(element => element.open))
    assert.match(await details.textContent(), /Verify the Surface over Border card style\./)
    await details.locator('summary').click()
    assert.equal(await details.evaluate(element => element.open), false)

    await agentCard.getByRole('button', { name: 'Edit agent: Surface Agent', exact: true }).click()
    const editor = page.getByRole('dialog', { name: 'Edit agent: Surface Agent' })
    await editor.waitFor()
    assert.equal(await editor.getByLabel('Name', { exact: true }).inputValue(), 'Surface Agent')
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })

    await agentCard.getByRole('button', { name: 'Manage memories: Surface Agent', exact: true }).click()
    const memoryDialog = page.getByRole('dialog', { name: 'Memories · Surface Agent' })
    await memoryDialog.waitFor()
    await memoryDialog.getByRole('button', { name: 'Close dialog' }).click()
    await memoryDialog.waitFor({ state: 'hidden' })

    await agentCard.getByRole('button', { name: 'Delete profile: Surface Agent', exact: true }).click()
    const deleteDialog = page.getByRole('dialog', { name: 'Delete agent?' })
    await deleteDialog.waitFor()
    await deleteDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await deleteDialog.waitFor({ state: 'hidden' })

    // Agents Discover style, source management, install, and uninstall
    const agentDiscover = await openDiscover(page, 'Discover agents')
    await assertSurfaceCard(page, agentDiscover, 'Agents Discover card', { contrast: true })

    await page.getByRole('button', { name: 'Registries', exact: true }).click()
    const sourcesDialog = page.getByRole('dialog', { name: 'Manage agents registries' })
    await sourcesDialog.waitFor()
    const officialSwitch = sourcesDialog.getByRole('switch', { name: 'Enable Official Index', exact: true })
    assert.equal(await officialSwitch.isChecked(), true)
    await officialSwitch.click()
    await page.waitForFunction(() => {
      const dialog = document.querySelector('dialog[aria-label="Manage agents registries"]')
      return dialog?.querySelector('input[aria-label="Enable Official Index"]')?.checked === false
    })
    await officialSwitch.click()
    await page.waitForFunction(() => {
      const dialog = document.querySelector('dialog[aria-label="Manage agents registries"]')
      return dialog?.querySelector('input[aria-label="Enable Official Index"]')?.checked === true
    })
    await sourcesDialog.getByRole('button', { name: 'Done', exact: true }).click()
    await sourcesDialog.waitFor({ state: 'hidden' })

    const coderCard = page.locator('.skill-discover-card').filter({ has: page.locator('.control-card-head strong', { hasText: /^coder$/ }) })
    assert.match(await coderCard.textContent(), /Includes 14 recommended dependencies, installed automatically\./)
    assert.match(await coderCard.textContent(), /8 need review before install\./)
    await coderCard.getByRole('button', { name: 'Install', exact: true }).click()
    const confirmInstall = page.getByRole('dialog', { name: 'Review & install coder' })
    const dependencyList = confirmInstall.locator('.registry-dependency-list')
    await dependencyList.waitFor()
    assert.match(await dependencyList.textContent(), /Recommended dependencies/)
    assert.match(await dependencyList.textContent(), /principal-engineer-delivery/)
    assert.match(await dependencyList.textContent(), /Cannot auto-install/)
    assert.match(await dependencyList.textContent(), /Requires credentials: DEEPSEEK_API_KEY/)
    const confirmButton = confirmInstall.getByRole('button', { name: 'Confirm install', exact: true })
    assert.equal(await confirmButton.isDisabled(), true)
    await confirmInstall.getByRole('checkbox').check()
    assert.equal(await confirmButton.isDisabled(), false)
    await confirmButton.click()
    await confirmInstall.waitFor({ state: 'hidden' })
    const coderNotice = page.getByRole('status').filter({ hasText: 'Installed coder (1.1.1) with 4 skills, 2 MCP servers.' })
    await coderNotice.waitFor()
    assert.match(await coderNotice.textContent(), /DEEPSEEK_API_KEY/)
    assert.ok((await json(host, '/profiles')).some(profile => profile.name === 'coder'))
    await page.reload()
    await page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'coder', exact: true }) }).waitFor()
    await assertSurfaceCard(page, page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'coder', exact: true }) }), 'Installed registry Agent card')

    const agentDiscoverAgain = await openDiscover(page, 'Discover agents')
    assertSurfaceCard(page, agentDiscoverAgain, 'Agents Discover card after return')
    const installedCoder = page.locator('.skill-discover-card').filter({ has: page.locator('.control-card-head strong', { hasText: /^coder$/ }) })
    await installedCoder.getByRole('button', { name: 'Uninstall', exact: true }).click()
    const uninstallDialog = page.getByRole('dialog', { name: 'Uninstall coder?' })
    await uninstallDialog.getByRole('button', { name: 'Remove', exact: true }).click()
    await uninstallDialog.waitFor({ state: 'hidden' })
    await installedCoder.getByRole('button', { name: 'Install', exact: true }).waitFor()

    // Teams
    await page.goto(host.url + '/?page=teams')
    const teamCard = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'Surface Team', exact: true }) })
    await teamCard.waitFor()
    await assertSurfaceCard(page, teamCard, 'Teams card', { contrast: true })

    // Extensions Installed + Discover
    await page.goto(host.url + '/?page=plugins&tab=extensions')
    await page.getByRole('heading', { name: 'Available extensions', exact: true }).waitFor()
    const extensionCard = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'workspace-notes', exact: true }) })
    await assertSurfaceCard(page, extensionCard, 'Extensions Installed card', { contrast: true })
    await assertSurfaceCard(page, await openDiscover(page, 'Discover extensions'), 'Extensions Discover card', { contrast: true })

    // Skills Installed + Discover
    await page.goto(host.url + '/?page=plugins&tab=skills')
    await page.getByRole('heading', { name: 'Available skills', exact: true }).waitFor()
    const skillCard = page.locator('.skill-row').first()
    await assertSurfaceCard(page, skillCard, 'Skills Installed card', { contrast: true })
    await assertSurfaceCard(page, await openDiscover(page, 'Discover skills'), 'Skills Discover card', { contrast: true })

    // MCP Installed + Discover
    await page.goto(host.url + '/?page=plugins&tab=integrations')
    await page.getByRole('heading', { name: 'Available MCP servers', exact: true }).waitFor()
    const mcpCard = page.locator('.mcp-card').first()
    await assertSurfaceCard(page, mcpCard, 'MCP Installed card', { contrast: true })
    await assertSurfaceCard(page, await openDiscover(page, 'Discover MCP servers'), 'MCP Discover card', { contrast: true })

    // Commands Installed + Discover
    await page.goto(host.url + '/?page=plugins&tab=commands')
    await page.getByRole('heading', { name: 'Available commands', exact: true }).waitFor()
    const commandCard = page.locator('.command-card').first()
    await assertSurfaceCard(page, commandCard, 'Commands Installed card', { contrast: true })
    await assertSurfaceCard(page, await openDiscover(page, 'Discover commands'), 'Commands Discover card', { contrast: true })
  } finally {
    await browser?.close()
    await working.close()
  }
})

test('Chrome Registry Discover supports source management plus install, upgrade, and uninstall', { timeout: 60_000 }, async () => {
  const working = await isolatedFixture()
  let registryServer
  let browser
  try {
    let version = '1.0.0'
    let body = 'Check the surface for {{args}}.'
    registryServer = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({
        schemaVersion: 1,
        kind: 'command',
        entries: [{
          name: 'surface-check',
          description: 'Surface card upgrade fixture.',
          maintainer: 'acme',
          version,
          installRef: `acme/surface-check@${version}`,
          payload: { argumentHint: '<target>', body },
        }],
      }))
    })
    await new Promise(resolve => registryServer.listen(0, '127.0.0.1', resolve))
    const registryUrl = `http://127.0.0.1:${registryServer.address().port}/commands.json`

    const host = await working.start()
    await seedWorkspace(host)
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(10_000)
    await page.goto(host.url + '/?page=plugins&tab=commands')
    await openDiscover(page, 'Discover commands')

    await page.getByRole('button', { name: 'Registries', exact: true }).click()
    const sourcesDialog = page.getByRole('dialog', { name: 'Manage commands registries' })
    await sourcesDialog.getByRole('button', { name: 'Add custom registry', exact: true }).click()
    await sourcesDialog.getByLabel('Registry name', { exact: true }).fill('Surface Registry')
    await sourcesDialog.getByLabel('Index JSON URL', { exact: true }).fill(registryUrl)
    await sourcesDialog.getByRole('button', { name: 'Add', exact: true }).click()
    await sourcesDialog.getByText('Surface Registry', { exact: true }).waitFor()
    await sourcesDialog.getByRole('button', { name: 'Done', exact: true }).click()
    await sourcesDialog.waitFor({ state: 'hidden' })

    const card = page.locator('.skill-discover-card').filter({ hasText: '/surface-check' })
    await card.waitFor()
    await assertSurfaceCard(page, card, 'Custom registry Commands Discover card')
    await card.getByRole('button', { name: 'Install', exact: true }).click()
    const installDialog = page.getByRole('dialog', { name: 'Review & install /surface-check' })
    await installDialog.getByRole('button', { name: 'Confirm install', exact: true }).click()
    await installDialog.waitFor({ state: 'hidden' })
    await card.locator('.skill-installed-tag').filter({ hasText: 'v1.0.0' }).waitFor()

    version = '1.1.0'
    body = 'Check the upgraded surface for {{args}}.'
    await page.getByRole('button', { name: 'Reload', exact: true }).click()
    const upgradeButton = card.getByRole('button', { name: 'Upgrade to v1.1.0', exact: true })
    await upgradeButton.waitFor()
    await upgradeButton.click()
    const upgradeDialog = page.getByRole('dialog', { name: 'Upgrade /surface-check' })
    assert.match(await upgradeDialog.textContent(), /v1\.0\.0 → v1\.1\.0/)
    await upgradeDialog.getByRole('button', { name: 'Confirm upgrade', exact: true }).click()
    await upgradeDialog.waitFor({ state: 'hidden' })
    await card.getByRole('button', { name: 'Uninstall', exact: true }).waitFor()

    await card.getByRole('button', { name: 'Uninstall', exact: true }).click()
    const uninstallDialog = page.getByRole('dialog', { name: 'Uninstall /surface-check?' })
    await uninstallDialog.getByRole('button', { name: 'Remove', exact: true }).click()
    await uninstallDialog.waitFor({ state: 'hidden' })
    await card.getByRole('button', { name: 'Install', exact: true }).waitFor()

    await page.getByRole('button', { name: 'Registries', exact: true }).click()
    const manageAgain = page.getByRole('dialog', { name: 'Manage commands registries' })
    await manageAgain.getByRole('button', { name: 'Remove Surface Registry', exact: true }).click()
    await manageAgain.getByText('Surface Registry', { exact: true }).waitFor({ state: 'detached' })
    await manageAgain.getByRole('button', { name: 'Done', exact: true }).click()
    await manageAgain.waitFor({ state: 'hidden' })
  } finally {
    await browser?.close()
    await working.close()
    await new Promise(resolve => registryServer?.close(resolve))
    registryServer?.closeAllConnections()
  }
})

test('Chrome Surface cards stay borderless and legible across palettes, Light/Dark, and 390px', { timeout: 120_000 }, async () => {
  const working = await isolatedFixture()
  let browser
  try {
    const host = await working.start()
    await seedWorkspace(host)
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' })
    page.setDefaultTimeout(10_000)
    await page.goto(host.url)

    for (const palette of ['meta', 'pinterest', 'apple']) {
      for (const appearance of ['light', 'dark']) {
        await page.evaluate(({ theme, mode }) => {
          localStorage.setItem('ohmyagent.appearance', JSON.stringify({
            theme, appearance: mode, contentFontSize: 14, codeFontSize: 11,
          }))
        }, { theme: palette, mode: appearance })
        await page.goto(host.url + '/?page=profiles')
        assert.equal(await page.locator('html').getAttribute('data-palette'), palette)
        assert.equal(await page.locator('html').getAttribute('data-appearance'), appearance)
        const label = `${palette} ${appearance}`
        const agentCard = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'Surface Agent', exact: true }) })
        await assertSurfaceCard(page, agentCard, `Agents Installed card (${label})`, { contrast: true })
        await assertSurfaceCard(page, await openDiscover(page, 'Discover agents'), `Agents Discover card (${label})`, { contrast: true })

        await page.getByRole('button', { name: 'Teams', exact: true }).click()
        const teamCard = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'Surface Team', exact: true }) })
        await teamCard.waitFor()
        await assertSurfaceCard(page, teamCard, `Teams card (${label})`, { contrast: true })

        await page.getByRole('button', { name: 'Plugins', exact: true }).click()
        const pluginTabs = page.getByRole('tablist', { name: 'Plugin sections' })
        await pluginTabs.getByRole('tab', { name: 'Extensions', exact: true }).click()
        const extensionCard = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'workspace-notes', exact: true }) })
        await assertSurfaceCard(page, extensionCard, `Extensions Installed card (${label})`, { contrast: true })
        await assertSurfaceCard(page, await openDiscover(page, 'Discover extensions'), `Extensions Discover card (${label})`, { contrast: true })

        await pluginTabs.getByRole('tab', { name: 'Skills', exact: true }).click()
        await page.getByRole('heading', { name: 'Available skills', exact: true }).waitFor()
        await assertSurfaceCard(page, page.locator('.skill-row').first(), `Skills Installed card (${label})`, { contrast: true })

        await pluginTabs.getByRole('tab', { name: 'MCP servers', exact: true }).click()
        await page.getByRole('heading', { name: 'Available MCP servers', exact: true }).waitFor()
        await assertSurfaceCard(page, page.locator('.mcp-card').first(), `MCP Installed card (${label})`, { contrast: true })

        await pluginTabs.getByRole('tab', { name: 'Commands', exact: true }).click()
        await page.getByRole('heading', { name: 'Available commands', exact: true }).waitFor()
        await assertSurfaceCard(page, page.locator('.command-card').first(), `Commands Installed card (${label})`, { contrast: true })
      }
    }

    await page.evaluate(() => {
      localStorage.setItem('ohmyagent.appearance', JSON.stringify({ theme: 'meta', appearance: 'light', contentFontSize: 14, codeFontSize: 11 }))
    })
    await page.setViewportSize({ width: 390, height: 844 })
    for (const [url, selector, label] of [
      ['/?page=profiles', '.profile-card', 'Agents Installed'],
      ['/?page=teams', '.profile-card', 'Teams'],
      ['/?page=plugins&tab=extensions', '.profile-card', 'Extensions Installed'],
      ['/?page=plugins&tab=skills', '.skill-row', 'Skills Installed'],
      ['/?page=plugins&tab=integrations', '.mcp-card', 'MCP Installed'],
      ['/?page=plugins&tab=commands', '.command-card', 'Commands Installed'],
    ]) {
      await page.goto(host.url + url)
      const card = page.locator(selector).first()
      await card.waitFor()
      const box = await card.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= 390, `${label} overflows at 390px`)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true, `${label} page overflows at 390px`)
      await assertSurfaceCard(page, card, `${label} card at 390px`, { hover: false })
    }
    for (const [url, heading, label] of [
      ['/?page=profiles', 'Discover agents', 'Agents Discover'],
      ['/?page=plugins&tab=extensions', 'Discover extensions', 'Extensions Discover'],
      ['/?page=plugins&tab=skills', 'Discover skills', 'Skills Discover'],
      ['/?page=plugins&tab=integrations', 'Discover MCP servers', 'MCP Discover'],
      ['/?page=plugins&tab=commands', 'Discover commands', 'Commands Discover'],
    ]) {
      await page.goto(host.url + url)
      const card = await openDiscover(page, heading)
      const box = await card.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= 390, `${label} card overflows at 390px`)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true, `${label} page overflows at 390px`)
      await assertSurfaceCard(page, card, `${label} card at 390px`, { hover: false })
    }

    const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const touchPage = await touchContext.newPage()
    await touchPage.goto(host.url + '/?page=profiles')
    await touchPage.getByRole('heading', { name: 'Surface Agent', exact: true }).waitFor()
    assert.equal(await touchPage.evaluate(() => matchMedia('(hover: hover)').matches), false)
    await touchContext.close()
  } finally {
    await browser?.close()
    await working.close()
  }
})
