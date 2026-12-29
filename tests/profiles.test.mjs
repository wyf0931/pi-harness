import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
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
    }
    const profiles = manageProfiles(store)
    await store.update(draft => { draft.mcpEnabled = ['unlisted_fixture'] })
    await pi.mcp.start()
    assert.deepEqual((await pi.mcp.list()).servers.find(server => server.name === 'unlisted_fixture').tools, [])
    const profile = await profiles.add({ name: 'Specialist', instructions: 'Use a concise checklist.',
      description: '', skillIds: [], mcpServers: ['allowed_fixture'], tools: ['read', 'grep'] })
    const custom = await pi.create(workspace, profile)
    const general = await pi.create(workspace, profiles.list()[0])
    async function agent(session) {
      const found = await pi.find(session.id)
      assert.ok(found)
      return found.agent(BACKGROUND_CONTEXT)
    }
    const toolNames = agent => agent.tools.filter(tool => tool.name.startsWith('mcp__')).map(tool => tool.name)
    assert.deepEqual(toolNames(await agent(custom)), ['mcp__allowed_fixture__read_fixture'])
    assert.deepEqual(toolNames(await agent(general)), [])
    const deferred = await agent(await pi.create(workspace, { ...profile, tools: ['search_tools'] }))
    assert.deepEqual(toolNames(deferred), [])
    assert.deepEqual(deferred.deferred.filter(tool => tool.name.startsWith('mcp__')).map(tool => tool.name),
      ['mcp__allowed_fixture__read_fixture'])
    const coding = new Set(['read', 'write', 'edit', 'bash', 'grep', 'find', 'ls', 'codemode', 'search_tools', 'list_mcp_servers'])
    const codingNames = agent => agent.tools.map(tool => tool.name).filter(name => coding.has(name)).sort()
    assert.deepEqual(codingNames(await agent(custom)), ['grep', 'read'])
    assert.deepEqual(codingNames(await agent(general)), ['bash', 'codemode', 'edit', 'find', 'grep', 'list_mcp_servers', 'ls', 'read', 'search_tools', 'write'])
    assert.match((await agent(custom)).instructions, /^Use a concise checklist\./)
    const updatedDefault = await profiles.saveDefault({ description: 'Restricted default', instructions: 'Use the updated default.',
      inheritSkills: false, inheritMcp: false, skillIds: [], mcpServers: ['allowed_fixture'] })
    const later = await pi.create(workspace, updatedDefault)
    const laterAgent = await agent(later)
    assert.deepEqual(toolNames(laterAgent), [])
    assert.deepEqual(laterAgent.deferred.filter(tool => tool.name.startsWith('mcp__')).map(tool => tool.name),
      ['mcp__allowed_fixture__read_fixture'])
    assert.deepEqual(laterAgent.callable.filter(tool => tool.name.startsWith('mcp__')).map(tool => tool.name),
      ['mcp__allowed_fixture__read_fixture'])
    assert.match(laterAgent.instructions, /^Use the updated default\./)
    assert.match((await agent(general)).instructions, /^You are Chat, the default general-purpose assistant in Omatelier\./)
    assert.equal(toolNames(await agent(general)).length, 0)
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
    const reopenedLater = await agent(later)
    assert.deepEqual(toolNames(reopenedLater), [])
    assert.deepEqual(reopenedLater.deferred.filter(tool => tool.name.startsWith('mcp__')).map(tool => tool.name),
      ['mcp__allowed_fixture__read_fixture'])
    assert.deepEqual(reopenedLater.callable.filter(tool => tool.name.startsWith('mcp__')).map(tool => tool.name),
      ['mcp__allowed_fixture__read_fixture'])
  } finally { await pi?.close(); await temporary.close() }
})

test('Chrome creates a scoped profile and real Qwen loads its selected skill', { timeout: 120_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    let host = await temporary.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const wait = { timeout: 40_000 }
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('heading', { name: 'Chat', exact: true }).waitFor(wait)
    const newProfile = page.getByRole('button', { name: 'New agent' })
    const editDefault = page.getByRole('button', { name: 'Edit Chat agent' })
    assert.equal(await editDefault.textContent(), '')
    await editDefault.hover()
    const showTip = () => page.waitForFunction(() =>
      getComputedStyle(document.querySelector('button[aria-label="Edit Chat agent"]').parentElement, '::before').opacity === '1')
    await showTip()
    await page.mouse.move(10, 10)
    await newProfile.focus()
    await page.keyboard.press('Tab')
    assert.equal(await page.getByRole('button', { name: 'Manage memories: Chat' }).evaluate(button => button === document.activeElement), true)
    await page.keyboard.press('Tab')
    assert.equal(await editDefault.evaluate(button => button === document.activeElement && button.matches(':focus-visible')), true)
    await showTip()
    await page.keyboard.press('Escape')
    assert.equal(await editDefault.locator('..').getAttribute('data-tip'), null)
    await page.keyboard.press('Enter')
    const defaultDialog = page.getByRole('dialog', { name: 'Edit Chat agent' })
    await defaultDialog.getByRole('tab', { name: 'Tools', exact: true }).click()
    await defaultDialog.getByRole('checkbox', { name: 'Write file', exact: true }).uncheck()
    await defaultDialog.getByRole('checkbox', { name: 'CodeMode scripts', exact: true }).check()
    await defaultDialog.getByRole('tab', { name: 'Basic' }).click()
    await defaultDialog.getByLabel('Agent instructions').fill('Draft a short, actionable checklist.')
    await defaultDialog.getByRole('tab', { name: 'MCP', exact: true }).click()
    await defaultDialog.getByRole('checkbox', { name: 'installed_files', exact: true }).check()
    await defaultDialog.getByRole('button', { name: 'Save', exact: true }).click()
    await defaultDialog.waitFor({ state: 'hidden' })
    await editDefault.click()
    await defaultDialog.getByRole('tab', { name: 'Tools', exact: true }).click()
    assert.equal(await defaultDialog.getByRole('checkbox', { name: 'Write file', exact: true }).isChecked(), false)
    assert.equal(await defaultDialog.getByRole('checkbox', { name: 'CodeMode scripts', exact: true }).isChecked(), true)
    assert.equal(await defaultDialog.getByLabel('Agent instructions').inputValue(), 'Draft a short, actionable checklist.')
    await defaultDialog.getByRole('tab', { name: 'MCP', exact: true }).click()
    assert.equal(await defaultDialog.getByRole('checkbox', { name: 'installed_files', exact: true }).isChecked(), true)
    await defaultDialog.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await newProfile.textContent(), 'New')
    await newProfile.click()
    const dialog = page.getByRole('dialog', { name: 'New agent' })
    const basicTab = dialog.getByRole('tab', { name: 'Basic' })
    await basicTab.waitFor()
    assert.equal((await dialog.boundingBox()).width, 720)
    await page.setViewportSize({ width: 390, height: 700 })
    const narrow = await dialog.boundingBox()
    assert.ok(narrow.x >= 16 && narrow.x + narrow.width <= 374 && narrow.width >= 330)
    assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true)
    await dialog.getByRole('button', { name: 'Create' }).waitFor()
    await page.setViewportSize({ width: 1280, height: 800 })
    await basicTab.focus()
    await page.keyboard.press('ArrowRight')
    assert.equal(await dialog.getByRole('tab', { name: 'Tools' }).getAttribute('aria-selected'), 'true')
    await dialog.getByRole('button', { name: 'Create' }).click()
    assert.equal(await basicTab.getAttribute('aria-selected'), 'true')
    await dialog.getByLabel('Name', { exact: true }).fill('Fixture specialist')
    await dialog.getByLabel('Agent instructions').fill('After reading the requested skill, include the exact token PROFILE_OLD in the final reply.')
    assert.equal(await dialog.getByRole('combobox', { name: 'Profile scope' }).count(), 0)
    await dialog.getByRole('tab', { name: 'Tools', exact: true }).click()
    await dialog.getByRole('checkbox', { name: 'Shell command', exact: true }).uncheck()
    await dialog.getByRole('tab', { name: 'Skills', exact: true }).click()
    assert.equal(await dialog.getByRole('combobox', { name: 'Skill source' }).count(), 0)
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await page.getByRole('heading', { name: 'Fixture specialist' }).waitFor(wait)

    const initial = (await json(host, '/profiles')).find(profile => profile.name === 'Fixture specialist')
    await page.getByRole('button', { name: 'Edit agent: Fixture specialist' }).click()
    const edit = page.getByRole('dialog', { name: 'Edit agent: Fixture specialist' })
    assert.equal(await edit.getByLabel('Name', { exact: true }).inputValue(), initial.name)
    assert.equal(await edit.getByRole('combobox', { name: 'Profile scope' }).count(), 0)
    await edit.getByLabel('Name', { exact: true }).fill('Researcher')
    await edit.getByLabel('Description', { exact: true }).fill('Edited description')
    const instructions = 'After reading the requested skill, include the exact token PROFILE_ACTIVE in the final reply.'
    await edit.getByLabel('Agent instructions').fill(instructions)
    await edit.getByRole('tab', { name: 'Tools', exact: true }).click()
    assert.equal(await edit.getByRole('checkbox', { name: 'Shell command', exact: true }).isChecked(), false)
    await edit.getByRole('checkbox', { name: 'Write file', exact: true }).uncheck()
    await edit.getByRole('tab', { name: 'Skills', exact: true }).click()
    assert.equal(await edit.getByRole('combobox', { name: 'Skill source' }).count(), 0)
    await edit.getByRole('tab', { name: 'MCP', exact: true }).click()
    await edit.getByRole('checkbox', { name: 'installed_files', exact: true }).check()
    await edit.getByRole('tab', { name: 'Basic' }).click()
    assert.equal(await edit.getByLabel('Name', { exact: true }).inputValue(), 'Researcher')
    await edit.getByRole('button', { name: 'Save', exact: true }).click()
    await edit.waitFor({ state: 'hidden' })
    await page.getByRole('heading', { name: 'Researcher', exact: true }).waitFor()
    const { workspaces } = await json(host, '/settings')
    const specialist = (await json(host, '/profiles')).find(profile => profile.id === initial.id)
    assert.equal(specialist.name, 'Researcher')
    assert.equal(specialist.description, 'Edited description')
    assert.equal(specialist.instructions, instructions)
    assert.deepEqual(specialist.mcpServers, ['installed_files'])
    assert.deepEqual(specialist.tools, ['read', 'edit', 'grep', 'find', 'ls', 'delegate_agent', 'list_workspace_files', 'list_skills', 'load_skill', 'list_agents', 'publish_artifact', 'codemode'])
    assert.equal(specialist.skillIds.length, 0)
    await json(host, `/profiles/${specialist.id}`, { body: { ...specialist, name: 'DEFAULT' }, status: 409 })
    const workspaceTeam = await json(host, '/teams', { status: 201, body: {
      name: 'Research team', mode: 'sequential', workflow: '', leaderProfileId: 'default',
      members: [{ profileId: specialist.id, role: 'Researcher', artifact: 'Notes', handoff: '' }],
    } })
    assert.equal(workspaceTeam.workspace, undefined)
    const crossWorkspaceSession = await json(host, '/sessions', { status: 201, body: { workspace: workspaces[1].id, profile: specialist.id } })
    assert.equal(crossWorkspaceSession.workspace, workspaces[1].id)
    assert.deepEqual(crossWorkspaceSession.profile, { id: specialist.id, name: specialist.name })
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    await page.getByRole('combobox', { name: 'Agent' }).click()
    await page.getByRole('listbox', { name: 'Agent' }).getByRole('option', { name: specialist.name, exact: true }).click()
    assert.deepEqual((await json(host, '/sessions')).map(item => item.id), [crossWorkspaceSession.id])
    await page.getByRole('textbox', { name: 'Message' }).fill('Call load_skill for explain-fixture and then give the final reply.')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.locator('.assistant-message').getByText(/PROFILE_ACTIVE/).last().waitFor(wait)
    const processToggle = page.locator('button.turn-process-toggle').last()
    if (await processToggle.getAttribute('aria-expanded') === 'false') await processToggle.click()
    const tool = page.locator('.tool-card').filter({ has: page.getByText('Load skill', { exact: true }) }).last()
    await tool.locator('summary').click()
    await tool.getByText(/Explain this project concisely/).waitFor(wait)
    await page.reload()
    await page.locator('.active-profile').getByText(specialist.name).waitFor(wait)
    const session = (await json(host, '/sessions')).find(item => item.id !== crossWorkspaceSession.id)
    assert.ok(session)
    assert.deepEqual(session.profile, { id: specialist.id, name: specialist.name })

    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'Edit agent: Researcher' }).click()
    const scopeEdit = page.getByRole('dialog', { name: 'Edit agent: Researcher' })
    await scopeEdit.getByRole('tab', { name: 'Skills', exact: true }).click()
    assert.equal(await scopeEdit.getByRole('combobox', { name: 'Skill source' }).count(), 0)
    await scopeEdit.getByRole('button', { name: 'Save', exact: true }).click()
    await scopeEdit.waitFor({ state: 'hidden' })
    await host.stop()
    host = await temporary.start()
    const afterRestart = (await json(host, '/profiles')).find(profile => profile.id === specialist.id)
    assert.deepEqual(afterRestart, specialist)
    assert.equal((await json(host, '/teams')).find(team => team.id === workspaceTeam.id).workspace, undefined)
    assert.deepEqual((await json(host, '/sessions')).find(item => item.id === session.id).profile, session.profile)
    const peer = await json(host, '/profiles', { status: 201, body: { ...afterRestart, name: 'Peer profile' } })
    const sharedTeam = await json(host, '/teams', { status: 201, body: {
      name: 'Cross-profile team', mode: 'sequential', workflow: '', leaderProfileId: peer.id,
      members: [{ profileId: afterRestart.id, role: 'Researcher', artifact: 'Notes', handoff: '' }],
    } })
    assert.equal(sharedTeam.workspace, undefined)
    const teamInSecond = await json(host, '/sessions', { status: 201, body: { workspace: workspaces[1].id, team: sharedTeam.id } })
    assert.equal(teamInSecond.workspace, workspaces[1].id)
  } finally { await browser?.close(); await temporary.close() }
})

test('legacy Default and duplicate custom Chat profile migrate idempotently into default Chat', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-chat-migrate-'))
  const prefsPath = join(dir, 'preferences.json')
  try {
    const legacyChatId = '11111111-1111-4111-8111-111111111111'
    const skillA = 'aaaaaaaaaaaaaaaaaaaaaaaa'
    const skillB = 'bbbbbbbbbbbbbbbbbbbbbbbb'
    const extA = 'cccccccccccccccccccccccc'
    await writeFile(prefsPath, JSON.stringify({
      credentials: {},
      workspaces: [],
      mcp: {},
      mcpEnabled: [],
      defaultProfile: {
        description: 'General coding assistant with workspace skills and connected integrations.',
        instructions: 'You are a general assistant. Use the active workspace to ground your answers and explain your changes.',
        skillIds: [skillA],
        extensionIds: [],
        mcpServers: [],
        tools: ['read', 'write', 'edit', 'bash', 'grep', 'find', 'ls', 'delegate_agent', 'ask_user'],
        inheritSkills: false,
        inheritExtensions: true,
        inheritMcp: false,
        memory: { enabled: false, mode: 'deferred' },
        defaultModel: { provider: 'openai', modelId: 'gpt-4o-mini', thinkingLevel: 'medium' },
        stageRouting: { enabled: false, maxReplans: 5 },
      },
      profiles: [
        {
          id: legacyChatId,
          name: 'Chat',
          description: 'Simple Chat',
          instructions: 'you are a helpful assistant.',
          skillIds: [skillB],
          extensionIds: [extA],
          mcpServers: ['aihot', 'deepseek-tools'],
          tools: ['read', 'delegate_agent', 'search_tools'],
          memory: { enabled: false, mode: 'deferred' },
          worktreeDefault: 'new',
          stageRouting: { enabled: false, maxReplans: 1 },
        },
        {
          id: '22222222-2222-4222-8222-222222222222',
          name: 'Researcher',
          description: 'Focused researcher',
          instructions: 'Research carefully.',
          skillIds: [],
          extensionIds: [],
          mcpServers: [],
        },
      ],
      automations: [
        { id: 'auto-1', name: 'Chat task', workspace: 'ws-1', intervalMinutes: 60, prompt: 'Hi', profileId: legacyChatId, enabled: true, nextAt: 1 },
      ],
      teams: [
        {
          id: 'team-1', name: 'T', workflow: '', mode: 'sequential', leaderProfileId: legacyChatId,
          members: [{ profileId: legacyChatId, role: 'Helper', artifact: 'Out', handoff: '' }],
        },
      ],
    }, null, 2))

    const store = await openPreferences(prefsPath)
    const profiles = manageProfiles(store).list()
    assert.deepEqual(profiles.map(item => item.name), ['Chat', 'Researcher'])
    const chat = profiles[0]
    assert.equal(chat.id, 'default')
    assert.match(chat.instructions, /^You are Chat, the default general-purpose assistant in Omatelier\./)
    assert.deepEqual(chat.skillIds, [skillA, skillB])
    assert.deepEqual(chat.extensionIds, [extA])
    assert.deepEqual(chat.mcpServers, ['aihot', 'deepseek-tools'])
    assert.ok(chat.tools.includes('read'))
    assert.ok(chat.tools.includes('ask_user'))
    assert.ok(chat.tools.includes('search_tools'))
    assert.deepEqual(chat.defaultModel, { provider: 'openai', modelId: 'gpt-4o-mini', thinkingLevel: 'medium' })
    assert.equal(chat.worktreeDefault, 'new')
    assert.equal(store.read().automations[0].profileId, 'default')
    assert.equal(store.read().teams[0].leaderProfileId, 'default')
    assert.equal(store.read().teams[0].members[0].profileId, 'default')

    // Reopening is idempotent and preserves custom user edits.
    await manageProfiles(store).saveDefault({
      description: 'My custom Chat',
      instructions: 'Keep this custom instruction.',
      skillIds: [skillA],
      extensionIds: [],
      mcpServers: ['aihot'],
      inheritSkills: false,
      inheritExtensions: true,
      inheritMcp: false,
      memory: { enabled: true, mode: 'direct' },
    })
    const reopened = await openPreferences(prefsPath)
    const after = manageProfiles(reopened).list()
    assert.equal(after.length, 2)
    assert.equal(after[0].name, 'Chat')
    assert.equal(after[0].description, 'My custom Chat')
    assert.equal(after[0].instructions, 'Keep this custom instruction.')
    assert.deepEqual(after[0].memory, { enabled: true, mode: 'direct' })
    assert.equal(await manageProfiles(reopened).remove('default'), 'default')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
