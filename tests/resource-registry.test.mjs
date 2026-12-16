import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-registry-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-registry-ws-'))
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
    const codeReview = skillCatalog.json.entries.find(e => e.name === 'code-review' && e.sourceKind === 'official')
    const debugging = skillCatalog.json.entries.find(e => e.name === 'systematic-debugging' && e.sourceKind === 'official')
    assert.ok(codeReview && debugging)
    assert.ok(codeReview.preview.includes('# Code Review'))
    assert.ok(codeReview.securityNotice.length > 0)

    for (const entry of [codeReview, debugging]) {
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
    assert.ok(skillsAfter.json.some(s => s.name === 'code-review'))
    assert.ok(skillsAfter.json.some(s => s.name === 'systematic-debugging'))

    // Conflict protection on duplicate install
    const dupSkill = await apiJson(host.url, '/api/registry/skill/install', {
      name: codeReview.name,
      sourceId: codeReview.sourceId,
      sourceKind: codeReview.sourceKind,
      installRef: codeReview.installRef,
      version: codeReview.version,
      payload: codeReview.payload,
      workspace: workspaceId,
    })
    assert.equal(dupSkill.status, 409)

    // Uninstall one skill without affecting the other
    const uninstSkill = await apiJson(host.url, '/api/registry/skill/uninstall', {
      name: 'systematic-debugging',
      workspace: workspaceId,
    })
    assert.equal(uninstSkill.status, 200)
    assert.equal(uninstSkill.json.removed, true)
    const skillsAfterRemove = await apiJson(host.url, `/api/skills?workspace=${workspaceId}`)
    assert.ok(skillsAfterRemove.json.some(s => s.name === 'code-review'))
    assert.ok(!skillsAfterRemove.json.some(s => s.name === 'systematic-debugging'))

    // 2. Commands
    const cmdCatalog = await apiJson(host.url, `/api/registry/command/catalog?workspace=${workspaceId}`)
    assert.equal(cmdCatalog.status, 200)
    const reviewDiff = cmdCatalog.json.entries.find(e => e.name === 'review-diff')
    const explainFile = cmdCatalog.json.entries.find(e => e.name === 'explain-file')
    assert.ok(reviewDiff && explainFile)

    for (const entry of [reviewDiff, explainFile]) {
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
    assert.ok(cmdsAfter.json.commands.some(c => c.name === 'review-diff'))
    assert.ok(cmdsAfter.json.commands.some(c => c.name === 'explain-file'))

    const uninstCmd = await apiJson(host.url, '/api/registry/command/uninstall', { name: 'explain-file' })
    assert.equal(uninstCmd.status, 200)
    const cmdsAfterRemove = await apiJson(host.url, `/api/commands/catalog?workspace=${workspaceId}`)
    assert.ok(cmdsAfterRemove.json.commands.some(c => c.name === 'review-diff'))
    assert.ok(!cmdsAfterRemove.json.commands.some(c => c.name === 'explain-file'))

    // 3. MCP servers (must install disconnected / disabled by default)
    const mcpCatalog = await apiJson(host.url, '/api/registry/mcp/catalog')
    assert.equal(mcpCatalog.status, 200)
    const fsServer = mcpCatalog.json.entries.find(e => e.name === 'filesystem')
    const memServer = mcpCatalog.json.entries.find(e => e.name === 'memory-graph')
    assert.ok(fsServer && memServer)

    for (const entry of [fsServer, memServer]) {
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
    const installedFs = mcpAfter.json.servers.find(s => s.name === 'filesystem')
    assert.ok(installedFs)
    assert.equal(installedFs.source, 'harness')
    assert.equal(installedFs.scope, 'global')
    const profilesBeforeAgent = await apiJson(host.url, '/api/profiles')
    assert.ok(profilesBeforeAgent.json.every(p => !p.mcpServers.includes('filesystem')),
      'MCP server must not be auto-mounted onto any profile on install')

    const uninstMcp = await apiJson(host.url, '/api/registry/mcp/uninstall', { name: 'memory-graph' })
    assert.equal(uninstMcp.status, 200)
    const mcpAfterRemove = await apiJson(host.url, '/api/mcp')
    assert.ok(mcpAfterRemove.json.servers.some(s => s.name === 'filesystem'))
    assert.ok(!mcpAfterRemove.json.servers.some(s => s.name === 'memory-graph'))

    // 4. Extensions
    const extCatalog = await apiJson(host.url, `/api/registry/extension/catalog?workspace=${workspaceId}`)
    assert.equal(extCatalog.status, 200)
    const notesExt = extCatalog.json.entries.find(e => e.name === 'workspace-notes')
    const guardExt = extCatalog.json.entries.find(e => e.name === 'commit-guard')
    assert.ok(notesExt && guardExt)

    for (const entry of [notesExt, guardExt]) {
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
      assert.equal(inst.status, 200)
    }
    const extsAfter = await apiJson(host.url, `/api/extensions?workspace=${workspaceId}`)
    const loadedNotes = extsAfter.json.find(e => e.name === 'workspace-notes')
    assert.ok(loadedNotes)
    assert.ok(loadedNotes.tools.includes('append_workspace_note'))

    const uninstExt = await apiJson(host.url, '/api/registry/extension/uninstall', {
      name: 'commit-guard',
      workspace: workspaceId,
    })
    assert.equal(uninstExt.status, 200)
    const extsAfterRemove = await apiJson(host.url, `/api/extensions?workspace=${workspaceId}`)
    assert.ok(extsAfterRemove.json.some(e => e.name === 'workspace-notes'))
    assert.ok(!extsAfterRemove.json.some(e => e.name === 'commit-guard'))

    // 5. Agents (Profiles) + session creation + missing dependency warning
    const agentCatalog = await apiJson(host.url, `/api/registry/agent/catalog?workspace=${workspaceId}`)
    assert.equal(agentCatalog.status, 200)
    const reviewerAgent = agentCatalog.json.entries.find(e => e.name === 'Code Reviewer')
    const debuggerAgent = agentCatalog.json.entries.find(e => e.name === 'Debug Investigator')
    assert.ok(reviewerAgent && debuggerAgent)
    // systematic-debugging was uninstalled above, so Debug Investigator should warn about it
    assert.ok(debuggerAgent.missingDependencies?.some(d => d.includes('systematic-debugging')))

    const instReviewer = await apiJson(host.url, '/api/registry/agent/install', {
      name: reviewerAgent.name,
      description: reviewerAgent.description,
      sourceId: reviewerAgent.sourceId,
      sourceKind: reviewerAgent.sourceKind,
      installRef: reviewerAgent.installRef,
      version: reviewerAgent.version,
      payload: reviewerAgent.payload,
      workspace: workspaceId,
    })
    assert.equal(instReviewer.status, 200)
    assert.ok(instReviewer.json.targetId)

    // Installed Agent can immediately be used to create a new chat session
    const sessionRes = await apiJson(host.url, '/api/sessions', {
      workspace: workspaceId,
      profile: instReviewer.json.targetId,
    })
    assert.equal(sessionRes.status, 201)
    assert.equal(sessionRes.json.profile?.id, instReviewer.json.targetId)

    const instDebugger = await apiJson(host.url, '/api/registry/agent/install', {
      name: debuggerAgent.name,
      description: debuggerAgent.description,
      sourceId: debuggerAgent.sourceId,
      sourceKind: debuggerAgent.sourceKind,
      installRef: debuggerAgent.installRef,
      version: debuggerAgent.version,
      payload: debuggerAgent.payload,
      workspace: workspaceId,
    })
    assert.equal(instDebugger.status, 200)
    assert.ok(instDebugger.json.warnings?.some(w => w.includes('systematic-debugging')))

    const uninstAgent = await apiJson(host.url, '/api/registry/agent/uninstall', { name: 'Debug Investigator' })
    assert.equal(uninstAgent.status, 200)
    assert.equal(uninstAgent.json.removed, true)
    const profilesAfter = await apiJson(host.url, '/api/profiles')
    assert.ok(profilesAfter.json.some(p => p.name === 'Code Reviewer'))
    assert.ok(!profilesAfter.json.some(p => p.name === 'Debug Investigator'))
  } finally {
    await host.close()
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
    assert.ok(cat1.json.entries.some(e => e.name === 'review-diff' && e.sourceKind === 'official'))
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
