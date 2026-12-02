import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { chromium } from 'playwright-core'
import { manageProfiles } from '../apps/server/profiles.ts'
import { listSkills } from '../apps/server/skills.ts'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('Pi Durable binds MCP allowlists and profile instructions across restart', async () => {
  const temporary = await fixture()
  let pi
  try {
    await mkdir(temporary.data)
    const store = await openPreferences(join(temporary.data, 'preferences.json'))
    const manager = await configureModels(store)
    const workspace = { id: 'workspace-one', label: 'Workspace one', path: temporary.paths[0] }
    const open = () => openPi(join(temporary.data, 'sessions.sqlite'), () => [workspace], true, manager, store, listSkills)
    pi = await open()
    for (const name of ['allowed_fixture', 'unlisted_fixture']) {
      assert.equal(await pi.mcp.add({ name, command: process.execPath,
        args: [temporary.mcpScript, join(workspace.path, 'example.txt')] }), true)
      assert.equal(await pi.mcp.setEnabled(name, true), true)
    }
    const profile = { id: 'specialist', name: 'Specialist', instructions: 'Use a concise checklist.',
      description: '', workspace: workspace.id, skillIds: [], mcpServers: ['allowed_fixture'], tools: ['read', 'grep'] }
    const custom = await pi.create(workspace, profile)
    const profiles = manageProfiles(store)
    const general = await pi.create(workspace, profiles.list()[0])
    async function agent(session) {
      const found = await pi.find(session.id)
      assert.ok(found)
      return found.agent(BACKGROUND_CONTEXT)
    }
    const toolNames = agent => agent.tools.filter(tool => tool.name.startsWith('mcp__')).map(tool => tool.name)
    assert.deepEqual(toolNames(await agent(custom)), ['mcp__allowed_fixture__read_fixture'])
    assert.deepEqual(toolNames(await agent(general)).sort(),
      ['mcp__allowed_fixture__read_fixture', 'mcp__unlisted_fixture__read_fixture'])
    const coding = new Set(['read', 'write', 'edit', 'bash', 'grep', 'find', 'ls', 'codemode', 'tool_search'])
    const codingNames = agent => agent.tools.map(tool => tool.name).filter(name => coding.has(name)).sort()
    assert.deepEqual(codingNames(await agent(custom)), ['grep', 'read'])
    assert.deepEqual(codingNames(await agent(general)), ['bash', 'edit', 'find', 'grep', 'ls', 'read', 'write'])
    assert.match((await agent(custom)).instructions, /^Use a concise checklist\./)
    const updatedDefault = await profiles.saveDefault({ description: 'Restricted default', instructions: 'Use the updated default.',
      inheritSkills: false, inheritMcp: false, skillIds: [], mcpServers: ['allowed_fixture'] })
    const later = await pi.create(workspace, updatedDefault)
    assert.deepEqual(toolNames(await agent(later)), ['mcp__allowed_fixture__read_fixture'])
    assert.match((await agent(later)).instructions, /^Use the updated default\./)
    assert.match((await agent(general)).instructions, /^You are a coding assistant\./)
    assert.equal(toolNames(await agent(general)).length, 2)
    await pi.close()
    pi = await open()
    await pi.mcp.start()
    const restarted = await agent(custom)
    assert.deepEqual(codingNames(restarted), ['grep', 'read'])
    assert.deepEqual(toolNames(restarted), ['mcp__allowed_fixture__read_fixture'])
    assert.deepEqual(restarted.callable.filter(tool => tool.name.startsWith('mcp__')).map(tool => tool.name),
      ['mcp__allowed_fixture__read_fixture'])
    assert.deepEqual((await pi.list()).find(session => session.id === custom.id).profile, { id: profile.id, name: profile.name })
    const reopened = await openPreferences(join(temporary.data, 'preferences.json'))
    assert.deepEqual(manageProfiles(reopened).list()[0], updatedDefault)
    assert.deepEqual(toolNames(await agent(later)), ['mcp__allowed_fixture__read_fixture'])
  } finally { await pi?.close(); await temporary.close() }
})

test('Chrome creates a scoped profile and real Qwen loads its selected skill', { timeout: 120_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const wait = { timeout: 40_000 }
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Profiles', exact: true }).click()
    await page.getByRole('heading', { name: 'Default', exact: true }).waitFor(wait)
    const newProfile = page.getByRole('button', { name: 'New profile' })
    const editDefault = page.getByRole('button', { name: 'Edit Default profile' })
    assert.equal(await editDefault.textContent(), '')
    await editDefault.hover()
    const showTip = () => page.waitForFunction(() =>
      getComputedStyle(document.querySelector('button[aria-label="Edit Default profile"]').parentElement, '::before').opacity === '1')
    await showTip()
    await page.mouse.move(10, 10)
    await newProfile.focus()
    await page.keyboard.press('Tab')
    assert.equal(await editDefault.evaluate(button => button === document.activeElement && button.matches(':focus-visible')), true)
    await showTip()
    await page.keyboard.press('Escape')
    assert.equal(await editDefault.locator('..').getAttribute('data-tip'), null)
    await page.keyboard.press('Enter')
    const defaultDialog = page.getByRole('dialog', { name: 'Edit Default profile' })
    await defaultDialog.getByText('Tools', { exact: true }).click()
    await defaultDialog.getByRole('checkbox', { name: 'write', exact: true }).uncheck()
    await defaultDialog.getByRole('checkbox', { name: 'codemode', exact: true }).check()
    await defaultDialog.getByLabel('Agent instructions').fill('Draft a short, actionable checklist.')
    await defaultDialog.getByText('MCP servers', { exact: true }).click()
    await defaultDialog.getByRole('checkbox', { name: 'Use all connected MCP servers' }).uncheck()
    await defaultDialog.getByRole('checkbox', { name: 'installed_files', exact: true }).check()
    await defaultDialog.getByRole('button', { name: 'Save', exact: true }).click()
    await defaultDialog.waitFor({ state: 'hidden' })
    await editDefault.click()
    await defaultDialog.getByText('Tools', { exact: true }).click()
    assert.equal(await defaultDialog.getByRole('checkbox', { name: 'write', exact: true }).isChecked(), false)
    assert.equal(await defaultDialog.getByRole('checkbox', { name: 'codemode', exact: true }).isChecked(), true)
    assert.equal(await defaultDialog.getByLabel('Agent instructions').inputValue(), 'Draft a short, actionable checklist.')
    await defaultDialog.getByText('MCP servers', { exact: true }).click()
    assert.equal(await defaultDialog.getByRole('checkbox', { name: 'installed_files', exact: true }).isChecked(), true)
    await defaultDialog.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await newProfile.textContent(), 'New')
    await newProfile.click()
    const dialog = page.getByRole('dialog', { name: 'New profile' })
    await dialog.getByLabel('Name', { exact: true }).fill('Fixture specialist')
    await dialog.getByLabel('Agent instructions').fill('After reading the requested skill, include the exact token PROFILE_ACTIVE in the final reply.')
    await dialog.getByRole('combobox', { name: 'Profile scope' }).selectOption({ label: 'workspace-one' })
    await dialog.getByText('Tools', { exact: true }).click()
    await dialog.getByRole('checkbox', { name: 'bash', exact: true }).uncheck()
    await dialog.getByText('Skills', { exact: true }).click()
    await dialog.getByRole('checkbox', { name: 'explain-fixture', exact: true }).check()
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await page.getByRole('heading', { name: 'Fixture specialist' }).waitFor(wait)

    await page.getByRole('button', { name: 'Edit tools for Fixture specialist' }).click()
    const toolsDialog = page.getByRole('dialog', { name: 'Edit tools for Fixture specialist' })
    assert.equal(await toolsDialog.getByRole('checkbox', { name: 'bash', exact: true }).isChecked(), false)
    await toolsDialog.getByRole('checkbox', { name: 'write', exact: true }).uncheck()
    await toolsDialog.getByRole('button', { name: 'Save', exact: true }).click()
    await toolsDialog.waitFor({ state: 'hidden' })
    const { workspaces } = await json(host, '/settings')
    const profiles = await json(host, '/profiles')
    const specialist = profiles.find(profile => profile.name === 'Fixture specialist')
    assert.deepEqual(specialist.tools, ['read', 'edit', 'grep', 'find', 'ls'])
    await json(host, '/sessions', { body: { workspace: workspaces[1].id, profile: specialist.id }, status: 400 })
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    await page.getByRole('combobox', { name: 'Agent profile' }).selectOption({ label: specialist.name })
    assert.deepEqual(await json(host, '/sessions'), [])
    await page.getByRole('textbox', { name: 'Message' }).fill('Call load_skill for explain-fixture and then give the final reply.')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.locator('.assistant-message').getByText(/PROFILE_ACTIVE/).last().waitFor(wait)
    const tool = page.locator('.tool-card').filter({ has: page.getByText('load_skill', { exact: true }) }).last()
    await tool.locator('summary').click()
    await tool.getByText(/Explain this project concisely/).waitFor(wait)
    await page.reload()
    await page.locator('.active-profile').getByText(specialist.name).waitFor(wait)
    const [session] = await json(host, '/sessions')
    assert.deepEqual(session.profile, { id: specialist.id, name: specialist.name })
  } finally { await browser?.close(); await temporary.close() }
})
