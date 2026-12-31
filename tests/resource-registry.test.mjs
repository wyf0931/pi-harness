import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { startHost } from '../apps/server/host.ts'

async function apiJson(baseUrl, path, body) {
  const res = await fetch(baseUrl + path, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  const json = text ? JSON.parse(text) : undefined
  return { status: res.status, ok: res.ok, json }
}

test('Unified registry: official discover, install, immediate availability, and isolated uninstall across all 5 resource kinds', async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  const agentDir = await mkdtemp(join(tmpdir(), 'oma-registry-agent-'))
  process.env.PI_CODING_AGENT_DIR = agentDir
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-registry-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-registry-ws-'))
  const binDir = await mkdtemp(join(tmpdir(), 'oma-registry-bin-'))
  const npmLog = join(binDir, 'npm.log')
  const fakeNpm = join(binDir, 'npm')
  await writeFile(fakeNpm, `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const [cmd, ...args] = process.argv.slice(2)
const cwd = process.cwd()
if (process.env.FAKE_NPM_LOG) fs.appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify({ cmd, args, cwd }) + '\\n')
function parseSpec(spec) {
  if (spec.startsWith('@')) {
    const parts = spec.split('@')
    return { name: '@' + parts[1], version: parts[2] }
  }
  const index = spec.indexOf('@')
  return index === -1 ? { name: spec, version: undefined } : { name: spec.slice(0, index), version: spec.slice(index + 1) }
}
const packageDir = name => path.join(cwd, 'node_modules', ...name.split('/'))
if (cmd === 'install') {
  const { name, version } = parseSpec(args.at(-1))
  const dir = packageDir(name)
  fs.mkdirSync(dir, { recursive: true })
  const tool = name.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') + '_tool'
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name, version: version || '1.0.0', type: 'module', pi: { extensions: ['./index.js'] },
  }, null, 2) + '\\n')
  fs.writeFileSync(path.join(dir, 'index.js'), [
    "export default function fixtureExtension(pi) {",
    "  pi.registerTool({",
    "    name: '" + tool + "',",
    "    description: 'fixture tool',",
    "    parameters: { type: 'object', properties: {} },",
    "    async execute() { return { content: [{ type: 'text', text: 'ok' }] } },",
    "  })",
    "}",
    "",
  ].join('\\n'))
  const manifestPath = path.join(cwd, 'package.json')
  const root = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { name: 'pi-extensions', private: true, dependencies: {} }
  root.dependencies = { ...(root.dependencies || {}), [name]: version ? '^' + version : 'latest' }
  fs.writeFileSync(manifestPath, JSON.stringify(root, null, 2) + '\\n')
} else if (cmd === 'uninstall') {
  const name = args.at(-1)
  fs.rmSync(packageDir(name), { recursive: true, force: true })
  const manifestPath = path.join(cwd, 'package.json')
  if (fs.existsSync(manifestPath)) {
    const root = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    if (root.dependencies) delete root.dependencies[name]
    fs.writeFileSync(manifestPath, JSON.stringify(root, null, 2) + '\\n')
  }
} else {
  process.exit(2)
}
`, { mode: 0o755 })
  const previousPath = process.env.PATH
  const previousNpmBin = process.env.OMA_NPM_BIN
  const previousNpmLog = process.env.FAKE_NPM_LOG
  process.env.PATH = [binDir, previousPath ?? ''].filter(Boolean).join(delimiter)
  process.env.OMA_NPM_BIN = fakeNpm
  process.env.FAKE_NPM_LOG = npmLog
  const host = await startHost({ port: 0, dataDir, logger: false })

  try {
    const wsRes = await apiJson(host.url, '/api/workspaces', { path: workspaceDir, label: 'TestWS', create: false })
    assert.equal(wsRes.status, 201)
    const workspaceId = wsRes.json.id

    // Configure workspace scope for skills & extensions so we never touch user's real ~/.agents or ~/.pi
    const skillSrc = await apiJson(host.url, '/api/registry/skill/sources', {
      sources: [{ id: 'official', name: 'Official Index', kind: 'official', enabled: true }],
      installScope: 'workspace',
    })
    assert.equal(skillSrc.status, 200)
    const extSrc = await apiJson(host.url, '/api/registry/extension/sources', {
      sources: [{ id: 'official', name: 'Official Index', kind: 'official', enabled: true }],
      installScope: 'workspace',
    })
    assert.equal(extSrc.status, 200)

    // 1. Skills
    const skillCatalog = await apiJson(host.url, `/api/registry/skill/catalog?workspace=${workspaceId}`)
    assert.equal(skillCatalog.status, 200)
    for (const removed of ['code-review', 'systematic-debugging', 'pr-summary', 'elite-coder', 'spec-pipeline', 'spa-web-scraping']) {
      assert.ok(!skillCatalog.json.entries.some(e => e.name === removed && e.sourceKind === 'official'))
    }
    for (const external of ['defuddle', 'pdf', 'docx', 'playwright-cli', 'agent-browser', 'find-skills', 'microsoft-foundry']) {
      assert.ok(!skillCatalog.json.entries.some(e => e.name === external && e.sourceKind === 'official'),
        `external skill ${external} must come from skills.sh, not official index`)
    }
    const researchDiscovery = skillCatalog.json.entries.find(e => e.name === 'research-discovery' && e.sourceKind === 'official')
    const arxivHub = skillCatalog.json.entries.find(e => e.name === 'arxiv-hub' && e.sourceKind === 'official')
    assert.ok(researchDiscovery && arxivHub)
    assert.ok(researchDiscovery.preview.includes('# 研究主题探索'))
    assert.ok(arxivHub.preview.includes('# ArXiv Hub'))
    assert.ok(researchDiscovery.securityNotice.length > 0)
    assert.equal(researchDiscovery.installRef, 'wyf0931/skills/research-discovery@1.0.0')

    for (const entry of [researchDiscovery, arxivHub]) {
      const inst = await apiJson(host.url, '/api/registry/skill/install', {
        name: entry.name,
        sourceId: entry.sourceId,
        sourceKind: entry.sourceKind,
        installRef: entry.installRef,
        version: entry.version,
        payload: entry.payload,
        workspace: workspaceId,
      })
      assert.equal(inst.status, 200)
    }
    const skillsAfter = await apiJson(host.url, `/api/skills?workspace=${workspaceId}`)
    assert.ok(skillsAfter.json.some(s => s.name === 'research-discovery'))
    assert.ok(skillsAfter.json.some(s => s.name === 'arxiv-hub'))

    // Conflict protection on duplicate install
    const dupSkill = await apiJson(host.url, '/api/registry/skill/install', {
      name: researchDiscovery.name,
      sourceId: researchDiscovery.sourceId,
      sourceKind: researchDiscovery.sourceKind,
      installRef: researchDiscovery.installRef,
      version: researchDiscovery.version,
      payload: researchDiscovery.payload,
      workspace: workspaceId,
    })
    assert.equal(dupSkill.status, 409)

    // Uninstall one skill without affecting the other
    const uninstSkill = await apiJson(host.url, '/api/registry/skill/uninstall', {
      name: 'arxiv-hub',
      workspace: workspaceId,
    })
    assert.equal(uninstSkill.status, 200)
    assert.equal(uninstSkill.json.removed, true)
    const skillsAfterRemove = await apiJson(host.url, `/api/skills?workspace=${workspaceId}`)
    assert.ok(skillsAfterRemove.json.some(s => s.name === 'research-discovery'))
    assert.ok(!skillsAfterRemove.json.some(s => s.name === 'arxiv-hub'))

    // 2. Commands
    const cmdCatalog = await apiJson(host.url, `/api/registry/command/catalog?workspace=${workspaceId}`)
    assert.equal(cmdCatalog.status, 200)
    for (const removed of ['review-diff', 'explain-file', 'write-tests', 'blog-editor']) {
      assert.ok(!cmdCatalog.json.entries.some(e => e.name === removed))
    }
    const kiss = cmdCatalog.json.entries.find(e => e.name === 'kiss')
    const outlines = cmdCatalog.json.entries.find(e => e.name === 'outlines')
    const zpdDaily = cmdCatalog.json.entries.find(e => e.name === 'zpd-daily')
    assert.ok(kiss && outlines && zpdDaily)
    assert.match(kiss.payload.body, /KISS/)
    assert.match(outlines.payload.body, /Markdown/)
    assert.match(zpdDaily.payload.body, /zpd-blindspot-briefing/)
    assert.equal(zpdDaily.installRef, 'official/command-zpd-daily@1.0.0')

    for (const entry of [kiss, outlines, zpdDaily]) {
      const inst = await apiJson(host.url, '/api/registry/command/install', {
        name: entry.name,
        description: entry.description,
        sourceId: entry.sourceId,
        sourceKind: entry.sourceKind,
        installRef: entry.installRef,
        version: entry.version,
        payload: entry.payload,
        workspace: workspaceId,
      })
      assert.equal(inst.status, 200)
    }
    const cmdsAfter = await apiJson(host.url, `/api/commands/catalog?workspace=${workspaceId}`)
    assert.ok(cmdsAfter.json.commands.some(c => c.name === 'kiss'))
    assert.ok(cmdsAfter.json.commands.some(c => c.name === 'outlines'))
    assert.ok(cmdsAfter.json.commands.some(c => c.name === 'zpd-daily'))

    const uninstCmd = await apiJson(host.url, '/api/registry/command/uninstall', { name: 'outlines' })
    assert.equal(uninstCmd.status, 200)
    const cmdsAfterRemove = await apiJson(host.url, `/api/commands/catalog?workspace=${workspaceId}`)
    assert.ok(cmdsAfterRemove.json.commands.some(c => c.name === 'kiss'))
    assert.ok(!cmdsAfterRemove.json.commands.some(c => c.name === 'outlines'))

    // 3. MCP servers (must install disconnected / disabled by default)
    const mcpCatalog = await apiJson(host.url, '/api/registry/mcp/catalog')
    assert.equal(mcpCatalog.status, 200)
    for (const removed of ['filesystem', 'memory-graph', 'fetch']) {
      assert.ok(!mcpCatalog.json.entries.some(e => e.name === removed), `placeholder MCP ${removed} must be removed`)
    }
    const chromeDevtools = mcpCatalog.json.entries.find(e => e.name === 'chrome-devtools')
    const deepseekTools = mcpCatalog.json.entries.find(e => e.name === 'deepseek-tools')
    const aihot = mcpCatalog.json.entries.find(e => e.name === 'aihot')
    assert.ok(chromeDevtools && deepseekTools && aihot)
    assert.equal(mcpCatalog.json.entries.length, 3)
    assert.equal(chromeDevtools.payload.command, 'npx')
    assert.deepEqual(chromeDevtools.payload.args, ['-y', 'chrome-devtools-mcp@latest'])
    const chromePayload = JSON.stringify(chromeDevtools.payload)
    assert.ok(!chromePayload.includes('--user-data-dir') && !chromePayload.includes('/Users/'))
    assert.equal(deepseekTools.payload.command, 'npx')
    assert.ok(deepseekTools.payload.args.includes('github:wyf0931/pi-deepseek-tools'))
    assert.equal(deepseekTools.payload.env.DEEPSEEK_API_KEY, '${DEEPSEEK_API_KEY}')
    assert.ok(!JSON.stringify(deepseekTools.payload).includes('/Users/'))
    assert.equal(aihot.payload.transport, 'http')
    assert.equal(aihot.payload.url, 'https://aihot.news/api/mcp')
    assert.ok(!aihot.payload.url.includes('aihot_actor'))
    assert.deepEqual(aihot.payload.headers, {})

    for (const entry of [chromeDevtools, deepseekTools, aihot]) {
      const inst = await apiJson(host.url, '/api/registry/mcp/install', {
        name: entry.name,
        sourceId: entry.sourceId,
        sourceKind: entry.sourceKind,
        installRef: entry.installRef,
        version: entry.version,
        payload: entry.payload,
      })
      assert.equal(inst.status, 200)
    }
    const mcpAfter = await apiJson(host.url, '/api/mcp')
    for (const name of ['chrome-devtools', 'deepseek-tools', 'aihot']) {
      const installed = mcpAfter.json.servers.find(s => s.name === name)
      assert.ok(installed, `${name} should be registered`)
      assert.equal(installed.source, 'harness')
      assert.equal(installed.scope, 'global')
    }
    const profilesBeforeAgent = await apiJson(host.url, '/api/profiles')
    assert.ok(profilesBeforeAgent.json.every(p => ['chrome-devtools', 'deepseek-tools', 'aihot'].every(n => !p.mcpServers.includes(n))),
      'MCP servers must not be auto-mounted onto any profile on install')

    const uninstMcp = await apiJson(host.url, '/api/registry/mcp/uninstall', { name: 'aihot' })
    assert.equal(uninstMcp.status, 200)
    const mcpAfterRemove = await apiJson(host.url, '/api/mcp')
    assert.ok(mcpAfterRemove.json.servers.some(s => s.name === 'chrome-devtools'))
    assert.ok(!mcpAfterRemove.json.servers.some(s => s.name === 'aihot'))
    for (const name of ['chrome-devtools', 'deepseek-tools']) {
      const removedMcp = await apiJson(host.url, '/api/registry/mcp/uninstall', { name })
      assert.equal(removedMcp.status, 200)
    }
    const mcpAfterCleanup = await apiJson(host.url, '/api/mcp')
    assert.ok(mcpAfterCleanup.json.servers.every(s => !['chrome-devtools', 'deepseek-tools', 'aihot'].includes(s.name)))

    // 4. Extensions (official npm package index; placeholder inline samples removed)
    const extCatalog = await apiJson(host.url, `/api/registry/extension/catalog?workspace=${workspaceId}`)
    assert.equal(extCatalog.status, 200)
    for (const removed of ['workspace-notes', 'commit-guard']) {
      assert.ok(!extCatalog.json.entries.some(e => e.name === removed), `placeholder extension ${removed} must be removed`)
    }
    const expectedExtensions = [
      ['pi-lens', '4.7.0'],
      ['@narumitw/pi-goal', '0.58.4'],
      ['@juicesharp/rpiv-todo', '2.16.0'],
    ]
    assert.equal(extCatalog.json.entries.length, expectedExtensions.length)
    const extensionEntries = expectedExtensions.map(([name, version]) => {
      const entry = extCatalog.json.entries.find(e => e.name === name)
      assert.ok(entry, `missing extension ${name}`)
      assert.equal(entry.version, version)
      assert.equal(entry.installRef, `npm:${name}@${version}`)
      assert.equal(entry.payload.packageName, name)
      assert.equal(entry.payload.version, version)
      assert.match(entry.preview, /npm package:/)
      assert.equal(entry.installed, false)
      return entry
    })

    for (const entry of extensionEntries) {
      const inst = await apiJson(host.url, '/api/registry/extension/install', {
        name: entry.name,
        description: entry.description,
        sourceId: entry.sourceId,
        sourceKind: entry.sourceKind,
        installRef: entry.installRef,
        version: entry.version,
        payload: entry.payload,
        workspace: workspaceId,
      })
      assert.equal(inst.status, 200, JSON.stringify(inst.json))
      assert.ok(inst.json.destination.includes('node_modules'))
    }
    const piSettings = JSON.parse(await readFile(join(agentDir, 'settings.json'), 'utf8'))
    for (const [name] of expectedExtensions) {
      assert.ok(piSettings.packages.includes(`npm:${name}`), `settings.json must register npm:${name}`)
      assert.ok((await readFile(join(agentDir, 'npm', 'node_modules', ...name.split('/'), 'package.json'), 'utf8')).includes(name))
    }
    const extsAfter = await apiJson(host.url, `/api/extensions?workspace=${workspaceId}`)
    for (const [name] of expectedExtensions) {
      const loaded = extsAfter.json.find(e => e.packageName === name)
      assert.ok(loaded, `${name} must be discovered as a Pi package`)
      assert.equal(loaded.loaded, true)
    }
    const extCatalogAfter = await apiJson(host.url, `/api/registry/extension/catalog?workspace=${workspaceId}`)
    assert.ok(extCatalogAfter.json.entries.every(entry => entry.installed))
    const duplicateExt = await apiJson(host.url, '/api/registry/extension/install', {
      name: extensionEntries[0].name,
      description: extensionEntries[0].description,
      sourceId: extensionEntries[0].sourceId,
      sourceKind: extensionEntries[0].sourceKind,
      installRef: extensionEntries[0].installRef,
      version: extensionEntries[0].version,
      payload: extensionEntries[0].payload,
      workspace: workspaceId,
    })
    assert.equal(duplicateExt.status, 409)

    const uninstExt = await apiJson(host.url, '/api/registry/extension/uninstall', {
      name: '@juicesharp/rpiv-todo',
      workspace: workspaceId,
    })
    assert.equal(uninstExt.status, 200)
    assert.equal(uninstExt.json.removed, true)
    const extsAfterRemove = await apiJson(host.url, `/api/extensions?workspace=${workspaceId}`)
    assert.ok(extsAfterRemove.json.some(e => e.packageName === 'pi-lens'))
    assert.ok(extsAfterRemove.json.some(e => e.packageName === '@narumitw/pi-goal'))
    assert.ok(!extsAfterRemove.json.some(e => e.packageName === '@juicesharp/rpiv-todo'))
    const piSettingsAfterRemove = JSON.parse(await readFile(join(agentDir, 'settings.json'), 'utf8'))
    assert.ok(!piSettingsAfterRemove.packages.includes('npm:@juicesharp/rpiv-todo'))
    assert.ok(piSettingsAfterRemove.packages.includes('npm:pi-lens'))
    const npmCalls = (await readFile(npmLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.ok(npmCalls.some(call => call.cmd === 'install' && call.args.includes('pi-lens@4.7.0')))
    assert.ok(npmCalls.some(call => call.cmd === 'install' && call.args.includes('@narumitw/pi-goal@0.58.4')))
    assert.ok(npmCalls.some(call => call.cmd === 'uninstall' && call.args.includes('@juicesharp/rpiv-todo')))

    // 5. Agents (Profiles) + session creation + missing dependency warning
    const agentCatalog = await apiJson(host.url, `/api/registry/agent/catalog?workspace=${workspaceId}`)
    assert.equal(agentCatalog.status, 200)
    for (const removed of ['Code Reviewer', 'Debug Investigator', 'Technical Writer']) {
      assert.ok(!agentCatalog.json.entries.some(e => e.name === removed))
    }
    const expectedAgents = [
      'Chat',
      'Researcher',
      'Standardization Researcher',
      'Data Collector',
      'AI Newser',
      'Product Manager',
      'Project Manager',
      'UI/UX Designer',
      'coder',
      'Chief of Staff',
      'QA & Eval Engineer',
      'Inspector',
      'Learning Buddy',
      'Steward',
    ]
    assert.equal(agentCatalog.json.entries.length, expectedAgents.length)
    const agents = Object.fromEntries(expectedAgents.map(name => [name, agentCatalog.json.entries.find(e => e.name === name)]))
    for (const name of expectedAgents) assert.ok(agents[name], `missing agent ${name}`)
    assert.equal(agents.Chat.installed, true)
    assert.equal(agents.Chat.installRef, 'official/agent-chat@1.2.0')
    assert.equal(agents.Chat.payload.tools.includes('ask_user'), true)
    assert.equal(agents.Chat.payload.tools.includes('delegate_agent'), true)
    assert.equal(agents.Chat.payload.tools.includes('search_tools'), true)
    assert.equal(agents.Chat.payload.tools.includes('codemode'), true)
    assert.equal(agents.Chat.payload.tools.includes('list_mcp_servers'), true)
    assert.deepEqual(agents.Chat.payload.recommendedSkills, ['shared-context-protocol'])
    assert.deepEqual(agents.Chat.payload.recommendedMcpServers, [])
    assert.deepEqual(agents.Researcher.payload.recommendedMcpServers, ['deepseek-tools', 'chrome-devtools'])
    assert.deepEqual(agents['Standardization Researcher'].payload.recommendedMcpServers, ['deepseek-tools'])
    assert.deepEqual(agents['Data Collector'].payload.recommendedMcpServers, ['chrome-devtools', 'deepseek-tools'])
    assert.deepEqual(agents['AI Newser'].payload.recommendedMcpServers, ['aihot', 'deepseek-tools'])
    assert.deepEqual(agents['Product Manager'].payload.recommendedMcpServers, ['deepseek-tools'])
    assert.deepEqual(agents['Project Manager'].payload.recommendedMcpServers, [])
    assert.deepEqual(agents['UI/UX Designer'].payload.recommendedMcpServers, ['chrome-devtools'])
    assert.deepEqual(agents.coder.payload.recommendedMcpServers, ['chrome-devtools', 'deepseek-tools'])
    assert.deepEqual(agents['Chief of Staff'].payload.recommendedMcpServers, [])
    assert.deepEqual(agents['QA & Eval Engineer'].payload.recommendedMcpServers, ['chrome-devtools'])
    assert.deepEqual(agents.Inspector.payload.recommendedMcpServers, [])
    assert.deepEqual(agents['Learning Buddy'].payload.recommendedMcpServers, ['deepseek-tools'])
    assert.deepEqual(agents['Learning Buddy'].payload.memory, { enabled: true, mode: 'deferred' })
    assert.ok(agents['Learning Buddy'].payload.tools.includes('ask_user'))
    assert.ok(agents['Learning Buddy'].payload.tools.includes('publish_artifact'))
    assert.ok(agents['Learning Buddy'].payload.tools.includes('delegate_agent'))
    assert.equal(agents['Learning Buddy'].payload.tools.includes('bash'), false)
    assert.ok(agents['Learning Buddy'].payload.recommendedSkills.includes('adaptive-learning-companion'))
    assert.ok(agents['Learning Buddy'].payload.recommendedSkills.includes('zpd-blindspot-briefing'))
    for (const name of expectedAgents) {
      assert.deepEqual(agents[name].payload.recommendedExtensions, [])
      assert.ok(!JSON.stringify(agents[name].payload).includes('/Users/'), `${name} leaks a personal path`)
      assert.ok(!/Apple M4|48GB|本地环境与已安装工具/.test(agents[name].payload.instructions), `${name} keeps machine-specific environment text`)
      assert.ok(agents[name].payload.recommendedSkills.includes('shared-context-protocol'), `${name} must include shared-context-protocol`)
      for (const baseline of ['list_skills', 'load_skill', 'codemode', 'search_tools', 'list_mcp_servers']) {
        assert.ok(agents[name].payload.tools.includes(baseline), `${name} must include baseline tool ${baseline}`)
      }
    }
    assert.equal(agents.Researcher.installRef, 'official/agent-researcher@1.1.1')
    assert.equal(agents.Researcher.version, '1.1.1')
    assert.deepEqual(agents.Researcher.payload.memory, { enabled: true, mode: 'deferred' })
    assert.equal(agents.Researcher.payload.recommendedSkills.length, 18)
    assert.ok(agents.Researcher.payload.recommendedSkills.includes('deep-research-protocol'))
    assert.ok(agents.Researcher.payload.recommendedSkills.includes('deep-research-synthesis'))
    assert.ok(!agents.Researcher.payload.recommendedSkills.includes('cn-empirical-journal-style'))
    assert.ok(!agents.Researcher.payload.recommendedSkills.includes('sasq-journal-style'))
    assert.ok(agents.Researcher.payload.tools.includes('ask_user'))
    assert.ok(agents.Researcher.payload.tools.includes('publish_artifact'))
    assert.ok(agents.Researcher.payload.tools.includes('delegate_agent'))
    assert.ok(agents.Researcher.payload.tools.includes('list_agents'))
    assert.ok(agents.Researcher.payload.tools.includes('bash'))
    assert.ok(agents.Researcher.payload.tools.includes('codemode'))
    assert.ok(agents.Researcher.payload.tools.includes('search_tools'))
    assert.equal(agents['Standardization Researcher'].payload.recommendedSkills.length, 14)
    assert.ok(!agents['Standardization Researcher'].payload.recommendedSkills.includes('style-distillation'))
    assert.equal(agents['Data Collector'].payload.recommendedSkills.length, 15)
    assert.equal(agents['AI Newser'].payload.recommendedSkills.length, 5)
    assert.equal(agents['Product Manager'].payload.recommendedSkills.length, 8)
    assert.ok(agents['Product Manager'].payload.tools.includes('ask_user'))
    assert.equal(agents['Project Manager'].payload.recommendedSkills.length, 5)
    assert.equal(agents['UI/UX Designer'].payload.recommendedSkills.length, 4)
    assert.equal(agents.coder.payload.recommendedSkills.length, 16)
    assert.ok(agents.coder.payload.recommendedSkills.includes('first-principles-review'))
    assert.ok(agents.coder.payload.recommendedSkills.includes('verify-app-builder'))
    assert.ok(agents.coder.payload.recommendedSkills.includes('autonomous-experiment-loop'))
    assert.ok(!agents.coder.payload.recommendedSkills.includes('sqlite-fts5-vector-rag'))
    assert.ok(!agents.coder.payload.recommendedSkills.includes('python-uv-fastapi-service'))
    assert.ok(!agents.coder.payload.recommendedSkills.includes('daisyui'))
    assert.ok(!/\bRAG\b/.test(agents.coder.description), 'coder description must stay domain-general (#211)')
    assert.equal(agents['UI/UX Designer'].version, '1.4.1')
    assert.equal(agents['UI/UX Designer'].payload.recommendedSkills.length, 4)
    assert.ok(!agents['UI/UX Designer'].payload.recommendedSkills.includes('daisyui'))
    assert.ok(!agents['UI/UX Designer'].payload.instructions.includes('`daisyui`'), 'UI/UX Designer instructions must not route stale daisyui skill (#228)')
    assert.equal(agents['QA & Eval Engineer'].version, '2.0.1')
    assert.ok(agents['QA & Eval Engineer'].payload.recommendedSkills.includes('verify-app-builder'))
    assert.ok(agents['QA & Eval Engineer'].payload.recommendedSkills.includes('autonomous-experiment-loop'))
    assert.ok(!agents['QA & Eval Engineer'].payload.recommendedSkills.includes('sqlite-fts5-vector-rag'))
    assert.equal(agents['Chief of Staff'].version, '2.0.1')
    assert.ok(agents['Chief of Staff'].payload.instructions.includes('`agent-project-delivery`'), 'Chief of Staff must route its recommended skills (#228)')
    assert.ok(agents.Researcher.payload.recommendedSkills.includes('autonomous-experiment-loop'))
    assert.equal(agents.coder.version, '2.0.1')
    assert.equal(agents.coder.installRef, 'official/agent-coder@2.0.1')
    assert.equal(agents.Inspector.version, '1.3.1')
    assert.equal(agents.Inspector.installRef, 'official/agent-inspector@1.3.1')
    assert.ok(agents.Inspector.payload.instructions.includes('`session-retro-diagnosis`'), 'Inspector must route its recommended skills (#228)')
    assert.ok(agents.Inspector.payload.tools.includes('list_mcp_servers'))
    assert.ok(agents['Chief of Staff'].payload.tools.includes('get_agent'))
    assert.ok(agents['Chief of Staff'].payload.tools.includes('create_agent'))
    assert.ok(agents['Chief of Staff'].payload.tools.includes('update_agent'))
    assert.equal(agents['Chief of Staff'].payload.tools.includes('bash'), false)
    assert.equal(agents['QA & Eval Engineer'].payload.tools.includes('create_agent'), false)
    assert.equal(agents['QA & Eval Engineer'].payload.tools.includes('delegate_agent'), false)
    for (const retired of ['elite-coder', 'spec-pipeline', 'spa-web-scraping']) {
      assert.ok(!agents.coder.payload.recommendedSkills.includes(retired))
      assert.ok(!agents['Data Collector'].payload.recommendedSkills.includes(retired))
      assert.ok(!JSON.stringify(agents).includes(retired), `retired skill ${retired} must be removed from agent catalog`)
    }
    assert.equal(agents.coder.payload.tools.includes('delegate_agent'), true)
    assert.equal(agents.coder.payload.tools.includes('bash'), true)
    assert.equal(agents['Data Collector'].payload.tools.includes('delegate_agent'), false)
    for (const nonShellRole of ['Product Manager', 'Project Manager', 'UI/UX Designer']) {
      assert.equal(agents[nonShellRole].payload.tools.includes('bash'), false, `${nonShellRole} must not request bash by default`)
    }
    assert.ok(agents['Standardization Researcher'].missingDependencies?.some(d => d.includes('defuddle')))
    assert.ok(agents['Product Manager'].missingDependencies?.some(d => d.includes('jtbd-odi-opportunity')))
    assert.ok(agents['Project Manager'].missingDependencies?.some(d => d.includes('user-story-delivery')))
    assert.ok(agents['UI/UX Designer'].missingDependencies?.some(d => d.includes('ui-ux-design-spec')))
    assert.ok(agents.coder.missingDependencies?.some(d => d.includes('principal-engineer-delivery')))
    assert.ok(agents.coder.missingDependencies?.some(d => d.includes('playwright-cli')))
    assert.ok(!agents.coder.missingDependencies?.some(d => d.includes('elite-coder')))
    assert.ok(!agents['Standardization Researcher'].missingDependencies?.some(d => d.includes('research-discovery')))

    const instResearcher = await apiJson(host.url, '/api/registry/agent/install', {
      name: agents.coder.name,
      description: agents.coder.description,
      sourceId: agents.coder.sourceId,
      sourceKind: agents.coder.sourceKind,
      installRef: agents.coder.installRef,
      version: agents.coder.version,
      payload: agents.coder.payload,
      workspace: workspaceId,
      allowUnresolvedDependencies: true,
    })
    assert.equal(instResearcher.status, 200, JSON.stringify(instResearcher.json))
    assert.ok(instResearcher.json.targetId)
    const coderInstalledDeps = instResearcher.json.dependencies?.installed?.map(dep => dep.name) ?? []
    for (const expected of ['principal-engineer-delivery', 'domain-ip-investigation', 'hackernews-hub', 'reddit-hub', 'chrome-devtools', 'deepseek-tools']) {
      assert.ok(coderInstalledDeps.includes(expected), `coder auto-installs ${expected}`)
    }
    assert.ok(instResearcher.json.dependencies?.skipped?.some(dep => dep.name === 'playwright-cli'))
    const coderSkills = await apiJson(host.url, `/api/skills?workspace=${workspaceId}`)
    const coderSkillIds = agents.coder.payload.recommendedSkills
      .map(name => coderSkills.json.find(skill => skill.name === name)?.id)
      .filter(Boolean)
    const coderProfile = (await apiJson(host.url, '/api/profiles')).json.find(profile => profile.id === instResearcher.json.targetId)
    assert.ok(coderSkillIds.every(id => coderProfile.skillIds.includes(id)))
    assert.ok(coderProfile.mcpServers.includes('chrome-devtools') && coderProfile.mcpServers.includes('deepseek-tools'))

    // Installed Agent can immediately be used to create a new chat session
    const sessionRes = await apiJson(host.url, '/api/sessions', {
      workspace: workspaceId,
      profile: instResearcher.json.targetId,
    })
    assert.equal(sessionRes.status, 201)
    assert.equal(sessionRes.json.profile?.id, instResearcher.json.targetId)

    const instNewser = await apiJson(host.url, '/api/registry/agent/install', {
      name: agents['AI Newser'].name,
      description: agents['AI Newser'].description,
      sourceId: agents['AI Newser'].sourceId,
      sourceKind: agents['AI Newser'].sourceKind,
      installRef: agents['AI Newser'].installRef,
      version: agents['AI Newser'].version,
      payload: agents['AI Newser'].payload,
      workspace: workspaceId,
      allowUnresolvedDependencies: true,
    })
    assert.equal(instNewser.status, 200, JSON.stringify(instNewser.json))
    assert.ok(instNewser.json.warnings?.some(w => w.includes('huggingface-hub')))
    assert.ok(instNewser.json.dependencies?.reused?.some(dep => dep.name === 'hackernews-hub'))
    assert.ok(instNewser.json.dependencies?.installed?.some(dep => dep.name === 'wikipedia-hub'))
    assert.ok(instNewser.json.dependencies?.installed?.some(dep => dep.name === 'aihot'))
    assert.ok(instNewser.json.dependencies?.requiredEnv?.includes('DEEPSEEK_API_KEY'))

    const uninstAgent = await apiJson(host.url, '/api/registry/agent/uninstall', { name: 'AI Newser' })
    assert.equal(uninstAgent.status, 200)
    assert.equal(uninstAgent.json.removed, true)
    const profilesAfter = await apiJson(host.url, '/api/profiles')
    assert.ok(profilesAfter.json.some(p => p.name === 'coder'))
    assert.ok(!profilesAfter.json.some(p => p.name === 'AI Newser'))
  } finally {
    await host.close()
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    if (previousNpmBin === undefined) delete process.env.OMA_NPM_BIN
    else process.env.OMA_NPM_BIN = previousNpmBin
    if (previousNpmLog === undefined) delete process.env.FAKE_NPM_LOG
    else process.env.FAKE_NPM_LOG = previousNpmLog
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir
    await rm(agentDir, { recursive: true, force: true })
    await rm(binDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
    await rm(workspaceDir, { recursive: true, force: true })
  }
})

test('Extensions Discover installs and uninstalls inline custom registry extensions', async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  const agentDir = await mkdtemp(join(tmpdir(), 'oma-registry-inline-agent-'))
  process.env.PI_CODING_AGENT_DIR = agentDir
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-registry-inline-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-registry-inline-ws-'))
  const customServer = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({
      schemaVersion: 1,
      kind: 'extension',
      entries: [{
        name: 'inline-note',
        description: 'Inline custom registry extension fixture.',
        maintainer: 'acme',
        version: '1.0.0',
        installRef: 'acme/inline-note@1.0.0',
        payload: {
          filename: 'index.js',
          content: "export default function inlineNote(pi) { pi.registerTool({ name: 'inline_note_tool', description: 'fixture', parameters: { type: 'object', properties: {} }, async execute() { return { content: [{ type: 'text', text: 'ok' }] } } }) }\n",
        },
      }],
    }))
  })
  await new Promise(resolve => customServer.listen(0, '127.0.0.1', resolve))
  const host = await startHost({ port: 0, dataDir, logger: false })
  try {
    const wsRes = await apiJson(host.url, '/api/workspaces', { path: workspaceDir, label: 'InlineWS', create: false })
    const workspaceId = wsRes.json.id
    await apiJson(host.url, '/api/registry/extension/sources', {
      sources: [
        { id: 'official', name: 'Official Index', kind: 'official', enabled: true },
        { id: 'inline', name: 'Inline Index', kind: 'custom', url: `http://127.0.0.1:${customServer.address().port}/extensions.json`, enabled: true },
      ],
      installScope: 'workspace',
    })
    const catalog = await apiJson(host.url, `/api/registry/extension/catalog?workspace=${workspaceId}`)
    const entry = catalog.json.entries.find(item => item.name === 'inline-note')
    assert.ok(entry)
    const install = await apiJson(host.url, '/api/registry/extension/install', {
      name: entry.name,
      description: entry.description,
      sourceId: entry.sourceId,
      sourceKind: entry.sourceKind,
      installRef: entry.installRef,
      version: entry.version,
      payload: entry.payload,
      workspace: workspaceId,
    })
    assert.equal(install.status, 200)
    const discovered = await apiJson(host.url, `/api/extensions?workspace=${workspaceId}`)
    assert.ok(discovered.json.some(item => item.name === 'inline-note' && item.tools.includes('inline_note_tool')))
    const uninstall = await apiJson(host.url, '/api/registry/extension/uninstall', { name: 'inline-note', workspace: workspaceId })
    assert.equal(uninstall.status, 200)
    assert.equal(uninstall.json.removed, true)
    const after = await apiJson(host.url, `/api/extensions?workspace=${workspaceId}`)
    assert.ok(!after.json.some(item => item.name === 'inline-note'))
  } finally {
    await host.close()
    await new Promise(resolve => customServer.close(resolve))
    customServer.closeAllConnections()
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir
    await rm(agentDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
    await rm(workspaceDir, { recursive: true, force: true })
  }
})

test('Unified registry: upgrade detection, local modification protection, downgrade rejection, and resilient custom sources', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-registry-upg-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-registry-upg-ws-'))
  let servedVersion = '1.0.0'
  let servedBody = 'Run initial check for {{args}}.'

  const customServer = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      schemaVersion: 1,
      kind: 'command',
      entries: [
        {
          name: 'team-check',
          description: 'Team quality check command.',
          maintainer: 'acme',
          version: servedVersion,
          installRef: `acme/team-check@${servedVersion}`,
          payload: { argumentHint: '<target>', body: servedBody },
        },
        // Malformed entry to verify resilient skipping + warning
        { name: 'broken-cmd', description: 'Missing payload' },
      ],
    }))
  })
  await new Promise(resolve => customServer.listen(0, '127.0.0.1', resolve))
  const { port } = customServer.address()

  const host = await startHost({ port: 0, dataDir, logger: false })

  try {
    const wsRes = await apiJson(host.url, '/api/workspaces', { path: workspaceDir, label: 'UpgradeWS', create: false })
    const workspaceId = wsRes.json.id

    // Register custom working registry + unreachable registry alongside official
    const srcRes = await apiJson(host.url, '/api/registry/command/sources', {
      sources: [
        { id: 'official', name: 'Official Index', kind: 'official', enabled: true },
        { id: 'team', name: 'Team Index', kind: 'custom', url: `http://127.0.0.1:${port}/commands.json`, enabled: true },
        { id: 'broken', name: 'Offline Index', kind: 'custom', url: 'http://127.0.0.1:1/offline.json', enabled: true },
      ],
    })
    assert.equal(srcRes.status, 200)

    // Catalog should return entries from Official + Team, plus non-blocking warnings for malformed entry & offline index
    const cat1 = await apiJson(host.url, `/api/registry/command/catalog?workspace=${workspaceId}`)
    assert.equal(cat1.status, 200)
    assert.ok(cat1.json.entries.some(e => e.name === 'kiss' && e.sourceKind === 'official'))
    const teamCmd = cat1.json.entries.find(e => e.name === 'team-check' && e.sourceKind === 'custom')
    assert.ok(teamCmd)
    assert.ok(cat1.json.warnings.some(w => w.includes('Team Index') && w.includes('malformed')))
    assert.ok(cat1.json.warnings.some(w => w.includes('Offline Index')))

    // Install v1.0.0
    const inst = await apiJson(host.url, '/api/registry/command/install', {
      name: teamCmd.name,
      description: teamCmd.description,
      sourceId: teamCmd.sourceId,
      sourceKind: teamCmd.sourceKind,
      installRef: teamCmd.installRef,
      version: teamCmd.version,
      payload: teamCmd.payload,
      workspace: workspaceId,
    })
    assert.equal(inst.status, 200)

    // Bump registry to v1.1.0 -> catalog should report upgradeAvailable
    servedVersion = '1.1.0'
    servedBody = 'Run upgraded v1.1 check for {{args}}.'
    const cat2 = await apiJson(host.url, `/api/registry/command/catalog?workspace=${workspaceId}`)
    const upgEntry = cat2.json.entries.find(e => e.name === 'team-check')
    assert.equal(upgEntry.installed, true)
    assert.equal(upgEntry.installedVersion, '1.0.0')
    assert.equal(upgEntry.upgradeAvailable, true)
    assert.ok(!upgEntry.locallyModified)

    // User locally edits /team-check -> catalog detects locallyModified and blocks silent upgrade
    const editRes = await apiJson(host.url, '/api/commands/save', {
      workspace: workspaceId,
      previous: 'team-check',
      command: {
        name: 'team-check',
        description: 'Team quality check command.',
        argumentHint: '<target>',
        source: 'prompt',
        body: 'User custom body for {{args}}.',
      },
    })
    assert.equal(editRes.status, 200)

    const cat3 = await apiJson(host.url, `/api/registry/command/catalog?workspace=${workspaceId}`)
    const modEntry = cat3.json.entries.find(e => e.name === 'team-check')
    assert.equal(modEntry.locallyModified, true)

    const blockedUpgrade = await apiJson(host.url, '/api/registry/command/upgrade', {
      name: modEntry.name,
      description: modEntry.description,
      sourceId: modEntry.sourceId,
      sourceKind: modEntry.sourceKind,
      installRef: modEntry.installRef,
      version: modEntry.version,
      payload: modEntry.payload,
      workspace: workspaceId,
    })
    assert.equal(blockedUpgrade.status, 409)
    assert.equal(blockedUpgrade.json.code, 'locally_modified')

    // Verify user's local body was NOT overwritten
    const cmdsCheck = await apiJson(host.url, `/api/commands/catalog?workspace=${workspaceId}`)
    assert.equal(cmdsCheck.json.custom.find(c => c.name === 'team-check')?.body, 'User custom body for {{args}}.')

    // Explicit force upgrade succeeds and updates version record to 1.1.0
    const forcedUpgrade = await apiJson(host.url, '/api/registry/command/upgrade', {
      name: modEntry.name,
      description: modEntry.description,
      sourceId: modEntry.sourceId,
      sourceKind: modEntry.sourceKind,
      installRef: modEntry.installRef,
      version: modEntry.version,
      payload: modEntry.payload,
      workspace: workspaceId,
      force: true,
    })
    assert.equal(forcedUpgrade.status, 200)
    assert.equal(forcedUpgrade.json.version, '1.1.0')

    // Downgrade protection: registry serves 0.9.0 while 1.1.0 is installed
    servedVersion = '0.9.0'
    servedBody = 'Older body'
    const cat4 = await apiJson(host.url, `/api/registry/command/catalog?workspace=${workspaceId}`)
    const olderEntry = cat4.json.entries.find(e => e.name === 'team-check')
    assert.equal(olderEntry.installedNewer, true)

    const blockedDowngrade = await apiJson(host.url, '/api/registry/command/upgrade', {
      name: olderEntry.name,
      description: olderEntry.description,
      sourceId: olderEntry.sourceId,
      sourceKind: olderEntry.sourceKind,
      installRef: olderEntry.installRef,
      version: olderEntry.version,
      payload: olderEntry.payload,
      workspace: workspaceId,
    })
    assert.equal(blockedDowngrade.status, 409)
    assert.equal(blockedDowngrade.json.code, 'installed_newer')
  } finally {
    await host.close()
    await new Promise(resolve => customServer.close(resolve))
    await rm(dataDir, { recursive: true, force: true })
    await rm(workspaceDir, { recursive: true, force: true })
  }
})

test('Skills Discover: empty query shows only official skills and queries skills.sh only after search', async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  const agentDir = await mkdtemp(join(tmpdir(), 'oma-registry-skills-agent-'))
  process.env.PI_CODING_AGENT_DIR = agentDir
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-registry-skills-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-registry-skills-ws-'))
  let requests = 0
  let lastRequestUrl = ''
  const skillsShServer = createServer((req, res) => {
    requests++
    lastRequestUrl = req.url ?? ''
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      skills: [{
        name: 'search-fixture',
        source: 'acme/skills',
        description: 'Search fixture skill from skills.sh.',
      }],
    }))
  })
  await new Promise(resolve => skillsShServer.listen(0, '127.0.0.1', resolve))
  const { port } = skillsShServer.address()
  const host = await startHost({ port: 0, dataDir, logger: false })
  try {
    const wsRes = await apiJson(host.url, '/api/workspaces', { path: workspaceDir, label: 'SkillsWS', create: false })
    assert.equal(wsRes.status, 201)
    const workspaceId = wsRes.json.id
    const srcRes = await apiJson(host.url, '/api/registry/skill/sources', {
      sources: [
        { id: 'official', name: 'Official Index', kind: 'official', enabled: true },
        { id: 'skills-sh', name: 'skills.sh', kind: 'skills-sh', url: `http://127.0.0.1:${port}`, enabled: true },
      ],
      installScope: 'workspace',
    })
    assert.equal(srcRes.status, 200)

    const empty = await apiJson(host.url, `/api/registry/skill/catalog?workspace=${workspaceId}`)
    assert.equal(empty.status, 200)
    assert.equal(requests, 0, 'empty Discover query must not call skills.sh')
    assert.ok(empty.json.entries.length > 0)
    assert.ok(empty.json.entries.every(e => e.sourceKind === 'official'))
    for (const removed of ['elite-coder', 'spec-pipeline', 'spa-web-scraping', 'agent-browser', 'find-skills', 'microsoft-foundry']) {
      assert.ok(!empty.json.entries.some(e => e.name === removed), `${removed} must not appear in default Skills Discover`)
    }

    const searched = await apiJson(host.url, `/api/registry/skill/catalog?workspace=${workspaceId}&q=fixture`)
    assert.equal(searched.status, 200)
    assert.equal(requests, 1)
    const searchUrl = new URL(lastRequestUrl, 'http://localhost')
    assert.equal(searchUrl.searchParams.get('q'), 'fixture')
    assert.equal(searchUrl.searchParams.get('limit'), '20')
    const hit = searched.json.entries.find(e => e.name === 'search-fixture')
    assert.ok(hit)
    assert.equal(hit.sourceKind, 'skills-sh')
    assert.equal(hit.installRef, 'acme/skills@search-fixture')
  } finally {
    await host.close()
    await new Promise(resolve => skillsShServer.close(resolve))
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir
    await rm(agentDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
    await rm(workspaceDir, { recursive: true, force: true })
  }
})

test('Skills Discover: same-name skills match by installRef across reload and uninstall only the matching source', async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  const previousPath = process.env.PATH
  const agentDir = await mkdtemp(join(tmpdir(), 'oma-registry-same-skill-agent-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-registry-same-skill-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-registry-same-skill-ws-'))
  const binDir = await mkdtemp(join(tmpdir(), 'oma-registry-same-skill-bin-'))
  process.env.PI_CODING_AGENT_DIR = agentDir
  const fakeNpx = join(binDir, 'npx')
  await writeFile(fakeNpx, `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const args = process.argv.slice(2)
const addIndex = args.indexOf('add')
if (addIndex === -1) process.exit(2)
const ref = args[addIndex + 1]
const name = ref.slice(ref.lastIndexOf('@') + 1)
const base = args.includes('-g')
  ? path.join(os.homedir(), '.agents', 'skills')
  : path.join(process.cwd(), '.agents', 'skills')
const dir = path.join(base, name)
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'SKILL.md'),
  '---\\nname: ' + name + '\\ndescription: Installed from ' + ref + '\\n---\\n\\n# ' + name + '\\n')
`, { mode: 0o755 })
  process.env.PATH = [binDir, previousPath ?? ''].filter(Boolean).join(delimiter)

  const skillsSh = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url?.startsWith('/api/search')) {
      res.end(JSON.stringify({
        skills: [
          { name: 'socratic-tutor', source: 'janestreet/agent_skills', description: 'Jane Street socratic tutor.' },
          { name: 'socratic-tutor', source: 'shyxin/skills', description: 'Shyxin socratic tutor.' },
          { name: 'socratic-tutor', source: 'belsrc/skills', description: 'Belsrc socratic tutor.' },
          { name: 'socratic-tutor', source: '4444j99/a-i--skills', description: 'Another socratic tutor.' },
          { name: 'ai-socratic-tutor', source: 'acme/skills', description: 'Different skill name.' },
        ],
      }))
      return
    }
    res.end(JSON.stringify({ skills: [] }))
  })
  await new Promise(resolve => skillsSh.listen(0, '127.0.0.1', resolve))
  const skillsShUrl = `http://127.0.0.1:${skillsSh.address().port}`
  let host = await startHost({ port: 0, dataDir, logger: false })
  try {
    const wsRes = await apiJson(host.url, '/api/workspaces', { path: workspaceDir, label: 'SameSkillWS', create: false })
    assert.equal(wsRes.status, 201)
    const workspaceId = wsRes.json.id
    const srcRes = await apiJson(host.url, '/api/registry/skill/sources', {
      sources: [
        { id: 'official', name: 'Official Index', kind: 'official', enabled: false },
        { id: 'skills-sh', name: 'skills.sh', kind: 'skills-sh', url: skillsShUrl, enabled: true },
      ],
      installScope: 'workspace',
    })
    assert.equal(srcRes.status, 200)

    const catalogFor = async (url = host.url) => {
      const res = await apiJson(url, `/api/registry/skill/catalog?workspace=${workspaceId}&q=socratic-tutor`)
      assert.equal(res.status, 200)
      return res.json
    }
    const byRef = entries => Object.fromEntries(entries.map(entry => [entry.installRef, entry]))
    const janeRef = 'janestreet/agent_skills@socratic-tutor'
    const shyRef = 'shyxin/skills@socratic-tutor'
    const belsrcRef = 'belsrc/skills@socratic-tutor'

    const initial = await catalogFor()
    assert.equal(initial.entries.length, 5)
    assert.ok(initial.entries.every(entry => entry.installed === false))
    assert.equal(byRef(initial.entries)[janeRef].repo, 'janestreet/agent_skills')
    assert.equal(byRef(initial.entries)[janeRef].maintainer, 'janestreet')

    // A hand-placed same-name skill without metadata is not mistaken for any remote source.
    const skillRoot = join(await realpath(workspaceDir), '.agents', 'skills', 'socratic-tutor')
    await mkdir(skillRoot, { recursive: true })
    await writeFile(join(skillRoot, 'SKILL.md'), '---\nname: socratic-tutor\ndescription: Manual local skill.\n---\n')
    const withManual = byRef((await catalogFor()).entries)
    for (const ref of [janeRef, shyRef, belsrcRef]) {
      assert.equal(withManual[ref].installed, false)
      assert.equal(withManual[ref].sameNameConflict?.managed, false)
      assert.equal(withManual[ref].sameNameConflict?.path, skillRoot)
    }
    assert.equal(withManual['acme/skills@ai-socratic-tutor'].sameNameConflict, undefined)
    const manualUninstall = await apiJson(host.url, '/api/registry/skill/uninstall', {
      name: 'socratic-tutor',
      scope: 'workspace',
      installRef: janeRef,
      sourceKind: 'skills-sh',
      workspace: workspaceId,
    })
    assert.equal(manualUninstall.status, 409)
    assert.ok(await stat(join(skillRoot, 'SKILL.md')))
    await rm(skillRoot, { recursive: true, force: true })

    const jane = withManual[janeRef]
    const installJane = await apiJson(host.url, '/api/registry/skill/install', {
      name: jane.name,
      description: jane.description,
      sourceId: jane.sourceId,
      sourceKind: jane.sourceKind,
      installRef: jane.installRef,
      maintainer: jane.maintainer,
      version: jane.version,
      workspace: workspaceId,
    })
    assert.equal(installJane.status, 200, JSON.stringify(installJane.json))
    assert.equal(installJane.json.destination, skillRoot)
    const metadata = JSON.parse(await readFile(join(skillRoot, '.oma-source.json'), 'utf8'))
    assert.equal(metadata.name, 'socratic-tutor')
    assert.equal(metadata.installRef, janeRef)
    assert.equal(metadata.sourceId, 'skills-sh')
    assert.equal(metadata.sourceKind, 'skills-sh')
    assert.equal(metadata.maintainer, 'janestreet')
    assert.equal(metadata.repo, 'janestreet/agent_skills')
    assert.equal(metadata.version, 'latest')
    assert.equal(metadata.scope, 'workspace')
    const prefs = JSON.parse(await readFile(join(dataDir, 'preferences.json'), 'utf8'))
    const record = Object.values(prefs.registryInstalls ?? {}).find(item => item.kind === 'skill' && item.installRef === janeRef)
    assert.ok(record)
    assert.equal(record.sourceId, 'skills-sh')
    assert.equal(record.maintainer, 'janestreet')
    assert.equal(record.repo, 'janestreet/agent_skills')
    assert.equal(record.scope, 'workspace')
    assert.equal(record.targetId, skillRoot)

    const after = byRef((await catalogFor()).entries)
    assert.equal(after[janeRef].installed, true)
    assert.equal(after[janeRef].installedVersion, 'latest')
    assert.equal(after[janeRef].installedScope, 'workspace')
    for (const ref of [shyRef, belsrcRef, '4444j99/a-i--skills@socratic-tutor']) {
      assert.equal(after[ref].installed, false, `${ref} must not be marked installed`)
      assert.equal(after[ref].sameNameConflict?.managed, true)
      assert.equal(after[ref].sameNameConflict?.installRef, janeRef)
      assert.equal(after[ref].sameNameConflict?.path, skillRoot)
    }
    assert.equal(after['acme/skills@ai-socratic-tutor'].installed, false)
    assert.equal(after['acme/skills@ai-socratic-tutor'].sameNameConflict, undefined)

    // Restarting the Host keeps source matching intact.
    await host.close()
    host = await startHost({ port: 0, dataDir, logger: false })
    const restarted = byRef((await catalogFor()).entries)
    assert.equal(restarted[janeRef].installed, true)
    assert.equal(restarted[shyRef].installed, false)
    assert.equal(restarted[shyRef].sameNameConflict?.installRef, janeRef)

    // Installing another same-name source without explicit overwrite reports a readable conflict.
    const shy = restarted[shyRef]
    const conflictInstall = await apiJson(host.url, '/api/registry/skill/install', {
      name: shy.name,
      description: shy.description,
      sourceId: shy.sourceId,
      sourceKind: shy.sourceKind,
      installRef: shy.installRef,
      maintainer: shy.maintainer,
      version: shy.version,
      workspace: workspaceId,
    })
    assert.equal(conflictInstall.status, 409)
    assert.match(conflictInstall.json.error, /janestreet\/agent_skills@socratic-tutor/)
    assert.match(conflictInstall.json.error, /shyxin\/skills@socratic-tutor/)
    assert.equal(JSON.parse(await readFile(join(skillRoot, '.oma-source.json'), 'utf8')).installRef, janeRef)

    // Uninstall must carry source identity and must refuse a different source.
    const mismatch = await apiJson(host.url, '/api/registry/skill/uninstall', {
      name: 'socratic-tutor',
      scope: 'workspace',
      installRef: shy.installRef,
      sourceId: shy.sourceId,
      sourceKind: shy.sourceKind,
      workspace: workspaceId,
    })
    assert.equal(mismatch.status, 409)
    assert.match(mismatch.json.error, /janestreet\/agent_skills@socratic-tutor/)
    assert.equal(JSON.parse(await readFile(join(skillRoot, '.oma-source.json'), 'utf8')).installRef, janeRef)

    const replaceInstall = await apiJson(host.url, '/api/registry/skill/install', {
      name: shy.name,
      description: shy.description,
      sourceId: shy.sourceId,
      sourceKind: shy.sourceKind,
      installRef: shy.installRef,
      maintainer: shy.maintainer,
      version: shy.version,
      workspace: workspaceId,
      overwrite: true,
    })
    assert.equal(replaceInstall.status, 200, JSON.stringify(replaceInstall.json))
    assert.equal(JSON.parse(await readFile(join(skillRoot, '.oma-source.json'), 'utf8')).installRef, shyRef)
    const replaced = byRef((await catalogFor()).entries)
    assert.equal(replaced[janeRef].installed, false)
    assert.equal(replaced[janeRef].sameNameConflict?.installRef, shyRef)
    assert.equal(replaced[shyRef].installed, true)

    const removeShy = await apiJson(host.url, '/api/registry/skill/uninstall', {
      name: 'socratic-tutor',
      scope: 'workspace',
      installRef: shy.installRef,
      sourceId: shy.sourceId,
      sourceKind: shy.sourceKind,
      workspace: workspaceId,
    })
    assert.equal(removeShy.status, 200)
    assert.equal(removeShy.json.removed, true)
    await assert.rejects(() => stat(skillRoot))
    const removedCatalog = byRef((await catalogFor()).entries)
    assert.ok(Object.values(removedCatalog).every(entry => entry.installed === false))
    assert.ok(Object.values(removedCatalog).every(entry => entry.sameNameConflict === undefined))
    const prefsAfter = JSON.parse(await readFile(join(dataDir, 'preferences.json'), 'utf8'))
    assert.equal(Object.values(prefsAfter.registryInstalls ?? {}).filter(item => item.kind === 'skill' && item.name === 'socratic-tutor').length, 0)
  } finally {
    await host.close()
    await new Promise(resolve => skillsSh.close(resolve))
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    await rm(agentDir, { recursive: true, force: true })
    await rm(binDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
    await rm(workspaceDir, { recursive: true, force: true })
  }
})

test('Official product-delivery suite: 4 roles + 5 skills install, ODI contract, coder 1.0.0->1.1.0 upgrade, and restart persistence', async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  const agentDir = await mkdtemp(join(tmpdir(), 'oma-registry-suite-agent-'))
  process.env.PI_CODING_AGENT_DIR = agentDir
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-registry-suite-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-registry-suite-ws-'))
  let host = await startHost({ port: 0, dataDir, logger: false })

  try {
    const wsRes = await apiJson(host.url, '/api/workspaces', { path: workspaceDir, label: 'SuiteWS', create: false })
    assert.equal(wsRes.status, 201)
    const workspaceId = wsRes.json.id

    const skillSrc = await apiJson(host.url, '/api/registry/skill/sources', {
      sources: [{ id: 'official', name: 'Official Index', kind: 'official', enabled: true }],
      installScope: 'workspace',
    })
    assert.equal(skillSrc.status, 200)

    const skillCatalog = await apiJson(host.url, `/api/registry/skill/catalog?workspace=${workspaceId}`)
    assert.equal(skillCatalog.status, 200)
    assert.equal(skillCatalog.json.entries.length, 44)

    const newSkills = [
      'jtbd-odi-opportunity',
      'product-discovery-prd',
      'product-prototype-blueprint',
      'user-story-delivery',
      'ui-ux-design-spec',
      'principal-engineer-delivery',
      'first-principles-review',
      'verify-app-builder',
      'macos-app-engineering',
      'jvm-java-groovy-engineering',
      'adaptive-learning-companion',
      'zpd-blindspot-briefing',
      'autonomous-experiment-loop',
    ]
    for (const name of newSkills) {
      const entry = skillCatalog.json.entries.find(e => e.name === name && e.sourceKind === 'official')
      assert.ok(entry, `missing official skill ${name}`)
      assert.match(entry.payload.content, new RegExp(`^---\\nname: ${name}\\n`))
      const inst = await apiJson(host.url, '/api/registry/skill/install', {
        name: entry.name,
        sourceId: entry.sourceId,
        sourceKind: entry.sourceKind,
        installRef: entry.installRef,
        version: entry.version,
        payload: entry.payload,
        workspace: workspaceId,
      })
      assert.equal(inst.status, 200)
    }

    // Verify JTBD/ODI formula, band thresholds, fixed 11-column schema, and calibration examples
    const expSkill = skillCatalog.json.entries.find(e => e.name === 'autonomous-experiment-loop')
    const expContent = expSkill.payload.content
    assert.ok(expContent.includes('Evaluations → Harness² / GEPA'))
    assert.ok(expContent.includes('results.tsv'))
    assert.ok(expContent.includes('git diff --name-only'))
    assert.ok(expContent.includes('Builder ≠ Verifier'))
    assert.ok(expContent.includes('Mutable vs Frozen Scope'))
    const jtbdSkill = skillCatalog.json.entries.find(e => e.name === 'jtbd-odi-opportunity')
    const jtbdContent = jtbdSkill.payload.content
    assert.ok(jtbdContent.includes('Opportunity Score = Importance + max(Importance - Satisfaction, 0)'))
    assert.ok(jtbdContent.includes('I=9, S=2 → 16'))
    assert.ok(jtbdContent.includes('I=8, S=3 → 13'))
    assert.ok(jtbdContent.includes('I=6, S=7 → 6'))
    assert.ok(jtbdContent.includes('Desirability / Viability / Feasibility'))
    assert.ok(jtbdContent.includes('Record ID / Date / Analyst'))
    const odiScore = (i, s) => i + Math.max(i - s, 0)
    const odiBand = score => (score > 15 ? 'underserved-high' : score >= 10 ? 'underserved' : 'overserved')
    assert.equal(odiScore(9, 2), 16)
    assert.equal(odiBand(odiScore(9, 2)), 'underserved-high')
    assert.equal(odiScore(8, 3), 13)
    assert.equal(odiBand(odiScore(8, 3)), 'underserved')
    assert.equal(odiScore(6, 7), 6)
    assert.equal(odiBand(odiScore(6, 7)), 'overserved')

    // Verify product-prototype-blueprint contract & boundary requirements
    const protoSkill = skillCatalog.json.entries.find(e => e.name === 'product-prototype-blueprint')
    const protoContent = protoSkill.payload.content
    for (const required of [
      'docs/DESIGN.md',
      'prototypes/<slug>/index.html',
      'publish_artifact',
      'Lorem ipsum',
      'daisyUI',
      'focus-visible',
      '390px',
      'Blocker|Major|Minor',
      'Adopt|Defer|Reject',
      'ui-ux-design-spec',
    ]) {
      assert.ok(protoContent.includes(required), `product-prototype-blueprint missing contract term: ${required}`)
    }

    // After installing the 6 official skills, agent catalog should clear their missingDependencies
    const agentCatalog = await apiJson(host.url, `/api/registry/agent/catalog?workspace=${workspaceId}`)
    assert.equal(agentCatalog.status, 200)
    const pm = agentCatalog.json.entries.find(e => e.name === 'Product Manager')
    const pmo = agentCatalog.json.entries.find(e => e.name === 'Project Manager')
    const designer = agentCatalog.json.entries.find(e => e.name === 'UI/UX Designer')
    const coder = agentCatalog.json.entries.find(e => e.name === 'coder')
    assert.ok(pm && pmo && designer && coder)
    assert.equal(pm.version, '1.5.0')
    assert.ok(!pm.payload.tools.includes('bash'), 'Product Manager must not request bash by default')
    assert.ok(pm.payload.recommendedSkills.includes('product-prototype-blueprint'))
    assert.ok(!pm.missingDependencies?.some(d => d.includes('jtbd-odi-opportunity') || d.includes('product-discovery-prd') || d.includes('product-prototype-blueprint')))
    assert.ok(!pmo.missingDependencies?.some(d => d.includes('user-story-delivery')))
    assert.ok(!designer.missingDependencies?.some(d => d.includes('ui-ux-design-spec')))
    assert.ok(!coder.missingDependencies?.some(d => d.includes('principal-engineer-delivery')))

    // Simulate legacy coder@1.0.0 installation, then verify upgrade detection to official coder@1.1.0
    const legacyInstall = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'coder',
      description: 'Legacy coder v1.0.0',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-coder@1.0.0',
      version: '1.0.0',
      payload: {
        instructions: 'Legacy coder v1.0.0 instructions.',
        tools: ['read', 'write', 'edit', 'bash'],
        memory: { enabled: false, mode: 'deferred' },
        recommendedSkills: ['playwright-cli'],
        recommendedMcpServers: [],
        recommendedExtensions: [],
      },
      workspace: workspaceId,
      allowUnresolvedDependencies: true,
    })
    assert.equal(legacyInstall.status, 200, JSON.stringify(legacyInstall.json))
    assert.ok(legacyInstall.json.dependencies?.skipped?.some(dep => dep.name === 'playwright-cli'))

    const catBeforeUpgrade = await apiJson(host.url, `/api/registry/agent/catalog?workspace=${workspaceId}`)
    const coderBeforeUpgrade = catBeforeUpgrade.json.entries.find(e => e.name === 'coder')
    assert.equal(coderBeforeUpgrade.installed, true)
    assert.equal(coderBeforeUpgrade.installedVersion, '1.0.0')
    assert.equal(coderBeforeUpgrade.upgradeAvailable, true)
    assert.ok(!coderBeforeUpgrade.locallyModified)

    const upgradedCoder = await apiJson(host.url, '/api/registry/agent/upgrade', {
      name: coder.name,
      description: coder.description,
      sourceId: coder.sourceId,
      sourceKind: coder.sourceKind,
      installRef: coder.installRef,
      version: coder.version,
      payload: coder.payload,
      workspace: workspaceId,
      allowUnresolvedDependencies: true,
    })
    assert.equal(upgradedCoder.status, 200, JSON.stringify(upgradedCoder.json))
    assert.equal(upgradedCoder.json.version, coder.version)
    assert.ok(upgradedCoder.json.dependencies?.installed?.some(dep => dep.name === 'domain-ip-investigation'))
    assert.ok(upgradedCoder.json.dependencies?.reused?.some(dep => dep.name === 'principal-engineer-delivery'))

    // Install the 3 new product-delivery roles
    const installedIds = { coder: upgradedCoder.json.targetId }
    for (const entry of [pm, pmo, designer]) {
      const inst = await apiJson(host.url, '/api/registry/agent/install', {
        name: entry.name,
        description: entry.description,
        sourceId: entry.sourceId,
        sourceKind: entry.sourceKind,
        installRef: entry.installRef,
        version: entry.version,
        payload: entry.payload,
        workspace: workspaceId,
        allowUnresolvedDependencies: true,
      })
      assert.equal(inst.status, 200, JSON.stringify(inst.json))
      installedIds[entry.name] = inst.json.targetId
    }
    const pmProfile = (await apiJson(host.url, '/api/profiles')).json.find(profile => profile.id === installedIds['Product Manager'])
    assert.ok(pmProfile.mcpServers.includes('deepseek-tools'))
    const allSkills = await apiJson(host.url, `/api/skills?workspace=${workspaceId}`)
    const pmExpectedSkillIds = pm.payload.recommendedSkills
      .map(name => allSkills.json.find(skill => skill.name === name)?.id)
      .filter(Boolean)
    assert.ok(pmExpectedSkillIds.length >= 3)
    assert.ok(pmExpectedSkillIds.every(id => pmProfile.skillIds.includes(id)))

    // Restart Host on the same dataDir and verify all 4 roles persist and can create sessions
    await host.close()
    host = await startHost({ port: 0, dataDir, logger: false })
    const profilesAfterRestart = await apiJson(host.url, '/api/profiles')
    assert.equal(profilesAfterRestart.status, 200)
    for (const name of ['Product Manager', 'Project Manager', 'UI/UX Designer', 'coder']) {
      const prof = profilesAfterRestart.json.find(p => p.name === name)
      assert.ok(prof, `${name} must persist across Host restart`)
      const sess = await apiJson(host.url, '/api/sessions', {
        workspace: workspaceId,
        profile: prof.id,
      })
      assert.equal(sess.status, 201)
      assert.equal(sess.json.profile?.id, prof.id)
    }

    // Clean uninstall of one role preserves the rest
    const uninstPm = await apiJson(host.url, '/api/registry/agent/uninstall', { name: 'Product Manager' })
    assert.equal(uninstPm.status, 200)
    assert.equal(uninstPm.json.removed, true)
    const profilesAfterUninstall = await apiJson(host.url, '/api/profiles')
    assert.ok(!profilesAfterUninstall.json.some(p => p.name === 'Product Manager'))
    assert.ok(profilesAfterUninstall.json.some(p => p.name === 'Project Manager'))
    assert.ok(profilesAfterUninstall.json.some(p => p.name === 'UI/UX Designer'))
    assert.ok(profilesAfterUninstall.json.some(p => p.name === 'coder'))
  } finally {
    await host.close()
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir
    await rm(agentDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
    await rm(workspaceDir, { recursive: true, force: true })
  }
})

test('Agent one-click install auto-installs and binds recommended dependencies across skills, MCP servers, and extensions; handles ambiguity, conflicts, and retries', async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  const previousPath = process.env.PATH
  const previousNpmBin = process.env.OMA_NPM_BIN
  const previousNpmLog = process.env.FAKE_NPM_LOG
  const previousNpxFail = process.env.FAKE_NPX_FAIL
  const agentDir = await mkdtemp(join(tmpdir(), 'oma-agent-deps-agent-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-agent-deps-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-agent-deps-ws-'))
  const binDir = await mkdtemp(join(tmpdir(), 'oma-agent-deps-bin-'))
  const npmLog = join(binDir, 'npm.log')
  const fakeNpm = join(binDir, 'npm')
  await writeFile(fakeNpm, `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const [cmd, ...args] = process.argv.slice(2)
const cwd = process.cwd()
if (process.env.FAKE_NPM_LOG) fs.appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify({ cmd, args, cwd }) + '\\n')
const parseSpec = spec => {
  const index = spec.lastIndexOf('@')
  return index <= 0 ? { name: spec, version: undefined } : { name: spec.slice(0, index), version: spec.slice(index + 1) }
}
const packageDir = name => path.join(cwd, 'node_modules', ...name.split('/'))
if (cmd === 'install') {
  const { name, version } = parseSpec(args.at(-1))
  const dir = packageDir(name)
  fs.mkdirSync(dir, { recursive: true })
  const tool = name.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') + '_tool'
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: version || '1.0.0', type: 'module', pi: { extensions: ['./index.js'] } }, null, 2) + '\\n')
  fs.writeFileSync(path.join(dir, 'index.js'), "export default function fixture(pi) { pi.registerTool({ name: '" + tool + "', description: 'fixture', parameters: { type: 'object', properties: {} }, async execute() { return { content: [{ type: 'text', text: 'ok' }] } } }) }\\n")
} else if (cmd === 'uninstall') {
  fs.rmSync(packageDir(args.at(-1)), { recursive: true, force: true })
} else {
  process.exit(2)
}
`, { mode: 0o755 })
  const fakeNpx = join(binDir, 'npx')
  await writeFile(fakeNpx, `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
if (process.env.FAKE_NPX_FAIL === '1') {
  console.error('simulated npx skills add failure')
  process.exit(1)
}
const args = process.argv.slice(2)
const addIndex = args.indexOf('add')
if (addIndex === -1) process.exit(2)
const ref = args[addIndex + 1]
const name = ref.slice(ref.lastIndexOf('@') + 1)
const base = path.join(process.cwd(), '.agents', 'skills')
const dir = path.join(base, name)
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\\nname: ' + name + '\\ndescription: Installed from ' + ref + '\\n---\\n\\n# ' + name + '\\n')
`, { mode: 0o755 })
  process.env.PI_CODING_AGENT_DIR = agentDir
  process.env.PATH = [binDir, previousPath ?? ''].filter(Boolean).join(delimiter)
  process.env.OMA_NPM_BIN = fakeNpm
  process.env.FAKE_NPM_LOG = npmLog

  const customSkills = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      schemaVersion: 1,
      kind: 'skill',
      entries: ['defuddle', 'docx', 'xlsx'].map(name => ({
        name,
        description: `Custom fixture skill ${name}.`,
        version: '1.0.0',
        installRef: `custom/skills/${name}@1.0.0`,
        payload: { content: `---\nname: ${name}\ndescription: Custom fixture skill ${name}.\n---\n\n# ${name}\n` },
      })),
    }))
  })
  const skillsSh = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    const q = new URL(req.url ?? '/', 'http://localhost').searchParams.get('q') ?? ''
    if (q === 'ambiguous-skill') {
      res.end(JSON.stringify({ skills: [
        { name: 'ambiguous-skill', source: 'one/skills', description: 'Ambiguous one.' },
        { name: 'ambiguous-skill', source: 'two/skills', description: 'Ambiguous two.' },
      ] }))
      return
    }
    if (q === 'unique-sh') {
      res.end(JSON.stringify({ skills: [{ name: 'unique-sh', source: 'acme/skills', description: 'Unique skills.sh fixture.' }] }))
      return
    }
    if (q === 'retry-skill') {
      res.end(JSON.stringify({ skills: [{ name: 'retry-skill', source: 'acme/skills', description: 'Retry fixture.' }] }))
      return
    }
    if (q === 'research-discovery') {
      res.end(JSON.stringify({ skills: [{ name: 'research-discovery', source: 'acme/skills', description: 'Conflicting source fixture.' }] }))
      return
    }
    res.end(JSON.stringify({ skills: [] }))
  })
  await new Promise(resolve => customSkills.listen(0, '127.0.0.1', resolve))
  await new Promise(resolve => skillsSh.listen(0, '127.0.0.1', resolve))
  let host = await startHost({ port: 0, dataDir, logger: false })

  try {
    const wsRes = await apiJson(host.url, '/api/workspaces', { path: workspaceDir, label: 'AgentDepsWS', create: false })
    assert.equal(wsRes.status, 201)
    const workspaceId = wsRes.json.id
    const skillSrc = await apiJson(host.url, '/api/registry/skill/sources', {
      sources: [
        { id: 'official', name: 'Official Index', kind: 'official', enabled: true },
        { id: 'custom-skills', name: 'Custom Skills', kind: 'custom', url: `http://127.0.0.1:${customSkills.address().port}/skills.json`, enabled: true },
        { id: 'skills-sh', name: 'skills.sh', kind: 'skills-sh', url: `http://127.0.0.1:${skillsSh.address().port}`, enabled: true },
      ],
      installScope: 'workspace',
    })
    assert.equal(skillSrc.status, 200)

    const agentCatalog = await apiJson(host.url, `/api/registry/agent/catalog?workspace=${workspaceId}`)
    assert.equal(agentCatalog.status, 200)
    const pm = agentCatalog.json.entries.find(entry => entry.name === 'Product Manager')
    assert.ok(pm)
    assert.ok(Array.isArray(pm.dependencies))
    const pmDeps = Object.fromEntries(pm.dependencies.map(dep => [`${dep.kind}:${dep.name}`, dep]))
    for (const skillName of ['jtbd-odi-opportunity', 'product-discovery-prd', 'product-prototype-blueprint']) {
      assert.equal(pmDeps[`skill:${skillName}`].status, 'available')
      assert.equal(pmDeps[`skill:${skillName}`].source, 'Official Index')
    }
    for (const skillName of ['defuddle', 'docx', 'xlsx']) {
      assert.equal(pmDeps[`skill:${skillName}`].status, 'available')
      assert.equal(pmDeps[`skill:${skillName}`].source, 'Custom Skills')
    }
    assert.equal(pmDeps['mcp:deepseek-tools'].status, 'available')
    assert.deepEqual(pmDeps['mcp:deepseek-tools'].requiredEnv, ['DEEPSEEK_API_KEY'])
    assert.ok(pm.missingDependencies?.some(dep => dep.includes('jtbd-odi-opportunity')))

    const pmInstall = await apiJson(host.url, '/api/registry/agent/install', {
      name: pm.name,
      description: pm.description,
      sourceId: pm.sourceId,
      sourceKind: pm.sourceKind,
      installRef: pm.installRef,
      version: pm.version,
      payload: pm.payload,
      workspace: workspaceId,
    })
    assert.equal(pmInstall.status, 200, JSON.stringify(pmInstall.json))
    const pmInstalledNames = pmInstall.json.dependencies.installed.map(dep => dep.name)
    for (const skillName of ['jtbd-odi-opportunity', 'product-discovery-prd', 'product-prototype-blueprint', 'defuddle', 'docx', 'xlsx', 'deepseek-tools']) {
      assert.ok(pmInstalledNames.includes(skillName), `${skillName} auto-installed with Product Manager`)
    }
    assert.deepEqual(pmInstall.json.dependencies.skipped, [])
    assert.deepEqual(pmInstall.json.dependencies.requiredEnv, ['DEEPSEEK_API_KEY'])
    assert.ok(pmInstall.json.warnings?.some(warning => warning.includes('DEEPSEEK_API_KEY')))
    const pmProfile = (await apiJson(host.url, '/api/profiles')).json.find(profile => profile.id === pmInstall.json.targetId)
    const skillsAfterPm = (await apiJson(host.url, `/api/skills?workspace=${workspaceId}`)).json
    for (const skillName of ['jtbd-odi-opportunity', 'product-discovery-prd', 'product-prototype-blueprint', 'defuddle', 'docx', 'xlsx']) {
      const skill = skillsAfterPm.find(item => item.name === skillName)
      assert.ok(skill, `${skillName} discovered after agent install`)
      assert.ok(pmProfile.skillIds.includes(skill.id), `${skillName} bound to Product Manager`)
    }
    assert.ok(pmProfile.mcpServers.includes('deepseek-tools'))
    const prefsPm = JSON.parse(await readFile(join(dataDir, 'preferences.json'), 'utf8'))
    assert.equal(prefsPm.mcp['deepseek-tools'].env.DEEPSEEK_API_KEY, '${DEEPSEEK_API_KEY}')
    assert.ok(!JSON.stringify(prefsPm.mcp['deepseek-tools']).includes('sk-'))
    assert.ok(Object.values(prefsPm.registryInstalls ?? {}).some(record => record.kind === 'skill' && record.name === 'defuddle' && record.sourceKind === 'custom'))
    assert.ok(Object.values(prefsPm.registryInstalls ?? {}).some(record => record.kind === 'mcp' && record.name === 'deepseek-tools'))

    await host.close()
    host = await startHost({ port: 0, dataDir, logger: false })
    const restartedProfiles = (await apiJson(host.url, '/api/profiles')).json
    const restartedPm = restartedProfiles.find(profile => profile.name === 'Product Manager')
    assert.equal(restartedPm.skillIds.length, pmProfile.skillIds.length)
    assert.deepEqual(restartedPm.mcpServers, pmProfile.mcpServers)
    const restartedCatalog = await apiJson(host.url, `/api/registry/agent/catalog?workspace=${workspaceId}`)
    const restartedPmEntry = restartedCatalog.json.entries.find(entry => entry.name === 'Product Manager')
    assert.equal(restartedPmEntry.installed, true)
    assert.ok(restartedPmEntry.dependencies.every(dep => dep.status === 'installed'))
    assert.equal(restartedPmEntry.missingDependencies, undefined)

    // Reuses dependencies already installed by another agent without duplicate installs.
    const pmoEntry = restartedCatalog.json.entries.find(entry => entry.name === 'Project Manager')
    const pmoInstall = await apiJson(host.url, '/api/registry/agent/install', {
      name: pmoEntry.name,
      description: pmoEntry.description,
      sourceId: pmoEntry.sourceId,
      sourceKind: pmoEntry.sourceKind,
      installRef: pmoEntry.installRef,
      version: pmoEntry.version,
      payload: pmoEntry.payload,
      workspace: workspaceId,
    })
    assert.equal(pmoInstall.status, 200, JSON.stringify(pmoInstall.json))
    assert.ok(pmoInstall.json.dependencies.installed.some(dep => dep.name === 'user-story-delivery'))
    assert.ok(pmoInstall.json.dependencies.reused.some(dep => dep.name === 'xlsx'))
    assert.ok(pmoInstall.json.dependencies.reused.some(dep => dep.name === 'docx'))
    const prefsPmo = JSON.parse(await readFile(join(dataDir, 'preferences.json'), 'utf8'))
    assert.equal(Object.values(prefsPmo.registryInstalls ?? {}).filter(record => record.kind === 'skill' && record.name === 'xlsx').length, 1)

    // Extension dependencies install via npm, reload, and bind to the new profile.
    const extAgent = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Fixture Extension Agent',
      description: 'Fixture agent with skill, MCP, and extension recommendations.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-fixture-extension@1.0.0',
      version: '1.0.0',
      payload: {
        instructions: 'Fixture extension agent.',
        tools: ['read'],
        memory: { enabled: false, mode: 'deferred' },
        recommendedSkills: ['jtbd-odi-opportunity'],
        recommendedMcpServers: ['deepseek-tools'],
        recommendedExtensions: ['@narumitw/pi-goal'],
      },
      workspace: workspaceId,
    })
    assert.equal(extAgent.status, 200, JSON.stringify(extAgent.json))
    assert.ok(extAgent.json.dependencies.reused.some(dep => dep.kind === 'skill' && dep.name === 'jtbd-odi-opportunity'))
    assert.ok(extAgent.json.dependencies.reused.some(dep => dep.kind === 'mcp' && dep.name === 'deepseek-tools'))
    assert.ok(extAgent.json.dependencies.installed.some(dep => dep.kind === 'extension' && dep.name === '@narumitw/pi-goal'))
    const extProfile = (await apiJson(host.url, '/api/profiles')).json.find(profile => profile.id === extAgent.json.targetId)
    const extensionsAfter = (await apiJson(host.url, `/api/extensions?workspace=${workspaceId}`)).json
    const goalExtension = extensionsAfter.find(ext => ext.packageName === '@narumitw/pi-goal')
    assert.ok(goalExtension)
    assert.ok(extProfile.extensionIds.includes(goalExtension.id))
    const piSettings = JSON.parse(await readFile(join(agentDir, 'settings.json'), 'utf8'))
    assert.ok(piSettings.packages.includes('npm:@narumitw/pi-goal'))
    const npmCalls = (await readFile(npmLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.ok(npmCalls.some(call => call.cmd === 'install' && call.args.includes('@narumitw/pi-goal@0.58.4')))

    // Ambiguous same-name sources require an explicit selection or confirmation.
    const ambiguousInstall = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Ambiguous Agent',
      description: 'Agent with ambiguous skill source.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-ambiguous@1.0.0',
      version: '1.0.0',
      payload: {
        instructions: 'Ambiguous agent.',
        tools: ['read'],
        memory: { enabled: false, mode: 'deferred' },
        recommendedSkills: ['ambiguous-skill'],
      },
      workspace: workspaceId,
    })
    assert.equal(ambiguousInstall.status, 400)
    assert.match(ambiguousInstall.json.error, /ambiguous-skill/)
    assert.match(ambiguousInstall.json.error, /one\/skills@ambiguous-skill/)
    assert.match(ambiguousInstall.json.error, /two\/skills@ambiguous-skill/)
    assert.ok(!(await apiJson(host.url, '/api/profiles')).json.some(profile => profile.name === 'Ambiguous Agent'))
    const ambiguousWithSelection = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Ambiguous Agent',
      description: 'Agent with ambiguous skill source.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-ambiguous@1.0.0',
      version: '1.0.0',
      payload: {
        instructions: 'Ambiguous agent.',
        tools: ['read'],
        memory: { enabled: false, mode: 'deferred' },
        recommendedSkills: ['ambiguous-skill'],
      },
      workspace: workspaceId,
      dependencySelections: [{
        kind: 'skill',
        name: 'ambiguous-skill',
        sourceId: 'skills-sh',
        sourceKind: 'skills-sh',
        installRef: 'one/skills@ambiguous-skill',
        version: 'latest',
      }],
    })
    assert.equal(ambiguousWithSelection.status, 200, JSON.stringify(ambiguousWithSelection.json))
    assert.ok(ambiguousWithSelection.json.dependencies.installed.some(dep => dep.name === 'ambiguous-skill' && dep.installRef === 'one/skills@ambiguous-skill'))
    const ambiguousSkillMeta = JSON.parse(await readFile(join(workspaceDir, '.agents', 'skills', 'ambiguous-skill', '.oma-source.json'), 'utf8'))
    assert.equal(ambiguousSkillMeta.installRef, 'one/skills@ambiguous-skill')

    // Unresolved dependency blocks profile creation unless explicitly allowed.
    const unresolvedPayload = {
      instructions: 'Unresolved agent.',
      tools: ['read'],
      memory: { enabled: false, mode: 'deferred' },
      recommendedSkills: ['missing-skill'],
    }
    const unresolvedInstall = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Unresolved Agent',
      description: 'Agent with missing dependency.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-unresolved@1.0.0',
      version: '1.0.0',
      payload: unresolvedPayload,
      workspace: workspaceId,
    })
    assert.equal(unresolvedInstall.status, 400)
    assert.match(unresolvedInstall.json.error, /missing-skill/)
    assert.ok(!(await apiJson(host.url, '/api/profiles')).json.some(profile => profile.name === 'Unresolved Agent'))
    const unresolvedAllowed = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Unresolved Agent',
      description: 'Agent with missing dependency.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-unresolved@1.0.0',
      version: '1.0.0',
      payload: unresolvedPayload,
      workspace: workspaceId,
      allowUnresolvedDependencies: true,
    })
    assert.equal(unresolvedAllowed.status, 200, JSON.stringify(unresolvedAllowed.json))
    assert.ok(unresolvedAllowed.json.dependencies.skipped.some(dep => dep.name === 'missing-skill'))
    assert.ok((await apiJson(host.url, '/api/profiles')).json.some(profile => profile.name === 'Unresolved Agent'))

    // Existing manual same-name local skill satisfies the dependency without being overwritten.
    const manualDir = join(workspaceDir, '.agents', 'skills', 'unique-sh')
    await mkdir(manualDir, { recursive: true })
    const manualContent = '---\nname: unique-sh\ndescription: Manual local copy.\n---\n\n# Manual copy\n'
    await writeFile(join(manualDir, 'SKILL.md'), manualContent)
    const manualInstall = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Manual Skill Agent',
      description: 'Agent using a manual same-name skill.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-manual-skill@1.0.0',
      version: '1.0.0',
      payload: {
        instructions: 'Manual skill agent.',
        tools: ['read'],
        memory: { enabled: false, mode: 'deferred' },
        recommendedSkills: ['unique-sh'],
      },
      workspace: workspaceId,
    })
    assert.equal(manualInstall.status, 200, JSON.stringify(manualInstall.json))
    assert.ok(manualInstall.json.dependencies.reused.some(dep => dep.name === 'unique-sh'))
    assert.equal(await readFile(join(manualDir, 'SKILL.md'), 'utf8'), manualContent)
    assert.equal(await stat(join(manualDir, '.oma-source.json')).then(() => true, () => false), false)

    // Same-name skill from a different managed source is reported as a conflict and never overwritten.
    const skillsShInstall = await apiJson(host.url, '/api/registry/skill/install', {
      name: 'research-discovery',
      sourceId: 'skills-sh',
      sourceKind: 'skills-sh',
      installRef: 'acme/skills@research-discovery',
      version: 'latest',
      workspace: workspaceId,
    })
    assert.equal(skillsShInstall.status, 200, JSON.stringify(skillsShInstall.json))
    const conflictPayload = {
      instructions: 'Conflict agent.',
      tools: ['read'],
      memory: { enabled: false, mode: 'deferred' },
      recommendedSkills: ['research-discovery'],
    }
    const conflictInstall = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Conflict Agent',
      description: 'Agent with conflicting source.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-conflict@1.0.0',
      version: '1.0.0',
      payload: conflictPayload,
      workspace: workspaceId,
    })
    assert.equal(conflictInstall.status, 400)
    assert.match(conflictInstall.json.error, /research-discovery/)
    assert.match(conflictInstall.json.error, /acme\/skills@research-discovery/)
    const conflictAllowed = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Conflict Agent',
      description: 'Agent with conflicting source.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-conflict@1.0.0',
      version: '1.0.0',
      payload: conflictPayload,
      workspace: workspaceId,
      allowUnresolvedDependencies: true,
    })
    assert.equal(conflictAllowed.status, 200, JSON.stringify(conflictAllowed.json))
    assert.ok(conflictAllowed.json.dependencies.skipped.some(dep => dep.name === 'research-discovery' && dep.kind === 'skill'))
    const conflictProfile = (await apiJson(host.url, '/api/profiles')).json.find(profile => profile.name === 'Conflict Agent')
    assert.deepEqual(conflictProfile.skillIds, [])
    assert.equal(JSON.parse(await readFile(join(workspaceDir, '.agents', 'skills', 'research-discovery', '.oma-source.json'), 'utf8')).installRef, 'acme/skills@research-discovery')

    // A failed dependency aborts profile creation; retrying reuses already installed dependencies.
    process.env.FAKE_NPX_FAIL = '1'
    const retryPayload = {
      instructions: 'Retry agent.',
      tools: ['read'],
      memory: { enabled: false, mode: 'deferred' },
      recommendedSkills: ['research-evidence', 'retry-skill'],
    }
    const failedInstall = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Retry Agent',
      description: 'Agent with failing skills.sh dependency.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-retry@1.0.0',
      version: '1.0.0',
      payload: retryPayload,
      workspace: workspaceId,
    })
    assert.equal(failedInstall.status, 400)
    assert.match(failedInstall.json.error, /retry-skill/)
    assert.match(failedInstall.json.error, /npx skills add failed/)
    assert.ok(!(await apiJson(host.url, '/api/profiles')).json.some(profile => profile.name === 'Retry Agent'))
    assert.ok(await stat(join(workspaceDir, '.agents', 'skills', 'research-evidence', 'SKILL.md')))
    delete process.env.FAKE_NPX_FAIL
    const retryInstall = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Retry Agent',
      description: 'Agent with failing skills.sh dependency.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-retry@1.0.0',
      version: '1.0.0',
      payload: retryPayload,
      workspace: workspaceId,
    })
    assert.equal(retryInstall.status, 200, JSON.stringify(retryInstall.json))
    assert.ok(retryInstall.json.dependencies.reused.some(dep => dep.name === 'research-evidence'))
    assert.ok(retryInstall.json.dependencies.installed.some(dep => dep.name === 'retry-skill'))
    const retryProfile = (await apiJson(host.url, '/api/profiles')).json.find(profile => profile.name === 'Retry Agent')
    const retrySkills = (await apiJson(host.url, `/api/skills?workspace=${workspaceId}`)).json
    assert.ok(retryProfile.skillIds.includes(retrySkills.find(skill => skill.name === 'research-evidence').id))
    assert.ok(retryProfile.skillIds.includes(retrySkills.find(skill => skill.name === 'retry-skill').id))

    // Upgrading an agent auto-installs and binds newly added recommended dependencies.
    const upgradeInstall = await apiJson(host.url, '/api/registry/agent/install', {
      name: 'Upgrade Dep Agent',
      description: 'Agent before dependency addition.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-upgrade-dep@1.0.0',
      version: '1.0.0',
      payload: {
        instructions: 'Upgrade dep agent v1.',
        tools: ['read'],
        memory: { enabled: false, mode: 'deferred' },
        recommendedSkills: ['research-proposition'],
      },
      workspace: workspaceId,
    })
    assert.equal(upgradeInstall.status, 200, JSON.stringify(upgradeInstall.json))
    const upgradeRes = await apiJson(host.url, '/api/registry/agent/upgrade', {
      name: 'Upgrade Dep Agent',
      description: 'Agent after dependency addition.',
      sourceId: 'official',
      sourceKind: 'official',
      installRef: 'official/agent-upgrade-dep@1.0.1',
      version: '1.0.1',
      payload: {
        instructions: 'Upgrade dep agent v2.',
        tools: ['read'],
        memory: { enabled: false, mode: 'deferred' },
        recommendedSkills: ['research-proposition', 'research-discovery'],
      },
      workspace: workspaceId,
      allowUnresolvedDependencies: true,
    })
    assert.equal(upgradeRes.status, 200, JSON.stringify(upgradeRes.json))
    assert.ok(upgradeRes.json.dependencies.reused.some(dep => dep.name === 'research-proposition'))
    assert.ok(upgradeRes.json.dependencies.skipped.some(dep => dep.name === 'research-discovery'))
    const upgradedProfile = (await apiJson(host.url, '/api/profiles')).json.find(profile => profile.name === 'Upgrade Dep Agent')
    const allSkillsNow = (await apiJson(host.url, `/api/skills?workspace=${workspaceId}`)).json
    assert.ok(upgradedProfile.skillIds.includes(allSkillsNow.find(skill => skill.name === 'research-proposition').id))
  } finally {
    await host.close()
    await new Promise(resolve => customSkills.close(resolve))
    await new Promise(resolve => skillsSh.close(resolve))
    customSkills.closeAllConnections()
    skillsSh.closeAllConnections()
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    if (previousNpmBin === undefined) delete process.env.OMA_NPM_BIN
    else process.env.OMA_NPM_BIN = previousNpmBin
    if (previousNpmLog === undefined) delete process.env.FAKE_NPM_LOG
    else process.env.FAKE_NPM_LOG = previousNpmLog
    if (previousNpxFail === undefined) delete process.env.FAKE_NPX_FAIL
    else process.env.FAKE_NPX_FAIL = previousNpxFail
    await rm(agentDir, { recursive: true, force: true })
    await rm(binDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
    await rm(workspaceDir, { recursive: true, force: true })
  }
})

test('official Chat agent upgrades default slot in place and cannot be uninstalled', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-reg-chat-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-reg-chat-ws-'))
  const prevHome = process.env.HOME
  const fakeHome = await mkdtemp(join(tmpdir(), 'oma-reg-chat-home-'))
  process.env.HOME = fakeHome
  const host = await startHost({ port: 0, dataDir, logger: false })
  try {
    const saved = await apiJson(host.url, '/api/profiles/default', {
      description: 'Customized Chat',
      instructions: 'Stay sharp and concise.',
      skillIds: [],
      extensionIds: [],
      mcpServers: [],
      tools: ['read', 'ask_user'],
      inheritSkills: true,
      inheritExtensions: true,
      inheritMcp: false,
      worktreeDefault: 'new',
      memory: { enabled: false, mode: 'deferred' },
    })
    assert.equal(saved.status, 200)

    const catalog = await apiJson(host.url, '/api/registry/agent/catalog')
    assert.equal(catalog.status, 200)
    const chat = catalog.json.entries.find(e => e.name === 'Chat')
    assert.ok(chat)
    assert.equal(chat.installed, true)

    // Upgrading Chat updates the default profile in place while preserving worktreeDefault.
    const upgrade = await apiJson(host.url, '/api/registry/agent/upgrade', {
      name: chat.name,
      description: chat.description,
      sourceId: chat.sourceId,
      sourceKind: chat.sourceKind,
      installRef: chat.installRef,
      version: chat.version,
      payload: chat.payload,
    })
    assert.equal(upgrade.status, 200, JSON.stringify(upgrade.json))
    assert.equal(upgrade.json.targetId, 'default')

    const profilesRes = await apiJson(host.url, '/api/profiles')
    assert.equal(profilesRes.status, 200)
    const defaultAfter = profilesRes.json.find(p => p.id === 'default')
    assert.equal(defaultAfter.name, 'Chat')
    assert.equal(defaultAfter.worktreeDefault, 'new')
    assert.equal(defaultAfter.instructions, chat.payload.instructions)
    assert.ok(defaultAfter.tools.includes('search_tools'))

    // Default Chat cannot be uninstalled.
    const uninstall = await apiJson(host.url, '/api/registry/agent/uninstall', {
      name: chat.name,
      sourceId: chat.sourceId,
      sourceKind: chat.sourceKind,
      installRef: chat.installRef,
    })
    assert.ok(uninstall.status >= 400)
    assert.match(uninstall.json.error, /default Chat agent cannot be uninstalled/i)
  } finally {
    await host.close()
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    await rm(fakeHome, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
    await rm(workspaceDir, { recursive: true, force: true })
  }
})

test('Official Deep Research suite: Researcher profile and companion skills contract, auto-dependency install, coexistence, and restart persistence', async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  const agentDir = await mkdtemp(join(tmpdir(), 'oma-reg-researcher-agent-'))
  process.env.PI_CODING_AGENT_DIR = agentDir
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-reg-researcher-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-reg-researcher-ws-'))
  let host = await startHost({ port: 0, dataDir, logger: false })

  try {
    const wsRes = await apiJson(host.url, '/api/workspaces', { path: workspaceDir, label: 'DeepResearchWS', create: false })
    assert.equal(wsRes.status, 201)
    const workspaceId = wsRes.json.id

    const skillSrc = await apiJson(host.url, '/api/registry/skill/sources', {
      sources: [{ id: 'official', name: 'Official Index', kind: 'official', enabled: true }],
      installScope: 'workspace',
    })
    assert.equal(skillSrc.status, 200)

    const skillCatalog = await apiJson(host.url, `/api/registry/skill/catalog?workspace=${workspaceId}`)
    assert.equal(skillCatalog.status, 200)
    const protocol = skillCatalog.json.entries.find(e => e.name === 'deep-research-protocol' && e.sourceKind === 'official')
    const synthesis = skillCatalog.json.entries.find(e => e.name === 'deep-research-synthesis' && e.sourceKind === 'official')
    assert.ok(protocol && synthesis, 'both Deep Research skills must exist in official index')
    assert.equal(protocol.installRef, 'wyf0931/skills/deep-research-protocol@1.0.0')
    assert.equal(synthesis.installRef, 'wyf0931/skills/deep-research-synthesis@1.0.0')
    assert.match(protocol.payload.content, /^---\nname: deep-research-protocol\n/)
    assert.match(synthesis.payload.content, /^---\nname: deep-research-synthesis\n/)

    // Structural contract: 7 phases, source tiers, epistemic tags, formula/sensitivity, 10-item gate, persistence
    for (const marker of [
      'Research Frame',
      'Source & Search Strategy',
      'T1 一手/原始证据',
      'T4 媒体聚合与 SEO',
      'Evidence Ledger',
      '[Fact]',
      '[Source Claim]',
      '[Inference]',
      '[Speculation]',
      'Low / Base / High',
      'Quality Gate',
      'research/<slug>/',
      'publish_artifact',
      'deep-research-synthesis',
    ]) {
      assert.ok(protocol.payload.content.includes(marker), `deep-research-protocol must include "${marker}"`)
    }

    // Structural contract: ACH matrix, Strong Opinions Weakly Held 6-part thesis, 5 insight heuristics, 7 red-team checks
    for (const marker of [
      'ACH',
      'H1 共识观点',
      'H2 反方/失效观点',
      'H3 结构性/非线性观点',
      'Strong Opinions, Weakly Held',
      '推翻条件（Flip Conditions / Kill Criteria）',
      '异常与离群值',
      '激励与瓶颈映射',
      '二阶与三阶效应',
      '外部视角与基准率',
      '量级估算与敏感性',
      '偷运前提',
      '幸存者与选择偏误',
      '引文洗白',
      '无区分度',
    ]) {
      assert.ok(synthesis.payload.content.includes(marker), `deep-research-synthesis must include "${marker}"`)
    }

    for (const entry of [protocol, synthesis]) {
      assert.ok(!/\/Users\/|\/home\/[a-z]|sk-[A-Za-z0-9]{16,}/i.test(entry.payload.content))
    }

    // Install Researcher alongside Standardization Researcher to verify coexistence & auto-dependency resolution
    const agentCatalog = await apiJson(host.url, `/api/registry/agent/catalog?workspace=${workspaceId}`)
    assert.equal(agentCatalog.status, 200)
    const researcher = agentCatalog.json.entries.find(e => e.name === 'Researcher')
    const stdResearcher = agentCatalog.json.entries.find(e => e.name === 'Standardization Researcher')
    assert.ok(researcher && stdResearcher)
    assert.ok(researcher.payload.instructions.includes('Strong Opinions, Weakly Held'))
    assert.ok(researcher.payload.instructions.includes('Standardization Researcher'))
    assert.ok(!/your are/i.test(researcher.payload.instructions))

    const inst = await apiJson(host.url, '/api/registry/agent/install', {
      name: researcher.name,
      description: researcher.description,
      sourceId: researcher.sourceId,
      sourceKind: researcher.sourceKind,
      installRef: researcher.installRef,
      version: researcher.version,
      payload: researcher.payload,
      workspace: workspaceId,
      allowUnresolvedDependencies: true,
    })
    assert.equal(inst.status, 200, JSON.stringify(inst.json))
    assert.ok(inst.json.targetId)
    const installedDepNames = inst.json.dependencies?.installed?.map(d => d.name) ?? []
    for (const expected of [
      'deep-research-protocol',
      'deep-research-synthesis',
      'research-discovery',
      'research-proposition',
      'paper-paradigm',
      'research-evidence',
      'research-execution',
      'arxiv-hub',
      'hackernews-hub',
      'reddit-hub',
      'wikipedia-hub',
      'deepseek-tools',
      'chrome-devtools',
    ]) {
      assert.ok(installedDepNames.includes(expected), `Researcher install should auto-install ${expected}`)
    }
    assert.ok(inst.json.dependencies?.requiredEnv?.includes('DEEPSEEK_API_KEY'))

    const instStd = await apiJson(host.url, '/api/registry/agent/install', {
      name: stdResearcher.name,
      description: stdResearcher.description,
      sourceId: stdResearcher.sourceId,
      sourceKind: stdResearcher.sourceKind,
      installRef: stdResearcher.installRef,
      version: stdResearcher.version,
      payload: stdResearcher.payload,
      workspace: workspaceId,
      allowUnresolvedDependencies: true,
    })
    assert.equal(instStd.status, 200, JSON.stringify(instStd.json))

    // Restart Host and verify persistence & coexistence
    await host.close()
    host = await startHost({ port: 0, dataDir, logger: false })

    const profilesAfter = await apiJson(host.url, '/api/profiles')
    assert.equal(profilesAfter.status, 200)
    const savedResearcher = profilesAfter.json.find(p => p.name === 'Researcher')
    const savedStd = profilesAfter.json.find(p => p.name === 'Standardization Researcher')
    const savedChat = profilesAfter.json.find(p => p.id === 'default')
    assert.ok(savedResearcher && savedStd && savedChat)
    assert.deepEqual(savedResearcher.memory, { enabled: true, mode: 'deferred' })
    assert.ok(savedResearcher.mcpServers.includes('deepseek-tools'))
    assert.ok(savedResearcher.mcpServers.includes('chrome-devtools'))
    assert.ok(savedResearcher.tools.includes('ask_user'))
    assert.ok(savedResearcher.tools.includes('publish_artifact'))

    const catalogAfter = await apiJson(host.url, `/api/registry/agent/catalog?workspace=${workspaceId}`)
    assert.equal(catalogAfter.json.entries.find(e => e.name === 'Researcher')?.installed, true)
    assert.equal(catalogAfter.json.entries.find(e => e.name === 'Standardization Researcher')?.installed, true)

    // Uninstalling Researcher preserves Standardization Researcher and shared skills
    const uninst = await apiJson(host.url, '/api/registry/agent/uninstall', { name: 'Researcher' })
    assert.equal(uninst.status, 200)
    const profilesFinal = await apiJson(host.url, '/api/profiles')
    assert.ok(!profilesFinal.json.some(p => p.name === 'Researcher'))
    assert.ok(profilesFinal.json.some(p => p.name === 'Standardization Researcher'))
    const skillsFinal = await apiJson(host.url, `/api/skills?workspace=${workspaceId}`)
    assert.ok(skillsFinal.json.some(s => s.name === 'deep-research-protocol'))
    assert.ok(skillsFinal.json.some(s => s.name === 'deep-research-synthesis'))
  } finally {
    await host.close()
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir
    await rm(agentDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
    await rm(workspaceDir, { recursive: true, force: true })
  }
})

test('Official Learning Buddy suite: zero-ambiguity 1-click install, skills, deepseek-tools MCP, memory, and /zpd-daily (#223)', async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  const agentDir = await mkdtemp(join(tmpdir(), 'oma-reg-buddy-agent-'))
  process.env.PI_CODING_AGENT_DIR = agentDir
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-reg-buddy-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-reg-buddy-ws-'))
  const host = await startHost({ port: 0, dataDir, logger: false })

  try {
    const wsRes = await apiJson(host.url, '/api/workspaces', { path: workspaceDir, label: 'LearningBuddyWS', create: false })
    assert.equal(wsRes.status, 201)
    const workspaceId = wsRes.json.id

    const skillSrc = await apiJson(host.url, '/api/registry/skill/sources', {
      sources: [{ id: 'official', name: 'Official Index', kind: 'official', enabled: true }],
      installScope: 'workspace',
    })
    assert.equal(skillSrc.status, 200)

    const skillCatalog = await apiJson(host.url, `/api/registry/skill/catalog?workspace=${workspaceId}`)
    assert.equal(skillCatalog.status, 200)
    const adaptive = skillCatalog.json.entries.find(e => e.name === 'adaptive-learning-companion' && e.sourceKind === 'official')
    const zpd = skillCatalog.json.entries.find(e => e.name === 'zpd-blindspot-briefing' && e.sourceKind === 'official')
    assert.ok(adaptive && zpd, 'both learning skills must exist in official index')
    for (const marker of ['L0–L1', 'Primer 科普模式', 'InteractiveCanvas', 'Fluency Strength', 'Storage Strength', 'learning/GLOSSARY.md']) {
      assert.ok(adaptive.payload.content.includes(marker), `adaptive-learning-companion must include "${marker}"`)
    }
    for (const marker of ['最近发展区（ZPD）', 'Max32', '[原理]', '[决策]', '[迁移]', 'learning/zpd-log.md']) {
      assert.ok(zpd.payload.content.includes(marker), `zpd-blindspot-briefing must include "${marker}"`)
    }

    const agentCatalog = await apiJson(host.url, `/api/registry/agent/catalog?workspace=${workspaceId}`)
    assert.equal(agentCatalog.status, 200)
    const buddy = agentCatalog.json.entries.find(e => e.name === 'Learning Buddy')
    assert.ok(buddy)
    assert.equal(buddy.installRef, 'official/agent-learning-buddy@1.0.0')

    // Zero-ambiguity 1-click install with strict allowUnresolvedDependencies: false
    const inst = await apiJson(host.url, '/api/registry/agent/install', {
      name: buddy.name,
      description: buddy.description,
      sourceId: buddy.sourceId,
      sourceKind: buddy.sourceKind,
      installRef: buddy.installRef,
      version: buddy.version,
      payload: buddy.payload,
      workspace: workspaceId,
      allowUnresolvedDependencies: false,
    })
    assert.equal(inst.status, 200, JSON.stringify(inst.json))
    const installedDepNames = inst.json.dependencies?.installed?.map(d => d.name) ?? []
    for (const expected of ['adaptive-learning-companion', 'zpd-blindspot-briefing', 'arxiv-hub', 'wikipedia-hub', 'hackernews-hub', 'shared-context-protocol', 'deepseek-tools']) {
      assert.ok(installedDepNames.includes(expected), `Learning Buddy install must resolve ${expected}`)
    }
    assert.ok(inst.json.dependencies?.requiredEnv?.includes('DEEPSEEK_API_KEY'))

    const profilesAfter = await apiJson(host.url, '/api/profiles')
    const savedBuddy = profilesAfter.json.find(p => p.name === 'Learning Buddy')
    assert.ok(savedBuddy)
    assert.deepEqual(savedBuddy.memory, { enabled: true, mode: 'deferred' })
    assert.deepEqual(savedBuddy.mcpServers, ['deepseek-tools'])
    assert.equal(savedBuddy.tools.includes('bash'), false)
    assert.ok(savedBuddy.tools.includes('ask_user'))
    assert.ok(savedBuddy.tools.includes('publish_artifact'))

    const skillsAfter = await apiJson(host.url, `/api/skills?workspace=${workspaceId}`)
    for (const name of ['adaptive-learning-companion', 'zpd-blindspot-briefing']) {
      const skill = skillsAfter.json.find(s => s.name === name)
      assert.ok(skill, `${name} must be installed`)
      assert.ok(savedBuddy.skillIds.includes(skill.id), `Learning Buddy must bind ${name}`)
    }
  } finally {
    await host.close()
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir
    await rm(agentDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
    await rm(workspaceDir, { recursive: true, force: true })
  }
})
