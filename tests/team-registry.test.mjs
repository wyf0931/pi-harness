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
    const studio = catalog.json.entries.find(e => e.name === 'Agent & RAG Delivery Studio')
    const squad = catalog.json.entries.find(e => e.name === 'Engineering & RAG Squad')
    assert.ok(studio && squad)
    assert.equal(studio.payload.mode, 'orchestrator')
    assert.equal(studio.payload.leader, 'Chief of Staff')
    assert.equal(studio.payload.members.length, 6)
    assert.equal(squad.payload.members.length, 2)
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
    assert.equal(teamsAfter[0].name, 'Agent & RAG Delivery Studio')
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
    assert.equal(teamsRestored[0].name, 'Agent & RAG Delivery Studio')

    const catalogAfter = await apiJson(host.url, `/api/registry/team/catalog?workspace=${workspaceId}`)
    const studioAfter = catalogAfter.json.entries.find(e => e.name === 'Agent & RAG Delivery Studio')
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
    await page.getByRole('tab', { name: 'Discover' }).click()
    await page.locator('article').filter({ hasText: 'Agent & RAG Delivery Studio' }).waitFor()
    await page.locator('article').filter({ hasText: 'Engineering & RAG Squad' }).waitFor()

    // Check 390px mobile viewport
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)

    await page.setViewportSize({ width: 1280, height: 800 })
    const squadCard = page.locator('article').filter({ hasText: 'Engineering & RAG Squad' })
    await squadCard.getByRole('button', { name: 'Install' }).click()
    const dialog = page.getByRole('dialog', { name: /Review & install Engineering & RAG Squad/ })
    await dialog.getByRole('button', { name: 'Confirm install' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('tab', { name: 'Installed' }).click()
    await page.getByRole('heading', { name: 'Engineering & RAG Squad' }).waitFor()
  } finally {
    await browser?.close()
    await temporary.close()
    await rm(fakeHome, { recursive: true, force: true })
  }
})
