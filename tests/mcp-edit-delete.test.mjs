import { strict as assert } from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { chromium } from 'playwright-core'
import { listSkills } from '../apps/server/skills.ts'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import { chooseOption, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('Pi Durable mounts MCP strictly via Profile selection, updates active mounts preserving secrets, reloads config, and closes removed tools', async () => {
  const temporary = await fixture()
  let pi
  try {
    await mkdir(temporary.data, { recursive: true })
    const store = await openPreferences(join(temporary.data, 'preferences.json'))
    const manager = await configureModels(store)
    const workspace = { id: 'ws-one', label: 'Workspace one', path: temporary.paths[0] }
    pi = await openPi(join(temporary.data, 'sessions.sqlite'), () => [workspace], true, manager, store, listSkills)

    assert.equal(await pi.mcp.add({
      name: 'local_files',
      command: process.execPath,
      args: [temporary.mcpScript, join(temporary.paths[0], 'example.txt')],
      env: { SECRET_KEY: 'topsecret123' },
    }), true)

    // Configuring an MCP server must NOT expose its tools when unselected in Profile (including Default Profile).
    const unselectedSession = await pi.create(workspace, {
      id: 'default', name: 'Default', description: '', instructions: 'Test MCP.', skillIds: [], mcpServers: [],
    })
    const unselectedConv = await pi.find(unselectedSession.id)
    assert.ok(unselectedConv)
    const unselectedTools = (await unselectedConv.agent(BACKGROUND_CONTEXT)).tools.map(tool => tool.name)
    assert.equal(unselectedTools.includes('mcp__local_files__read_fixture'), false)

    // Selecting the MCP server in a Profile mounts it automatically for that Profile's session.
    const selectedSession = await pi.create(workspace, {
      id: 'scoped-mcp', name: 'Scoped MCP', description: '', instructions: 'Test MCP.', skillIds: [], mcpServers: ['local_files'],
    })
    const conv = await pi.find(selectedSession.id)
    assert.ok(conv)
    const beforeTools = (await conv.agent(BACKGROUND_CONTEXT)).tools.map(tool => tool.name)
    assert.ok(beforeTools.includes('mcp__local_files__read_fixture'))

    // Even after local_files is mounted by selectedSession, unselectedSession still cannot see its tools.
    assert.equal((await unselectedConv.agent(BACKGROUND_CONTEXT)).tools.some(tool => tool.name === 'mcp__local_files__read_fixture'), false)

    const details = await pi.mcp.get('local_files')
    assert.equal(details.status, 'ok')
    assert.deepEqual(details.details, {
      name: 'local_files',
      transport: 'stdio',
      command: process.execPath,
      args: [temporary.mcpScript, join(temporary.paths[0], 'example.txt')],
      envKeys: ['SECRET_KEY'],
    })
    assert.equal(JSON.stringify(details).includes('topsecret123'), false)

    const updated = await pi.mcp.update('local_files', {
      transport: 'stdio',
      command: process.execPath,
      args: [temporary.mcpScript, join(temporary.paths[1], 'other.txt')],
    })
    assert.equal(updated, 'ok')
    assert.deepEqual(store.read().mcp.local_files.env, { SECRET_KEY: 'topsecret123' })
    const listedAfterUpdate = await pi.mcp.list()
    const updatedSummary = listedAfterUpdate.servers.find(item => item.name === 'local_files')
    assert.equal(updatedSummary?.scope, 'global')
    assert.deepEqual(updatedSummary?.tools, ['mcp__local_files__read_fixture'])
    assert.equal('status' in updatedSummary, false)
    assert.equal('enabled' in updatedSummary, false)

    const readTool = (await conv.agent(BACKGROUND_CONTEXT)).callable.find(tool => tool.name === 'mcp__local_files__read_fixture')
    assert.ok(readTool)
    const readResult = await readTool.execute({}, { conversationId: selectedSession.id, agent: async () => conv.agent(BACKGROUND_CONTEXT) },
      { abortSignal: new AbortController().signal })
    assert.match(readResult.output[0].text, /A second local test fixture/)

    assert.equal(await pi.mcp.remove('local_files'), 'ok')
    assert.equal(store.read().mcp.local_files, undefined)
    const afterTools = (await conv.agent(BACKGROUND_CONTEXT)).tools.map(tool => tool.name)
    assert.equal(afterTools.includes('mcp__local_files__read_fixture'), false)
  } finally {
    await pi?.close()
    await temporary.close()
  }
})

test('Chrome Plugins -> MCP servers is a pure catalog (no connect/disconnect or status) with reload, edit, and delete', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    let host = await temporary.start()

    // Connection endpoint is removed; read-only Pi-imported server edits/deletes remain rejected.
    await json(host, '/mcp/connection', { status: 404, body: { name: 'installed_files', enabled: true } })
    await json(host, '/mcp/installed_files', { status: 403 })
    await json(host, '/mcp/installed_files/update', { status: 403, body: { transport: 'http', url: 'https://example.com', headers: {} } })
    await json(host, '/mcp/installed_files/remove', { status: 403, body: {} })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    await page.getByRole('tab', { name: 'MCP servers', exact: true }).click()

    const piCard = page.locator('.mcp-card').filter({ has: page.getByRole('heading', { name: 'installed_files', exact: true }) })
    await piCard.waitFor()
    assert.equal(await piCard.getByRole('button', { name: 'Edit installed_files' }).count(), 0)
    assert.equal(await piCard.getByRole('button', { name: 'Delete installed_files' }).count(), 0)

    // Pure catalog: no connect/disconnect buttons, no status pills, static source & scope shown.
    assert.equal(await page.getByRole('button', { name: /^(Connect|Disconnect|Disable)$/i }).count(), 0)
    assert.equal(await page.locator('.mcp-status-pill').count(), 0)
    await piCard.getByText('Pi configuration', { exact: true }).waitFor()
    await piCard.getByText('Global', { exact: true }).waitFor()

    // Reload re-discovers new entries added to mcp.json without affecting runtime mounting.
    await writeFile(temporary.mcpConfig, JSON.stringify({
      mcpServers: {
        installed_files: {
          command: process.execPath,
          args: [temporary.mcpScript, join(temporary.paths[0], 'example.txt')],
        },
        reloaded_pi_server: {
          command: process.execPath,
          args: [temporary.mcpScript, join(temporary.paths[1], 'other.txt')],
        },
      },
    }))
    await page.getByRole('button', { name: 'Reload', exact: true }).click()
    const reloadedCard = page.locator('.mcp-card').filter({ has: page.getByRole('heading', { name: 'reloaded_pi_server', exact: true }) })
    await reloadedCard.waitFor()

    // Add stdio server with secret env and http server with secret header
    await page.getByRole('button', { name: 'Add server', exact: true }).click()
    let dialog = page.getByRole('dialog', { name: 'Add MCP server' })
    await dialog.getByRole('tab', { name: 'Manual setup' }).click()
    await dialog.getByLabel('Name').fill('ui_stdio')
    await dialog.getByLabel('Command').fill(process.execPath)
    await dialog.getByLabel('Arguments').fill(temporary.mcpScript + '\n' + join(temporary.paths[0], 'example.txt'))
    await dialog.locator('details.surface-disclosure summary').filter({ hasText: 'Environment variables' }).click()
    await dialog.getByLabel('Environment variables').fill('{"API_SECRET":"supersecret"}')
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })

    await page.getByRole('button', { name: 'Add server', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Add MCP server' })
    await dialog.getByRole('tab', { name: 'Manual setup' }).click()
    await dialog.getByLabel('Name').fill('ui_http')
    await chooseOption(dialog.getByRole('combobox', { name: 'Transport' }), 'http')
    await dialog.getByLabel('URL').fill('https://example.com/mcp')
    await dialog.locator('details.surface-disclosure summary').filter({ hasText: 'HTTP headers' }).click()
    await dialog.getByLabel('Headers').fill('{"Authorization":"Bearer tok123"}')
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })

    const stdioCard = page.locator('.mcp-card').filter({ has: page.getByRole('heading', { name: 'ui_stdio', exact: true }) })
    await stdioCard.waitFor()
    assert.equal(await stdioCard.getByRole('button', { name: /^(Connect|Disconnect)$/i }).count(), 0)
    assert.equal(await stdioCard.locator('.mcp-status-pill').count(), 0)

    // Check narrow layout and destructive-trigger button styling
    const deleteBtn = stdioCard.getByRole('button', { name: 'Delete ui_stdio', exact: true })
    assert.equal(await deleteBtn.evaluate(el => el.classList.contains('destructive-trigger')), true)
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await stdioCard.evaluate(el => el.scrollWidth <= el.clientWidth), true)
    await page.setViewportSize({ width: 1280, height: 800 })

    // Edit stdio server: secret env must not be returned in plaintext, and leaving blank preserves it
    await stdioCard.getByRole('button', { name: 'Edit ui_stdio', exact: true }).click()
    const editStdio = page.getByRole('dialog', { name: 'Edit ui_stdio' })
    assert.equal(await editStdio.getByLabel('Name').isDisabled(), true)
    assert.equal(await editStdio.getByLabel('Environment variables', { exact: true }).inputValue(), '')
    assert.match(await editStdio.getByLabel('Environment variables', { exact: true }).getAttribute('placeholder'), /API_SECRET/)
    await editStdio.getByLabel('Arguments').fill(temporary.mcpScript + '\n' + join(temporary.paths[1], 'other.txt'))
    await editStdio.getByRole('button', { name: 'Save', exact: true }).click()
    await editStdio.waitFor({ state: 'hidden' })

    // Edit http server and clear headers
    const httpCard = page.locator('.mcp-card').filter({ has: page.getByRole('heading', { name: 'ui_http', exact: true }) })
    await httpCard.getByRole('button', { name: 'Edit ui_http', exact: true }).click()
    const editHttp = page.getByRole('dialog', { name: 'Edit ui_http' })
    assert.equal(await editHttp.getByLabel('Headers', { exact: true }).inputValue(), '')
    assert.match(await editHttp.getByLabel('Headers', { exact: true }).getAttribute('placeholder'), /Authorization/)
    await editHttp.getByLabel('URL').fill('https://example.com/v2')
    await editHttp.getByRole('checkbox', { name: 'Clear existing headers' }).check()
    await editHttp.getByRole('button', { name: 'Save', exact: true }).click()
    await editHttp.waitFor({ state: 'hidden' })

    // Delete stdio server (cancel once, then confirm; verify dialog has no residual connection wording)
    await deleteBtn.click()
    const confirmDelete = page.getByRole('dialog', { name: 'Delete ui_stdio' })
    assert.doesNotMatch(await confirmDelete.textContent(), /active connection/i)
    await confirmDelete.getByRole('button', { name: 'Cancel', exact: true }).click()
    await confirmDelete.waitFor({ state: 'hidden' })
    await deleteBtn.click()
    await confirmDelete.getByRole('button', { name: 'Delete', exact: true }).click()
    await confirmDelete.waitFor({ state: 'hidden' })
    await stdioCard.waitFor({ state: 'detached' })

    // Verify persistence across Host restart
    await browser.close()
    browser = undefined
    await host.stop()
    const prefs = JSON.parse(await readFile(join(temporary.data, 'preferences.json'), 'utf8'))
    assert.equal(prefs.mcp.ui_stdio, undefined)
    assert.equal(prefs.mcp.ui_http.url, 'https://example.com/v2')
    assert.deepEqual(prefs.mcp.ui_http.headers, {})
    host = await temporary.start()
    const listAfterRestart = await json(host, '/mcp')
    assert.equal(listAfterRestart.servers.some(item => item.name === 'ui_stdio'), false)
    assert.equal(listAfterRestart.servers.some(item => item.name === 'ui_http'), true)
    assert.equal(listAfterRestart.servers.some(item => item.name === 'reloaded_pi_server'), true)
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
