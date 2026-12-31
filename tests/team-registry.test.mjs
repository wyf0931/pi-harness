import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

async function apiJson(base, path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(`${base}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const text = await response.text()
  let parsed
  try { parsed = text ? JSON.parse(text) : undefined } catch { parsed = text }
  return { status: response.status, json: parsed }
}

test('Team registry discovers, installs with auto-resolved agents, protects local edits, persists, and safely uninstalls', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  const fakeHome = await mkdtemp(join(tmpdir(), 'oma-team-reg-home-'))
  try {
    let host = await temporary.start({ home: fakeHome, providerEnv: { PI_CODING_AGENT_DIR: join(fakeHome, '.pi', 'agent') } })
    const { workspaces } = await json(host, '/settings')
    const workspaceId = workspaces[0].id
    await apiJson(host.url, '/api/registry/skill/sources', {
      sources: [{ id: 'official', name: 'Official Index', kind: 'official', enabled: true }],
      installScope: 'workspace',
    })

    const catalog = await apiJson(host.url, `/api/registry/team/catalog?workspace=${workspaceId}`)
    assert.equal(catalog.status, 200)
    assert.equal(catalog.json.entries.length, 2)
    const studio = catalog.json.entries.find(e => e.name === 'Product Delivery Studio')
    const squad = catalog.json.entries.find(e => e.name === 'Engineering Squad')
    assert.ok(studio && squad)
    assert.equal(studio.payload.mode, 'orchestrator')
    assert.equal(studio.payload.leader, 'Chief of Staff')
    assert.equal(studio.payload.members.length, 6)
    assert.deepEqual(studio.payload.budget, { maxDurationMs: 1_800_000, maxTotalTokens: 10_000_000, maxDelegations: 16, maxChildTurns: 100 })
    assert.equal(squad.payload.members.length, 2)
    assert.deepEqual(squad.payload.budget, { maxDurationMs: 1_800_000, maxTotalTokens: 10_000_000, maxDelegations: 10, maxChildTurns: 100 })
    assert.deepEqual(squad.payload.recommendedAgents, ['Chief of Staff', 'coder', 'QA & Eval Engineer'])
    assert.ok(studio.missingDependencies?.some(d => d.includes('Chief of Staff')))
    assert.ok(studio.missingDependencies?.some(d => d.includes('QA & Eval Engineer')))

    // One-click install studio -> auto-installs missing official Agents & maps local UUIDs
    const installed = await apiJson(host.url, '/api/registry/team/install', {
      name: studio.name,
      description: studio.description,
      sourceId: studio.sourceId,
      sourceKind: studio.sourceKind,
      installRef: studio.installRef,
      version: studio.version,
      payload: studio.payload,
      workspace: workspaceId,
    })
    assert.equal(installed.status, 200, JSON.stringify(installed.json))
    assert.ok(installed.json.targetId)

    const teamsAfter = await json(host, '/teams')
    assert.equal(teamsAfter.length, 1)
    assert.equal(teamsAfter[0].name, 'Product Delivery Studio')
    assert.equal(teamsAfter[0].mode, 'orchestrator')
    assert.equal(teamsAfter[0].members.length, 6)

    const profilesAfter = await json(host, '/profiles')
    for (const required of ['Chief of Staff', 'Researcher', 'Product Manager', 'UI/UX Designer', 'Project Manager', 'coder', 'QA & Eval Engineer']) {
      assert.ok(profilesAfter.some(p => p.name === required), `missing auto-installed agent ${required}`)
    }
    const leaderProfile = profilesAfter.find(p => p.name === 'Chief of Staff')
    assert.equal(teamsAfter[0].leaderProfileId, leaderProfile.id)

    // Restart persistence
    await host.stop()
    host = await temporary.start({ home: fakeHome, providerEnv: { PI_CODING_AGENT_DIR: join(fakeHome, '.pi', 'agent') } })
    const teamsRestored = await json(host, '/teams')
    assert.equal(teamsRestored.length, 1)
    assert.equal(teamsRestored[0].name, 'Product Delivery Studio')

    const catalogAfter = await apiJson(host.url, `/api/registry/team/catalog?workspace=${workspaceId}`)
    const studioAfter = catalogAfter.json.entries.find(e => e.name === 'Product Delivery Studio')
    assert.equal(studioAfter.installed, true)
    assert.equal(studioAfter.missingDependencies?.length ?? 0, 0)

    // Uninstall removes Team ONLY, preserves all referenced Agent Profiles
    const removed = await apiJson(host.url, '/api/registry/team/uninstall', {
      name: studio.name,
      scope: 'user',
    })
    assert.equal(removed.status, 200)
    assert.equal(removed.json.removed, true)
    assert.equal((await json(host, '/teams')).length, 0)
    const profilesPostUninstall = await json(host, '/profiles')
    assert.ok(profilesPostUninstall.some(p => p.name === 'Chief of Staff'), 'uninstall team must not delete referenced agents')
    assert.ok(profilesPostUninstall.some(p => p.name === 'QA & Eval Engineer'))
  } finally {
    await temporary.close()
    await rm(fakeHome, { recursive: true, force: true })
  }
})

test('legacy Agent & RAG Delivery Studio and Engineering & RAG Squad migrate idempotently in preferences.json (#211)', async () => {
  const { mkdir, writeFile } = await import('node:fs/promises')
  const temporary = await fixture()
  const fakeHome = await mkdtemp(join(tmpdir(), 'oma-team-migrate-home-'))
  try {
    await mkdir(temporary.data, { recursive: true })
    await writeFile(join(temporary.data, 'preferences.json'), JSON.stringify({
      schemaVersion: 2,
      workspaces: [],
      mcp: {},
      mcpEnabled: [],
      automations: [],
      teams: [
        {
          id: 'legacy-studio-id',
          name: 'Agent & RAG Delivery Studio',
          workflow: 'custom studio workflow',
          mode: 'orchestrator',
          leaderProfileId: 'default',
          members: [{ profileId: 'default', role: 'Builder', artifact: 'Out', handoff: '' }],
          budget: { maxTotalTokens: 3_000_000 },
        },
        {
          id: 'legacy-squad-id',
          name: 'Engineering & RAG Squad',
          workflow: 'custom squad workflow',
          mode: 'orchestrator',
          leaderProfileId: 'default',
          members: [{ profileId: 'default', role: 'Engineer', artifact: 'Code', handoff: '' }],
          budget: { maxDelegations: 8 },
        },
      ],
      registryInstalls: {
        'team:user:agent & rag delivery studio': {
          kind: 'team',
          name: 'Agent & RAG Delivery Studio',
          sourceId: 'official',
          sourceName: 'Official Index',
          sourceKind: 'official',
          installRef: 'official/team-agent-customization-studio@1.3.0',
          version: '1.3.0',
          contentHash: 'legacy-hash-studio',
          scope: 'user',
          targetId: 'legacy-studio-id',
          installedAt: 1000,
          updatedAt: 1000,
        },
        'team:user:engineering & rag squad': {
          kind: 'team',
          name: 'Engineering & RAG Squad',
          sourceId: 'official',
          sourceName: 'Official Index',
          sourceKind: 'official',
          installRef: 'official/team-engineering-squad@1.3.0',
          version: '1.3.0',
          contentHash: 'legacy-hash-squad',
          scope: 'user',
          targetId: 'legacy-squad-id',
          installedAt: 1000,
          updatedAt: 1000,
        },
      },
    }, null, 2))

    let host = await temporary.start({ home: fakeHome, providerEnv: { PI_CODING_AGENT_DIR: join(fakeHome, '.pi', 'agent') } })
    const teamsFirst = await json(host, '/teams')
    assert.deepEqual(teamsFirst.map(t => ({ id: t.id, name: t.name, budget: t.budget })), [
      { id: 'legacy-studio-id', name: 'Product Delivery Studio', budget: { maxTotalTokens: 3_000_000 } },
      { id: 'legacy-squad-id', name: 'Engineering Squad', budget: { maxDelegations: 8 } },
    ])
    const catalog = await apiJson(host.url, '/api/registry/team/catalog')
    const studioEntry = catalog.json.entries.find(e => e.name === 'Product Delivery Studio')
    const squadEntry = catalog.json.entries.find(e => e.name === 'Engineering Squad')
    assert.equal(studioEntry.installed, true)
    assert.equal(studioEntry.upgradeAvailable, true)
    assert.equal(squadEntry.installed, true)
    assert.equal(squadEntry.upgradeAvailable, true)

    // Restarting must be idempotent
    await host.stop()
    host = await temporary.start({ home: fakeHome, providerEnv: { PI_CODING_AGENT_DIR: join(fakeHome, '.pi', 'agent') } })
    const teamsSecond = await json(host, '/teams')
    assert.deepEqual(teamsSecond.map(t => ({ id: t.id, name: t.name })), [
      { id: 'legacy-studio-id', name: 'Product Delivery Studio' },
      { id: 'legacy-squad-id', name: 'Engineering Squad' },
    ])
  } finally {
    await temporary.close()
    await rm(fakeHome, { recursive: true, force: true })
  }
})

test('Chrome Teams Discover tab previews, installs official squad, and fits 390px viewport', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  const fakeHome = await mkdtemp(join(tmpdir(), 'oma-team-ui-home-'))
  let browser
  try {
    const host = await temporary.start({ home: fakeHome, providerEnv: { PI_CODING_AGENT_DIR: join(fakeHome, '.pi', 'agent') } })
    await apiJson(host.url, '/api/registry/skill/sources', {
      sources: [{ id: 'official', name: 'Official Index', kind: 'official', enabled: true }],
      installScope: 'workspace',
    })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url + '/?page=teams')
    await page.getByRole('button', { name: 'Browse Discover', exact: true }).first().click()
    await page.locator('.discover-filter-pill[data-kind="team"][aria-pressed="true"]').waitFor()
    await page.locator('article').filter({ hasText: 'Product Delivery Studio' }).waitFor()
    await page.locator('article').filter({ hasText: 'Engineering Squad' }).waitFor()

    // Check 390px mobile viewport
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)

    await page.setViewportSize({ width: 1280, height: 800 })
    const squadCard = page.locator('article').filter({ hasText: 'Engineering Squad' })
    await squadCard.getByRole('button', { name: 'Install' }).click()
    const dialog = page.getByRole('dialog', { name: /Review & install Engineering Squad/ })
    await dialog.getByRole('button', { name: 'Confirm install' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Open Teams', exact: true }).click()
    await page.getByRole('heading', { name: 'Engineering Squad' }).waitFor()
  } finally {
    await browser?.close()
    await temporary.close()
    await rm(fakeHome, { recursive: true, force: true })
  }
})
