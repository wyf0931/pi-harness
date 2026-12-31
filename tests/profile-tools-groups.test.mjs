import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { groupProfileExtensions, groupProfileMcpServers, groupProfileSkills, groupProfileTools, profileToolLabel } from '../apps/web/src/profile-tools.ts'
import { DEFAULT_PROFILE_TOOLS, NEW_AGENT_DEFAULT_TOOLS, PROFILE_TOOLS } from '../packages/protocol/index.ts'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('groupProfileTools covers every built-in tool without omissions or duplicates and handles uncategorized tools', () => {
  const groups = groupProfileTools(PROFILE_TOOLS)
  assert.deepEqual(groups.map(group => group.label), ['Read', 'Write', 'Skills & MCP', 'Delegation', 'Script', 'Models', 'Governance', 'Automations', 'System'])
  assert.deepEqual(groups.map(group => group.id), ['read', 'write', 'discovery', 'delegation', 'script', 'models', 'governance', 'automations', 'system'])
  assert.deepEqual(groups.map(group => group.tools), [
    ['read', 'grep', 'find', 'ls', 'list_workspace_files'],
    ['write', 'edit', 'publish_artifact'],
    ['list_skills', 'load_skill', 'search_tools', 'list_mcp_servers'],
    ['delegate_agent', 'list_agents', 'ask_user'],
    ['bash', 'codemode'],
    ['generate_image', 'classify_text'],
    ['get_project_cost_report', 'inspect_session_trace', 'list_anomaly_sessions', 'list_governance_events', 'publish_governance_briefing'],
    ['list_automations', 'list_automation_runs', 'list_workspaces', 'create_automation', 'update_automation', 'delete_automation', 'run_automation'],
    ['get_agent', 'create_agent', 'update_agent', 'update_team'],
  ])
  assert.equal(groups.find(group => group.id === 'discovery').description, 'Load skills, discover tools, and inspect MCP servers')
  assert.equal(groups.find(group => group.id === 'governance').description, 'Audit traces, costs, anomalies, and briefings (opt-in)')

  // Default Chat, profiles without explicit tools, and New Agent share the 17-tool baseline.
  assert.deepEqual([...NEW_AGENT_DEFAULT_TOOLS], [...DEFAULT_PROFILE_TOOLS])
  assert.equal(DEFAULT_PROFILE_TOOLS.length, 17)
  for (const essential of ['list_skills', 'load_skill', 'codemode', 'search_tools', 'list_mcp_servers']) {
    assert.equal(DEFAULT_PROFILE_TOOLS.includes(essential), true, `baseline includes ${essential}`)
    assert.equal(NEW_AGENT_DEFAULT_TOOLS.includes(essential), true, `new agent default includes ${essential}`)
  }
  for (const optIn of [
    'generate_image', 'classify_text',
    'get_project_cost_report', 'inspect_session_trace', 'list_anomaly_sessions', 'list_governance_events', 'publish_governance_briefing',
    'list_automations', 'list_automation_runs', 'list_workspaces', 'create_automation', 'update_automation', 'delete_automation', 'run_automation',
    'get_agent', 'create_agent', 'update_agent', 'update_team',
  ]) {
    assert.equal(DEFAULT_PROFILE_TOOLS.includes(optIn), false, `baseline excludes opt-in ${optIn}`)
  }
  assert.deepEqual(
    groups.filter(group => ['read', 'write', 'discovery', 'delegation', 'script'].includes(group.id))
      .flatMap(group => group.tools.filter(tool => NEW_AGENT_DEFAULT_TOOLS.includes(tool))),
    [
      'read', 'grep', 'find', 'ls', 'list_workspace_files',
      'write', 'edit', 'publish_artifact',
      'list_skills', 'load_skill', 'search_tools', 'list_mcp_servers',
      'delegate_agent', 'list_agents', 'ask_user',
      'bash', 'codemode',
    ],
  )

  const flattened = groups.flatMap(group => group.tools)
  assert.equal(flattened.length, PROFILE_TOOLS.length)
  assert.equal(new Set(flattened).size, PROFILE_TOOLS.length)
  assert.deepEqual([...flattened].sort(), [...PROFILE_TOOLS].sort())

  // Uncategorized tools fall back into a trailing Other group without duplicating known tools.
  const withExtras = groupProfileTools(['read', 'read', 'custom_admin', 'bash', 'custom_admin', 'audit_log'])
  assert.deepEqual(withExtras.map(group => group.label), ['Read', 'Script', 'Other'])
  assert.deepEqual(withExtras.map(group => group.tools), [
    ['read'],
    ['bash'],
    ['custom_admin', 'audit_log'],
  ])

  assert.equal(profileToolLabel('generate_image'), 'Image generation')
  assert.equal(profileToolLabel('classify_text'), 'Decision model')
  assert.equal(profileToolLabel('list_workspace_files'), 'List workspace files')
  assert.equal(profileToolLabel('list_skills'), 'List skills')
  assert.equal(profileToolLabel('load_skill'), 'Load skill')
  assert.equal(profileToolLabel('get_project_cost_report'), 'Project cost report')
  assert.equal(profileToolLabel('inspect_session_trace'), 'Inspect session trace')
  assert.equal(profileToolLabel('list_anomaly_sessions'), 'List anomaly sessions')
  assert.equal(profileToolLabel('list_agents'), 'List agents')
  assert.equal(profileToolLabel('publish_artifact'), 'Publish artifact')
  assert.equal(profileToolLabel('ask_user'), 'Ask user')
  assert.equal(profileToolLabel('search_tools'), 'Search tools')
  assert.equal(profileToolLabel('delegate_agent'), 'Delegate agent')
  assert.equal(profileToolLabel('delegate_agent', 'zh-CN'), '委派智能体')
  assert.equal(profileToolLabel('search_tools', 'zh-CN'), '搜索工具')
})

test('groupProfileSkills and groupProfileExtensions group cleanly without duplicates and simplify 0-tool / TUI extensions', () => {
  const skillGroups = groupProfileSkills([
    { id: '1', name: 'pi-a', description: '', source: 'Pi' },
    { id: '2', name: 'user-a', description: '', source: 'User' },
    { id: '1', name: 'pi-a', description: '', source: 'Pi' },
    { id: '3', name: 'custom-a', description: '', source: 'Custom' },
  ])
  assert.deepEqual(skillGroups.map(group => [group.label, group.skills.map(item => item.name)]), [
    ['Pi skills', ['pi-a']],
    ['Shared skills', ['user-a']],
    ['Other skills', ['custom-a']],
  ])

  const sampleExts = [
    { id: 'e1', name: 'pi-lens', description: '', source: 'Pi package', entryPath: '', loaded: true, compatibility: 'partial', tools: ['lens_diagnostics'], commands: [], events: [], skippedApis: [] },
    { id: 'e2', name: 'turn-timer', description: '', source: 'Pi', entryPath: '', loaded: true, compatibility: 'compatible', tools: [], commands: ['turn-time'], events: ['agent_settled'], skippedApis: [] },
    { id: 'e3', name: 'tui-only-ext', description: '', source: 'Pi', entryPath: '', loaded: false, compatibility: 'tui-only', tools: [], commands: [], events: [], skippedApis: ['registerShortcut'] },
    { id: 'e4', name: 'broken-ext', description: '', source: 'Pi', entryPath: '', loaded: false, compatibility: 'error', tools: [], commands: [], events: [], skippedApis: [], error: 'boom' },
    { id: 'e5', name: 'pi-subagents', description: '', source: 'Pi package', entryPath: '', loaded: false, compatibility: 'unsupported', tools: [], commands: [], events: [], skippedApis: [], error: 'Requires Pi CLI subprocess mode.' },
  ]
  const unselectedGroups = groupProfileExtensions(sampleExts, [])
  assert.deepEqual(unselectedGroups.map(group => [group.label, Boolean(group.collapsible), group.extensions.map(item => item.name)]), [
    ['Tool extensions', false, ['pi-lens']],
    ['Hooks & CLI scripts', true, ['turn-timer']],
  ])

  const withSelectedIncompatible = groupProfileExtensions(sampleExts, ['e3', 'e5'])
  assert.deepEqual(withSelectedIncompatible.map(group => [group.label, group.extensions.map(item => item.name)]), [
    ['Tool extensions', ['pi-lens']],
    ['Hooks & CLI scripts', ['turn-timer']],
    ['Incompatible extensions', ['tui-only-ext', 'pi-subagents']],
  ])

  const mcpGroups = groupProfileMcpServers([
    { name: 'harness_a', source: 'harness', scope: 'global', transport: 'stdio', tools: ['t1', 't2'] },
    { name: 'pi_b', source: 'pi', scope: 'global', transport: 'stdio', tools: [] },
    { name: 'harness_a', source: 'harness', scope: 'global', transport: 'stdio', tools: ['t1', 't2'] },
    { name: 'harness_c', source: 'harness', scope: 'global', transport: 'http', tools: [] },
  ])
  assert.deepEqual(mcpGroups.map(group => [group.label, group.servers.map(item => item.name)]), [
    ['Omatelier servers', ['harness_a', 'harness_c']],
    ['Pi configuration', ['pi_b']],
  ])
})

test('Chrome Profile MCP tab groups servers by source without connection status copy, persists cross-group selections, and cleans up unavailable servers', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    await json(host, '/mcp', { status: 201, body: {
      transport: 'stdio', name: 'live_mcp', command: process.execPath,
      args: [temporary.mcpScript, join(temporary.paths[0], 'example.txt')], env: {},
    } })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'New agent' }).click()

    const editor = page.locator('section.profile-full-editor')
    await editor.waitFor()
    await editor.getByLabel('Name', { exact: true }).fill('Grouped MCP')
    await editor.getByLabel('Agent instructions').fill('Use selected MCP servers.')
    await editor.getByRole('tab', { name: 'MCP', exact: true }).click()

    const panel = editor.getByRole('tabpanel', { name: 'MCP' })
    assert.doesNotMatch(await panel.textContent(), /Connect in Plugins|Use all connected MCP/i)
    const harnessGroup = panel.getByRole('group', { name: 'Omatelier servers', exact: true })
    const piGroup = panel.getByRole('group', { name: 'Pi configuration', exact: true })
    await harnessGroup.getByText('stdio', { exact: true }).waitFor()
    await piGroup.getByText('stdio', { exact: true }).waitFor()

    await harnessGroup.getByRole('checkbox', { name: 'live_mcp', exact: true }).check()
    await piGroup.getByRole('checkbox', { name: 'installed_files', exact: true }).check()
    await editor.getByRole('button', { name: 'Create agent', exact: true }).click()
    await editor.waitFor({ state: 'detached' })

    const created = (await json(host, '/profiles')).find(item => item.name === 'Grouped MCP')
    assert.deepEqual(created.mcpServers, ['live_mcp', 'installed_files'])

    // Remove live_mcp and verify it appears under Unavailable so it can be unchecked cleanly.
    await json(host, '/mcp/live_mcp/remove', { body: {} })
    await page.getByRole('button', { name: 'Edit agent: Grouped MCP' }).click()
    const edit = page.locator('section.profile-full-editor')
    await edit.waitFor()
    await edit.getByRole('tab', { name: 'MCP', exact: true }).click()
    const editPanel = edit.getByRole('tabpanel', { name: 'MCP' })
    assert.equal(await editPanel.getByRole('group', { name: 'Pi configuration', exact: true })
      .getByRole('checkbox', { name: 'installed_files', exact: true }).isChecked(), true)
    const unavailableBox = editPanel.getByRole('group', { name: 'Unavailable', exact: true })
      .getByRole('checkbox', { name: 'live_mcp · Unavailable' })
    assert.equal(await unavailableBox.isChecked(), true)
    await unavailableBox.uncheck()
    await edit.getByRole('button', { name: 'Save agent', exact: true }).click()
    await edit.waitFor({ state: 'detached' })

    const updated = (await json(host, '/profiles')).find(item => item.name === 'Grouped MCP')
    assert.deepEqual(updated.mcpServers, ['installed_files'])
  } finally {
    await browser?.close()
    await temporary.close()
  }
})

test('Chrome Profile Extensions tab hides workspace selector, spotlights tool extensions, and collapses 0-tool scripts', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  const isolatedAgentDir = await mkdtemp(join(tmpdir(), 'pi-ext-groups-'))
  const userExtDir = join(isolatedAgentDir, 'extensions')
  await mkdir(userExtDir, { recursive: true })
  await writeFile(join(userExtDir, 'helper-tool.ts'), `
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export default function helperTool(pi: ExtensionAPI) {
  pi.registerTool({
    name: "helper_ping",
    description: "Ping",
    parameters: Type.Object({}),
    async execute() { return { content: [{ type: "text", text: "ok" }] }; },
  });
}
`)
  await writeFile(join(userExtDir, 'turn-timer.ts'), `
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export default function timer(pi: ExtensionAPI) {
  pi.on("agent_settled", () => {});
}
`)
  await writeFile(join(userExtDir, 'tui-only.ts'), `
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export default function tui(pi: ExtensionAPI) {
  pi.registerShortcut("ctrl+k", { description: "Shortcut", handler: () => {} });
}
`)
  let browser
  try {
    const host = await temporary.start({ providerEnv: { PI_CODING_AGENT_DIR: isolatedAgentDir } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'New agent' }).click()

    const editor = page.locator('section.profile-full-editor')
    await editor.waitFor()
    await editor.getByLabel('Name', { exact: true }).fill('Grouped extensions')
    await editor.getByLabel('Agent instructions').fill('Use selected extensions.')
    await editor.getByRole('tab', { name: 'Extensions', exact: true }).click()

    const panel = editor.getByRole('tabpanel', { name: 'Extensions' })
    assert.equal(await panel.getByRole('combobox', { name: 'Extension source' }).count(), 0)
    assert.equal(await panel.getByRole('checkbox', { name: 'tui-only', exact: true }).count(), 0)

    const toolGroup = panel.getByRole('group', { name: 'Tool extensions', exact: true })
    await toolGroup.getByRole('checkbox', { name: 'helper-tool', exact: true }).check()

    const secondary = panel.locator('details.profile-extension-secondary')
    assert.equal(await secondary.getAttribute('open'), null)
    await secondary.locator('summary').click()
    await secondary.getByRole('checkbox', { name: 'turn-timer', exact: true }).check()

    await editor.getByRole('button', { name: 'Create agent', exact: true }).click()
    await editor.waitFor({ state: 'detached' })

    // Reopen: secondary group auto-opens because turn-timer is selected.
    await page.getByRole('button', { name: 'Edit agent: Grouped extensions' }).click()
    const edit = page.locator('section.profile-full-editor')
    await edit.waitFor()
    await edit.getByRole('tab', { name: 'Extensions', exact: true }).click()
    const editPanel = edit.getByRole('tabpanel', { name: 'Extensions' })
    assert.equal(await editPanel.getByRole('checkbox', { name: 'helper-tool', exact: true }).isChecked(), true)
    assert.notEqual(await editPanel.locator('details.profile-extension-secondary').getAttribute('open'), null)
    assert.equal(await editPanel.getByRole('checkbox', { name: 'turn-timer', exact: true }).isChecked(), true)
  } finally {
    await browser?.close()
    await temporary.close()
    await rm(isolatedAgentDir, { recursive: true, force: true })
  }
})

test('Chrome New/Edit profile Tools tab groups all tools clearly and persists cross-group selections', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    let host = await temporary.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'New agent' }).click()

    const editor = page.locator('section.profile-full-editor')
    await editor.waitFor()
    await editor.getByLabel('Name', { exact: true }).fill('Grouped tools check')
    await editor.getByLabel('Agent instructions').fill('Use only the selected tools.')
    await editor.getByRole('tab', { name: 'Tools', exact: true }).click()

    const panel = editor.getByRole('tabpanel', { name: 'Tools' })
    const expectedGroups = [
      { name: 'Read', description: 'Read and search workspace files', tools: ['read', 'grep', 'find', 'ls', 'list_workspace_files'] },
      { name: 'Write', description: 'Create, edit, and publish workspace files', tools: ['write', 'edit', 'publish_artifact'] },
      { name: 'Skills & MCP', description: 'Load skills, discover tools, and inspect MCP servers', tools: ['list_skills', 'load_skill', 'search_tools', 'list_mcp_servers'] },
      { name: 'Delegation', description: 'Delegate subtasks and ask the user for decisions', tools: ['delegate_agent', 'list_agents', 'ask_user'] },
      { name: 'Script', description: 'Run shell commands and sandbox scripts', tools: ['bash', 'codemode'] },
      { name: 'Models', description: 'Requires CodeMode and Settings → Models', tools: ['generate_image', 'classify_text'] },
      { name: 'Governance', description: 'Audit traces, costs, anomalies, and briefings (opt-in)', tools: ['get_project_cost_report', 'inspect_session_trace', 'list_anomaly_sessions', 'list_governance_events', 'publish_governance_briefing'] },
      { name: 'Automations', description: 'Manage scheduled tasks and inspect workspaces (opt-in, writes top-level only)', tools: ['list_automations', 'list_automation_runs', 'list_workspaces', 'create_automation', 'update_automation', 'delete_automation', 'run_automation'] },
      { name: 'System', description: 'Manage agents and teams (opt-in, top-level only)', tools: ['get_agent', 'create_agent', 'update_agent', 'update_team'] },
    ]

    const optIn = panel.locator('details.profile-optin-tools')
    assert.equal(await optIn.getAttribute('open'), null, 'opt-in tool groups should be collapsed by default for new agents')
    await optIn.getByText('Specialized capabilities (0 selected)', { exact: true }).waitFor()
    await editor.locator('details.profile-advanced-disclosure > summary').getByText('Routing: off · Memory: off · Sandbox: default', { exact: true }).waitFor()
    assert.equal(await editor.getByRole('tab', { name: 'Tools', exact: true }).locator('.profile-tab-count').textContent(), String(NEW_AGENT_DEFAULT_TOOLS.length))
    assert.equal(await panel.locator('> .profile-tool-groups > section.profile-tool-group').count(), 5)
    await optIn.locator('> summary').click()

    const renderedGroups = await panel.locator('section.profile-tool-group').count()
    assert.equal(renderedGroups, expectedGroups.length)
    await panel.locator('details.profile-extension-secondary').getByText('Other tool sources', { exact: true }).waitFor()

    const seenValues = []
    for (const expected of expectedGroups) {
      const group = panel.getByRole('group', { name: expected.name, exact: true })
      await group.waitFor()
      const values = await group.locator('input[type="checkbox"][name="tool"]').evaluateAll(
        nodes => nodes.map(node => node.value),
      )
      assert.deepEqual(values, expected.tools)
      assert.equal(await group.locator('.profile-tool-group-description').textContent(), expected.description)
      seenValues.push(...values)
    }
    assert.equal(await panel.getByRole('group', { name: 'Governance', exact: true }).count(), 1)
    assert.equal(await panel.getByRole('group', { name: 'Governance', exact: true }).getByRole('checkbox', { name: 'Inspect session trace' }).isChecked(), false)
    assert.equal(await panel.getByRole('group', { name: 'System', exact: true }).count(), 1)
    assert.equal(await panel.getByRole('group', { name: 'System', exact: true }).getByRole('checkbox', { name: 'Create agent' }).isChecked(), false)

    assert.equal(seenValues.length, PROFILE_TOOLS.length)
    assert.equal(new Set(seenValues).size, PROFILE_TOOLS.length)

    // New agent defaults include core file/skill/artifact/delegation/script/MCP tools; Models, Governance, and System are opt-in.
    for (const tool of PROFILE_TOOLS) {
      const box = panel.getByRole('checkbox', { name: profileToolLabel(tool), exact: true })
      assert.equal(await box.isChecked(), NEW_AGENT_DEFAULT_TOOLS.includes(tool), `default state for ${tool}`)
    }
    for (const tool of ['read', 'grep', 'find', 'ls', 'list_workspace_files', 'list_skills', 'load_skill', 'publish_artifact', 'codemode', 'search_tools', 'list_mcp_servers']) {
      assert.equal(NEW_AGENT_DEFAULT_TOOLS.includes(tool), true, `new agent default includes ${tool}`)
    }

    // Check responsive narrow viewport has zero horizontal overflow and descriptions stay inside their cards.
    await page.setViewportSize({ width: 390, height: 700 })
    assert.equal(await editor.evaluate(element => element.scrollWidth <= element.clientWidth), true)
    assert.equal(await panel.evaluate(element => element.scrollWidth <= element.clientWidth), true)
    for (const group of await panel.locator('section.profile-tool-group').all()) {
      assert.equal(await group.locator('.profile-tool-group-description').evaluate(element => element.scrollWidth <= element.clientWidth), true)
    }
    await page.setViewportSize({ width: 1280, height: 800 })

    // Select and deselect tools across groups including Skills & MCP, Governance, and Models.
    await panel.getByRole('checkbox', { name: 'Search text', exact: true }).uncheck()
    await panel.getByRole('checkbox', { name: 'Write file', exact: true }).uncheck()
    await panel.getByRole('checkbox', { name: 'Shell command', exact: true }).uncheck()
    await panel.getByRole('checkbox', { name: 'Publish artifact', exact: true }).uncheck()
    await panel.getByRole('checkbox', { name: 'List MCP servers', exact: true }).uncheck()
    await panel.getByRole('checkbox', { name: 'Inspect session trace', exact: true }).check()
    await panel.getByRole('checkbox', { name: 'Publish governance briefing', exact: true }).check()
    await panel.getByRole('checkbox', { name: 'Image generation', exact: true }).check()
    await panel.getByRole('checkbox', { name: 'Decision model', exact: true }).check()
    await panel.getByRole('checkbox', { name: 'List agents', exact: true }).uncheck()

    await editor.getByRole('button', { name: 'Create agent', exact: true }).click()
    await editor.waitFor({ state: 'detached' })

    const expectedAfterCreate = [
      'read', 'edit', 'find', 'ls', 'delegate_agent',
      'list_workspace_files', 'list_skills', 'load_skill', 'ask_user',
      'codemode', 'search_tools', 'inspect_session_trace', 'publish_governance_briefing',
      'generate_image', 'classify_text',
    ]
    const saved = (await json(host, '/profiles')).find(item => item.name === 'Grouped tools check')
    assert.ok(saved)
    assert.deepEqual(saved.tools, expectedAfterCreate)

    // Reopen the profile and confirm every tool checkbox across all groups matches.
    await page.getByRole('button', { name: 'Edit agent: Grouped tools check' }).click()
    const edit = page.locator('section.profile-full-editor')
    await edit.waitFor()
    await edit.getByRole('tab', { name: 'Tools', exact: true }).click()
    const editPanel = edit.getByRole('tabpanel', { name: 'Tools' })
    const editOptIn = editPanel.locator('details.profile-optin-tools')
    assert.notEqual(await editOptIn.getAttribute('open'), null, 'opt-in tool groups should auto-expand when opt-in tools are selected')
    await editOptIn.getByText('Specialized capabilities (4 selected)', { exact: true }).waitFor()
    for (const tool of PROFILE_TOOLS) {
      const box = editPanel.getByRole('checkbox', { name: profileToolLabel(tool), exact: true })
      assert.equal(await box.isChecked(), expectedAfterCreate.includes(tool), `reopened state for ${tool}`)
    }

    // Toggle across groups again, save, reload, and verify persistence.
    await editPanel.getByRole('checkbox', { name: 'Write file', exact: true }).check()
    await editPanel.getByRole('checkbox', { name: 'Decision model', exact: true }).uncheck()
    await editPanel.getByRole('checkbox', { name: 'Inspect session trace', exact: true }).uncheck()
    await editPanel.getByRole('checkbox', { name: 'Publish artifact', exact: true }).check()
    await editPanel.getByRole('checkbox', { name: 'List agents', exact: true }).check()
    await editPanel.getByRole('checkbox', { name: 'List MCP servers', exact: true }).check()
    await edit.getByRole('button', { name: 'Save agent', exact: true }).click()
    await edit.waitFor({ state: 'detached' })

    const expectedAfterEdit = [
      'read', 'write', 'edit', 'find', 'ls', 'delegate_agent',
      'list_workspace_files', 'list_skills', 'load_skill', 'list_agents', 'publish_artifact', 'ask_user',
      'codemode', 'search_tools', 'list_mcp_servers', 'publish_governance_briefing', 'generate_image',
    ]
    await page.reload()
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'Edit agent: Grouped tools check' }).click()
    const reopened = page.locator('section.profile-full-editor')
    await reopened.waitFor()
    await reopened.getByRole('tab', { name: 'Tools', exact: true }).click()
    const reopenedPanel = reopened.getByRole('tabpanel', { name: 'Tools' })
    for (const tool of PROFILE_TOOLS) {
      const box = reopenedPanel.getByRole('checkbox', { name: profileToolLabel(tool), exact: true })
      assert.equal(await box.isChecked(), expectedAfterEdit.includes(tool), `reloaded state for ${tool}`)
    }
    await reopened.getByRole('button', { name: 'Cancel' }).click()
    await reopened.waitFor({ state: 'detached' })

    // Create with untouched New agent defaults: persisted tools equal NEW_AGENT_DEFAULT_TOOLS and survive a Host restart.
    await page.getByRole('button', { name: 'New agent' }).click()
    const defaultEditor = page.locator('section.profile-full-editor')
    await defaultEditor.waitFor()
    await defaultEditor.getByLabel('Name', { exact: true }).fill('Default tools check')
    await defaultEditor.getByLabel('Agent instructions').fill('Keep the default tool set.')
    await defaultEditor.getByRole('tab', { name: 'Tools', exact: true }).click()
    const defaultPanel = defaultEditor.getByRole('tabpanel', { name: 'Tools' })
    const defaultOptIn = defaultPanel.locator('details.profile-optin-tools')
    assert.equal(await defaultOptIn.getAttribute('open'), null, 'opt-in tool groups start collapsed for untouched new agent')
    await defaultOptIn.locator('> summary').click()
    for (const tool of PROFILE_TOOLS) {
      const box = defaultPanel.getByRole('checkbox', { name: profileToolLabel(tool), exact: true })
      assert.equal(await box.isChecked(), NEW_AGENT_DEFAULT_TOOLS.includes(tool), `untouched new-agent default for ${tool}`)
    }
    await defaultEditor.getByRole('button', { name: 'Create agent', exact: true }).click()
    await defaultEditor.waitFor({ state: 'detached' })
    const defaultSaved = (await json(host, '/profiles')).find(item => item.name === 'Default tools check')
    assert.ok(defaultSaved)
    assert.deepEqual(defaultSaved.tools, [...NEW_AGENT_DEFAULT_TOOLS])

    // Default Chat agent (with unset tools) reflects the same 17-tool baseline.
    await page.getByRole('button', { name: 'Edit Chat agent' }).click()
    const chatEditor = page.locator('section.profile-full-editor')
    await chatEditor.waitFor()
    await chatEditor.getByRole('tab', { name: 'Tools', exact: true }).click()
    const chatPanel = chatEditor.getByRole('tabpanel', { name: 'Tools' })
    await chatPanel.locator('details.profile-optin-tools > summary').click()
    for (const tool of PROFILE_TOOLS) {
      const box = chatPanel.getByRole('checkbox', { name: profileToolLabel(tool), exact: true })
      assert.equal(await box.isChecked(), DEFAULT_PROFILE_TOOLS.includes(tool), `default Chat state for ${tool}`)
    }
    await chatEditor.getByRole('button', { name: 'Cancel' }).click()
    await chatEditor.waitFor({ state: 'detached' })

    await host.stop()
    host = await temporary.start()
    assert.deepEqual((await json(host, '/profiles')).find(item => item.name === 'Default tools check').tools, [...NEW_AGENT_DEFAULT_TOOLS])
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'Edit agent: Default tools check' }).click()
    const restarted = page.locator('section.profile-full-editor')
    await restarted.waitFor()
    await restarted.getByRole('tab', { name: 'Tools', exact: true }).click()
    const restartedPanel = restarted.getByRole('tabpanel', { name: 'Tools' })
    await restartedPanel.locator('details.profile-optin-tools > summary').click()
    for (const tool of PROFILE_TOOLS) {
      const box = restartedPanel.getByRole('checkbox', { name: profileToolLabel(tool), exact: true })
      assert.equal(await box.isChecked(), NEW_AGENT_DEFAULT_TOOLS.includes(tool), `restarted state for ${tool}`)
    }
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
