import { strict as assert } from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { chromium } from 'playwright-core'
import { manageProfiles } from '../apps/server/profiles.ts'
import { listSkills } from '../apps/server/skills.ts'
import { manageTeams } from '../apps/server/teams.ts'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { migratePreferences, openPreferences } from '../packages/pi-adapter/preferences.ts'
import { DEFAULT_SKILL_DISCOVERY } from '../packages/protocol/index.ts'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('Profile reuse across isolated workspaces enforces skill and file boundaries', async () => {
  const temporary = await fixture()
  let pi
  try {
    await mkdir(temporary.data, { recursive: true })
    const userSkillsDir = join(temporary.projects, 'user-skills')
    await mkdir(userSkillsDir, { recursive: true })
    await writeFile(join(userSkillsDir, 'user-helper.md'), '---\nname: user-helper\ndescription: User skill\n---\nUSER_SKILL_BODY')
    await writeFile(join(userSkillsDir, 'unselected-user.md'), '---\nname: unselected-user\ndescription: Unselected user skill\n---\nUNSELECTED_USER_BODY')
    await writeFile(join(userSkillsDir, 'shadowed-user.md'), '---\nname: shadowed-user\ndescription: User shadowed\n---\nUSER_SHADOWED_BODY')

    await mkdir(join(temporary.paths[0], '.pi', 'skills', 'shared-name'), { recursive: true })
    await writeFile(join(temporary.paths[0], '.pi', 'skills', 'shared-name', 'SKILL.md'),
      '---\nname: shared-name\ndescription: WS1 shared\n---\nWS1_SHARED_BODY')

    await mkdir(join(temporary.paths[1], '.pi', 'skills', 'ws2-only'), { recursive: true })
    await writeFile(join(temporary.paths[1], '.pi', 'skills', 'ws2-only', 'SKILL.md'),
      '---\nname: ws2-only\ndescription: WS2 only\n---\nWS2_ONLY_BODY')
    await mkdir(join(temporary.paths[1], '.pi', 'skills', 'shared-name'), { recursive: true })
    await writeFile(join(temporary.paths[1], '.pi', 'skills', 'shared-name', 'SKILL.md'),
      '---\nname: shared-name\ndescription: WS2 shared\n---\nWS2_SHARED_BODY')
    await mkdir(join(temporary.paths[1], '.pi', 'skills', 'shadowed-user'), { recursive: true })
    await writeFile(join(temporary.paths[1], '.pi', 'skills', 'shadowed-user', 'SKILL.md'),
      '---\nname: shadowed-user\ndescription: WS2 shadow\n---\nWS2_SHADOW_BODY')

    const policy = { ...DEFAULT_SKILL_DISCOVERY, includePiHome: false, userPaths: [userSkillsDir] }
    const store = await openPreferences(join(temporary.data, 'preferences.json'))
    const manager = await configureModels(store)
    const ws1 = { id: 'workspace-one', label: 'Workspace one', path: temporary.paths[0] }
    const ws2 = { id: 'workspace-two', label: 'Workspace two', path: temporary.paths[1] }
    pi = await openPi(join(temporary.data, 'sessions.sqlite'), () => [ws1, ws2], true, manager, store,
      workspace => listSkills(workspace, policy))

    await pi.mcp.add({ name: 'allowed_fixture', command: process.execPath,
      args: [temporary.mcpScript, join(ws1.path, 'example.txt')] })
    await pi.mcp.setEnabled('allowed_fixture', true)

    const userSkills = await listSkills(undefined, policy)
    const userHelper = userSkills.find(item => item.name === 'user-helper')
    const unselectedUser = userSkills.find(item => item.name === 'unselected-user')
    const shadowedUser = userSkills.find(item => item.name === 'shadowed-user')
    assert.ok(userHelper && unselectedUser && shadowedUser)

    const profiles = manageProfiles(store)
    const profile = await profiles.add({
      name: 'Cross-workspace specialist',
      description: 'Reusable across workspaces',
      instructions: 'Stay inside the active session workspace.',
      skillIds: [userHelper.id, shadowedUser.id],
      mcpServers: ['allowed_fixture'],
      tools: ['read', 'write'],
    })
    assert.ok(profile)

    const s1 = await pi.create(ws1, profile)
    const s2 = await pi.create(ws2, profile)
    const runTool = async (sessionId, name, input = {}) => {
      const conv = await pi.find(sessionId)
      assert.ok(conv)
      const agent = await conv.agent(BACKGROUND_CONTEXT)
      const tool = agent.callable.find(item => item.name === name)
      assert.ok(tool, `missing tool ${name}`)
      const api = { conversationId: sessionId, agent: async () => agent }
      return { agent, result: await tool.execute(input, api) }
    }

    const files1 = await runTool(s1.id, 'list_workspace_files')
    const files2 = await runTool(s2.id, 'list_workspace_files')
    assert.equal(files1.agent.cwd, ws1.path)
    assert.equal(files2.agent.cwd, ws2.path)
    assert.match(files1.result.output[0].text, /example\.txt/)
    assert.doesNotMatch(files1.result.output[0].text, /other\.txt/)
    assert.match(files2.result.output[0].text, /other\.txt/)
    assert.doesNotMatch(files2.result.output[0].text, /example\.txt/)

    const list1 = await runTool(s1.id, 'list_skills')
    const list2 = await runTool(s2.id, 'list_skills')
    // Selected global skills + active workspace skills auto-discover; unselected global skills stay hidden; workspaces stay isolated.
    assert.match(list1.result.output[0].text, /user-helper/)
    assert.match(list1.result.output[0].text, /explain-fixture/)
    assert.match(list1.result.output[0].text, /shared-name/)
    assert.match(list1.result.output[0].text, /shadowed-user/)
    assert.doesNotMatch(list1.result.output[0].text, /unselected-user/)
    assert.doesNotMatch(list1.result.output[0].text, /ws2-only/)

    assert.match(list2.result.output[0].text, /user-helper/)
    assert.match(list2.result.output[0].text, /ws2-only/)
    assert.match(list2.result.output[0].text, /shared-name/)
    assert.match(list2.result.output[0].text, /shadowed-user/)
    assert.doesNotMatch(list2.result.output[0].text, /explain-fixture/)
    assert.doesNotMatch(list2.result.output[0].text, /unselected-user/)

    const loadWs1Shared = await runTool(s1.id, 'load_skill', { name: 'shared-name' })
    assert.match(loadWs1Shared.result.output[0].text, /WS1_SHARED_BODY/)
    const loadWs2Shared = await runTool(s2.id, 'load_skill', { name: 'shared-name' })
    assert.match(loadWs2Shared.result.output[0].text, /WS2_SHARED_BODY/)
    const loadWs2Shadowed = await runTool(s2.id, 'load_skill', { name: 'shadowed-user' })
    assert.match(loadWs2Shadowed.result.output[0].text, /WS2_SHADOW_BODY/)
    const loadWs1Shadowed = await runTool(s1.id, 'load_skill', { name: 'shadowed-user' })
    assert.match(loadWs1Shadowed.result.output[0].text, /USER_SHADOWED_BODY/)
    const loadUnselected = await runTool(s1.id, 'load_skill', { name: 'unselected-user' })
    assert.equal(loadUnselected.result.isError, true)
    const loadWs2User = await runTool(s2.id, 'load_skill', { name: 'user-helper' })
    assert.match(loadWs2User.result.output[0].text, /USER_SKILL_BODY/)

    const teams = manageTeams(store, profiles.find)
    const teamResult = await teams.add({
      name: 'Cross-workspace team', workflow: '', mode: 'sequential', leaderProfileId: profile.id,
      members: [{ profileId: profile.id, role: 'Worker', artifact: 'Report', handoff: '' }],
    })
    assert.ok(teamResult.team)
    assert.equal('workspace' in teamResult.team, false)
  } finally {
    await pi?.close()
    await temporary.close()
  }
})

test('Legacy scoped preferences migrate idempotently and preserve historical sessions across restarts', async () => {
  const temporary = await fixture()
  try {
    let host = await temporary.start()
    const { workspaces } = await json(host, '/settings')
    const skills1 = await json(host, `/skills?workspace=${workspaces[0].id}`)
    const skill1 = skills1.find(item => item.name === 'explain-fixture')
    assert.ok(skill1)

    const createdProfile = await json(host, '/profiles', { status: 201, body: {
      name: 'Legacy specialist', description: 'Migrated', instructions: 'Keep instructions intact.',
      skillIds: [skill1.id], mcpServers: ['installed_files'], tools: ['read', 'grep'],
    } })
    const createdTeam = await json(host, '/teams', { status: 201, body: {
      name: 'Legacy team', workflow: 'Step by step', mode: 'sequential', leaderProfileId: createdProfile.id,
      members: [{ profileId: createdProfile.id, role: 'Analyst', artifact: 'Summary', handoff: '' }],
    } })
    const s1 = await json(host, '/sessions', { status: 201, body: { workspace: workspaces[0].id, profile: createdProfile.id } })
    const s2 = await json(host, '/sessions', { status: 201, body: { workspace: workspaces[1].id, profile: createdProfile.id } })
    await host.stop()

    const prefsPath = join(temporary.data, 'preferences.json')
    const raw = JSON.parse(await readFile(prefsPath, 'utf8'))
    raw.profiles[0].workspace = workspaces[0].id
    raw.profiles[0].tools = ['read', 'grep', 'tool_search', 'classify']
    raw.profiles.push({
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Orphaned scope',
      description: 'From removed workspace',
      instructions: 'Keep orphan instructions.',
      workspace: 'deleted-workspace-id',
      skillIds: ['aaaaaaaaaaaaaaaaaaaaaaaa'],
      mcpServers: ['missing_mcp'],
      tools: ['read', 'tool_search'],
    })
    raw.teams[0].workspace = workspaces[0].id
    await writeFile(prefsPath, JSON.stringify(raw, null, 2))

    host = await temporary.start()
    const migratedProfiles = await json(host, '/profiles')
    const migratedTeams = await json(host, '/teams')
    const legacy = migratedProfiles.find(item => item.id === createdProfile.id)
    const orphan = migratedProfiles.find(item => item.name === 'Orphaned scope')
    const team = migratedTeams.find(item => item.id === createdTeam.id)
    assert.equal('workspace' in legacy, false)
    assert.equal('workspace' in orphan, false)
    assert.equal('workspace' in team, false)
    assert.equal(legacy.instructions, 'Keep instructions intact.')
    assert.deepEqual(legacy.skillIds, [skill1.id])
    assert.deepEqual(legacy.mcpServers, ['installed_files'])
    assert.deepEqual(legacy.tools, ['read', 'grep', 'search_tools', 'classify_text'])
    assert.deepEqual(orphan.tools, ['read', 'search_tools'])
    assert.deepEqual(orphan.skillIds, ['aaaaaaaaaaaaaaaaaaaaaaaa'])
    assert.deepEqual(orphan.mcpServers, ['missing_mcp'])

    // Direct API validation for missing resources & cross-workspace sessions
    await json(host, '/profiles', { status: 400, body: {
      name: 'Bad skill', description: '', instructions: 'Hi', skillIds: ['bbbbbbbbbbbbbbbbbbbbbbbb'], mcpServers: [],
    } })
    await json(host, '/profiles', { status: 400, body: {
      name: 'Bad mcp', description: '', instructions: 'Hi', skillIds: [], mcpServers: ['nonexistent_mcp'],
    } })
    await json(host, '/teams', { status: 400, body: {
      name: 'Bad team', workflow: '', mode: 'sequential', leaderProfileId: 'missing-profile',
      members: [{ profileId: 'default', role: 'Worker', artifact: 'Output', handoff: '' }],
    } })
    // Existing unavailable resources can be kept when editing instructions or removed explicitly
    const editedOrphan = await json(host, `/profiles/${orphan.id}`, { status: 200, body: {
      name: orphan.name, description: orphan.description, instructions: 'Updated orphan instructions.',
      skillIds: orphan.skillIds, mcpServers: [], tools: orphan.tools,
    } })
    assert.deepEqual(editedOrphan.mcpServers, [])
    assert.deepEqual(editedOrphan.skillIds, ['aaaaaaaaaaaaaaaaaaaaaaaa'])

    // Cross-workspace session creation succeeds for migrated profile & team
    const teamSession1 = await json(host, '/sessions', { status: 201, body: { workspace: workspaces[0].id, team: team.id } })
    const teamSession2 = await json(host, '/sessions', { status: 201, body: { workspace: workspaces[1].id, team: team.id } })
    assert.equal(teamSession1.workspace, workspaces[0].id)
    assert.equal(teamSession2.workspace, workspaces[1].id)

    await host.stop()
    // Idempotent check on preferences store directly + second restart
    const store = await openPreferences(prefsPath)
    assert.equal(await migratePreferences(store), false)
    host = await temporary.start()
    const sessions = await json(host, '/sessions')
    assert.equal(sessions.find(item => item.id === s1.id).workspace, workspaces[0].id)
    assert.equal(sessions.find(item => item.id === s2.id).workspace, workspaces[1].id)
    assert.deepEqual((await json(host, '/profiles')).find(item => item.id === createdProfile.id), legacy)
  } finally {
    await temporary.close()
  }
})

test('Chrome UI removes workspace source selectors, groups global skills, handles unavailable skills, and exposes profiles across workspaces', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const home = join(temporary.projects, 'home')
    const piSkillsDir = join(home, '.pi', 'agent', 'skills')
    const sharedSkillsDir = join(home, '.agents', 'skills')
    await mkdir(piSkillsDir, { recursive: true })
    await mkdir(sharedSkillsDir, { recursive: true })
    await writeFile(join(piSkillsDir, 'pi-global-skill.md'), '---\nname: pi-global-skill\ndescription: Global Pi skill\n---\nPI_BODY')
    await writeFile(join(sharedSkillsDir, 'shared-global-skill.md'), '---\nname: shared-global-skill\ndescription: Shared Agents skill\n---\nSHARED_BODY')

    const host = await temporary.start({ home, providerEnv: { PI_CODING_AGENT_DIR: join(home, '.pi', 'agent') } })
    const { workspaces } = await json(host, '/settings')
    const currentPolicy = await json(host, '/skills/discovery')
    await json(host, '/skills/discovery', { body: { ...currentPolicy, userPaths: [sharedSkillsDir] } })
    const globalSkills = await json(host, '/skills')
    const piGlobal = globalSkills.find(item => item.name === 'pi-global-skill')
    const sharedGlobal = globalSkills.find(item => item.name === 'shared-global-skill')
    assert.ok(piGlobal && sharedGlobal)

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Profiles', exact: true }).click()
    await page.getByRole('button', { name: 'New profile' }).click()
    const dialog = page.getByRole('dialog', { name: 'New profile' })
    assert.equal(await dialog.getByRole('combobox', { name: 'Profile scope' }).count(), 0)
    await dialog.getByLabel('Name', { exact: true }).fill('Portable specialist')
    await dialog.getByLabel('Agent instructions').fill('Work in whichever workspace is chosen.')
    await dialog.getByRole('tab', { name: 'Skills', exact: true }).click()
    assert.equal(await dialog.getByRole('combobox', { name: 'Skill source' }).count(), 0)
    await dialog.getByRole('group', { name: 'Pi skills', exact: true }).getByRole('checkbox', { name: 'pi-global-skill', exact: true }).check()
    await dialog.getByRole('group', { name: 'Shared skills', exact: true }).getByRole('checkbox', { name: 'shared-global-skill', exact: true }).check()
    // Workspace-only skill does not clutter the Profile Skills tab.
    assert.equal(await dialog.getByRole('checkbox', { name: 'explain-fixture', exact: true }).count(), 0)
    await dialog.getByRole('tab', { name: 'Extensions', exact: true }).click()
    assert.equal(await dialog.getByRole('combobox', { name: 'Extension source' }).count(), 0)
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })

    const card = page.locator('.profile-card').filter({ has: page.getByRole('heading', { name: 'Portable specialist' }) })
    await card.waitFor()
    assert.equal(await card.getByText(/workspace-one/).count(), 0)

    // Remove the Pi global skill file from disk and verify user can uncheck the unavailable skill to clean up
    await rm(join(piSkillsDir, 'pi-global-skill.md'), { force: true })
    await page.getByRole('button', { name: 'Edit profile: Portable specialist' }).click()
    const edit = page.getByRole('dialog', { name: 'Edit profile: Portable specialist' })
    await edit.getByRole('tab', { name: 'Skills', exact: true }).click()
    const missingCheckbox = edit.getByRole('checkbox', { name: `Unavailable skill · ${piGlobal.id}` })
    assert.equal(await missingCheckbox.isChecked(), true)
    await missingCheckbox.uncheck()
    await edit.getByRole('button', { name: 'Save', exact: true }).click()
    await edit.waitFor({ state: 'hidden' })
    const savedProfile = (await json(host, '/profiles')).find(item => item.name === 'Portable specialist')
    assert.deepEqual(savedProfile.skillIds, [sharedGlobal.id])

    // Create a team and verify both profile & team appear in New chat across both workspaces
    await json(host, '/teams', { status: 201, body: {
      name: 'Portable team', workflow: '', mode: 'sequential', leaderProfileId: savedProfile.id,
      members: [{ profileId: 'default', role: 'Helper', artifact: 'Notes', handoff: '' }],
    } })
    await page.reload()
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    const pickerLabels = await page.locator('.hero-workspace [role="combobox"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')))
    assert.deepEqual(pickerLabels, ['Agent profile', 'Workspace'])
    const workspacePicker = page.locator('.hero-workspace').getByRole('combobox', { name: 'Workspace', exact: true })
    const profilePicker = page.getByRole('combobox', { name: 'Agent profile' })
    await workspacePicker.click()
    await page.getByRole('listbox', { name: 'Workspace' }).getByRole('option', { name: workspaces[1].label, exact: true }).click()
    assert.equal((await workspacePicker.textContent()).trim(), workspaces[1].label)
    await profilePicker.click()
    await page.getByRole('listbox', { name: 'Agent profile' }).getByRole('option', { name: 'Portable specialist', exact: true }).click()
    assert.equal((await profilePicker.textContent()).trim(), 'Portable specialist')
    await profilePicker.click()
    await page.getByRole('listbox', { name: 'Agent profile' }).getByRole('option', { name: 'Portable team', exact: true }).click()
    assert.equal((await profilePicker.textContent()).trim(), 'Portable team')
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
