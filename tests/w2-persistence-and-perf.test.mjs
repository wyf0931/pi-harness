import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { chromium } from 'playwright-core'
import { clearSkillDiscoveryCache, getSkillDiscoveryCacheStats, listSkills } from '../apps/server/skills.ts'
import { manageProfiles } from '../apps/server/profiles.ts'
import { createGovernanceLog } from '../packages/pi-adapter/governance-log.ts'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { PREFERENCES_SCHEMA_VERSION, openPreferences } from '../packages/pi-adapter/preferences.ts'
import { secretsPathFor } from '../packages/pi-adapter/secrets.ts'
import { TeamArtifactEntry } from '../packages/pi-adapter/team.ts'
import { fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

test('W2-3.1: Legacy preferences.json migrates secrets to 0o600 secrets.json, strips preferences.json, and survives reopen', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-w2-secrets-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const prefsPath = join(dir, 'preferences.json')
  const secretsPath = secretsPathFor(prefsPath)

  // Seed legacy v1 preferences.json with plaintext credentials, custom provider key, hfToken, and telemetry Authorization header.
  await writeFile(prefsPath, JSON.stringify({
    credentials: {
      openai: { type: 'api_key', key: 'sk-legacy-openai-secret-123456789' },
      'custom-prov': { type: 'api_key', key: 'sk-custom-provider-secret-987654' },
    },
    customProviders: {
      'custom-prov': {
        name: 'Custom Prov',
        api: 'openai-completions',
        baseUrl: 'https://example.invalid/v1',
        models: [],
      },
      'custom-inline': {
        name: 'Inline Custom',
        api: 'openai-completions',
        baseUrl: 'https://inline.invalid/v1',
        models: [],
        key: 'sk-inline-custom-secret-555555',
      },
    },
    evalSettings: {
      defaultJudgeModel: { provider: 'openai', modelId: 'gpt-4o' },
      hfToken: 'hf_legacy_secret_token_abcdef12345',
    },
    telemetry: {
      otlpEnabled: true,
      otlpEndpoint: 'http://localhost:4318/v1/traces',
      serviceName: 'omatelier-test',
      headers: {
        Authorization: 'Bearer super-secret-otlp-token-99999',
        'x-api-key': 'otlp-key-secret-77777',
        'x-environment': 'staging',
      },
    },
    workspaces: [{ id: 'ws-1', label: 'Demo', path: '/tmp/demo' }],
    mcp: {},
    mcpEnabled: [],
    automations: [],
  }, null, 2) + '\n', 'utf8')

  const store = await openPreferences(prefsPath)
  const mem = store.read()

  // In-memory Preferences shape preserves every secret and non-secret value transparently.
  assert.equal(mem.schemaVersion, PREFERENCES_SCHEMA_VERSION)
  assert.equal(mem.credentials.openai?.type, 'api_key')
  assert.equal(mem.credentials.openai?.key, 'sk-legacy-openai-secret-123456789')
  assert.equal(mem.credentials['custom-prov']?.key, 'sk-custom-provider-secret-987654')
  assert.equal(mem.credentials['custom-inline']?.key, 'sk-inline-custom-secret-555555')
  assert.equal(mem.evalSettings?.hfToken, 'hf_legacy_secret_token_abcdef12345')
  assert.deepEqual(mem.evalSettings?.defaultJudgeModel, { provider: 'openai', modelId: 'gpt-4o' })
  assert.equal(mem.telemetry?.headers?.Authorization, 'Bearer super-secret-otlp-token-99999')
  assert.equal(mem.telemetry?.headers?.['x-api-key'], 'otlp-key-secret-77777')
  assert.equal(mem.telemetry?.headers?.['x-environment'], 'staging')

  // Disk preferences.json has schemaVersion: 2 and zero plaintext secrets.
  const rawPrefsText = await readFile(prefsPath, 'utf8')
  const diskPrefs = JSON.parse(rawPrefsText)
  assert.equal(diskPrefs.schemaVersion, 2)
  assert.equal('credentials' in diskPrefs, false)
  assert.equal(diskPrefs.evalSettings?.hfToken, undefined)
  assert.deepEqual(diskPrefs.evalSettings?.defaultJudgeModel, { provider: 'openai', modelId: 'gpt-4o' })
  assert.deepEqual(diskPrefs.telemetry?.headers, { 'x-environment': 'staging' })
  assert.doesNotMatch(rawPrefsText, /sk-legacy-openai-secret|sk-custom-provider-secret|sk-inline-custom-secret|hf_legacy_secret_token|super-secret-otlp-token|otlp-key-secret/)

  // Disk secrets.json exists with strict 0o600 permissions and holds all sensitive fields.
  assert.equal((await stat(secretsPath)).mode & 0o777, 0o600)
  assert.equal((await stat(prefsPath)).mode & 0o777, 0o600)
  const diskSecrets = JSON.parse(await readFile(secretsPath, 'utf8'))
  assert.equal(diskSecrets.credentials.openai.key, 'sk-legacy-openai-secret-123456789')
  assert.equal(diskSecrets.credentials['custom-prov'].key, 'sk-custom-provider-secret-987654')
  assert.equal(diskSecrets.credentials['custom-inline'].key, 'sk-inline-custom-secret-555555')
  assert.equal(diskSecrets.hfToken, 'hf_legacy_secret_token_abcdef12345')
  assert.equal(diskSecrets.telemetryHeaders.Authorization, 'Bearer super-secret-otlp-token-99999')
  assert.equal(diskSecrets.telemetryHeaders['x-api-key'], 'otlp-key-secret-77777')
  assert.equal(diskSecrets.telemetryHeaders['x-environment'], undefined)

  // Updating secrets via store.update persists cleanly to secrets.json and never leaks to preferences.json.
  await store.update(draft => {
    draft.credentials.anthropic = { type: 'api_key', key: 'sk-ant-updated-secret-111111' }
    delete draft.evalSettings?.hfToken
  })
  const updatedPrefsText = await readFile(prefsPath, 'utf8')
  assert.doesNotMatch(updatedPrefsText, /sk-ant-updated-secret/)

  // Reopen produces identical in-memory values.
  const reopened = await openPreferences(prefsPath)
  assert.equal(reopened.read().credentials.anthropic?.key, 'sk-ant-updated-secret-111111')
  assert.equal(reopened.read().credentials.openai?.key, 'sk-legacy-openai-secret-123456789')
  assert.equal(reopened.read().evalSettings?.hfToken, undefined)
  assert.equal(reopened.read().telemetry?.headers?.Authorization, 'Bearer super-secret-otlp-token-99999')
  assert.equal(reopened.read().telemetry?.headers?.['x-environment'], 'staging')

  // External test directly seeding credentials into preferences.json before openPreferences merges cleanly.
  const seeded = JSON.parse(await readFile(prefsPath, 'utf8'))
  seeded.credentials = { deepseek: { type: 'api_key', key: 'sk-seeded-deepseek-444444' } }
  await writeFile(prefsPath, JSON.stringify(seeded, null, 2) + '\n', 'utf8')
  const afterSeed = await openPreferences(prefsPath)
  assert.equal(afterSeed.read().credentials.deepseek?.key, 'sk-seeded-deepseek-444444')
  assert.equal(afterSeed.read().credentials.openai?.key, 'sk-legacy-openai-secret-123456789')
  assert.doesNotMatch(await readFile(prefsPath, 'utf8'), /sk-seeded-deepseek-444444/)
})

test('W2-3.2: skills.ts mtime cache hits on repeat scan and invalidates immediately on create, edit, or delete', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-w2-skills-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const skillsDir = join(dir, '.agents', 'skills')
  await mkdir(join(skillsDir, 'alpha'), { recursive: true })
  const alphaPath = join(skillsDir, 'alpha', 'SKILL.md')
  await writeFile(alphaPath, '---\nname: alpha\ndescription: Initial alpha description\n---\nAlpha body v1.\n', 'utf8')

  const policy = {
    includePiHome: false,
    userPaths: [],
    workspacePaths: ['.agents/skills'],
    installTarget: 'agents-workspace',
    registries: [],
  }

  clearSkillDiscoveryCache()
  const stats0 = getSkillDiscoveryCacheStats()

  // First call: miss
  const first = await listSkills(dir, policy)
  assert.equal(first.length, 1)
  assert.equal(first[0].name, 'alpha')
  assert.equal(first[0].description, 'Initial alpha description')
  const stats1 = getSkillDiscoveryCacheStats()
  assert.equal(stats1.misses, stats0.misses + 1)
  assert.equal(stats1.hits, stats0.hits)

  // Repeat call with no FS change: cache hit
  const second = await listSkills(dir, policy)
  assert.deepEqual(second, first)
  const stats2 = getSkillDiscoveryCacheStats()
  assert.equal(stats2.hits, stats1.hits + 1)
  assert.equal(stats2.misses, stats1.misses)

  // Edit existing SKILL.md: immediate invalidation
  await writeFile(alphaPath, '---\nname: alpha\ndescription: Updated alpha description v2\n---\nAlpha body v2 with more content.\n', 'utf8')
  const afterEdit = await listSkills(dir, policy)
  assert.equal(afterEdit.length, 1)
  assert.equal(afterEdit[0].description, 'Updated alpha description v2')
  const stats3 = getSkillDiscoveryCacheStats()
  assert.equal(stats3.misses, stats2.misses + 1)

  // Add new SKILL.md in new subdirectory: immediate invalidation
  const betaDir = join(skillsDir, 'beta')
  await mkdir(betaDir, { recursive: true })
  const betaPath = join(betaDir, 'SKILL.md')
  await writeFile(betaPath, '---\nname: beta\ndescription: Newly created beta skill\n---\nBeta body.\n', 'utf8')
  const afterCreate = await listSkills(dir, policy)
  assert.deepEqual(afterCreate.map(s => s.name), ['alpha', 'beta'])
  const stats4 = getSkillDiscoveryCacheStats()
  assert.equal(stats4.misses, stats3.misses + 1)

  // Subsequent call hits cache again
  const afterCreateCached = await listSkills(dir, policy)
  assert.deepEqual(afterCreateCached, afterCreate)
  const stats5 = getSkillDiscoveryCacheStats()
  assert.equal(stats5.hits, stats4.hits + 1)

  // Delete beta/SKILL.md: immediate invalidation
  await rm(betaPath)
  const afterDelete = await listSkills(dir, policy)
  assert.deepEqual(afterDelete.map(s => s.name), ['alpha'])
})

test('W2-3.3: governance-log.ts incremental version cache produces strictly monotonic versions and detects external file writes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-w2-gov-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const log = createGovernanceLog(dir)

  // Append 10 sequential versioned events and verify strictly monotonic versions with only 1 initial hydration.
  let firstEventId = ''
  for (let i = 0; i < 10; i++) {
    const ev = await log.append({
      kind: 'version_applied',
      actor: { kind: 'agent', name: 'Optimizer' },
      target: { kind: 'profile', id: 'prof-coder', name: 'Coder' },
      title: `Iteration ${i + 1}`,
      ...(i === 0 ? { beforeSnapshot: { kind: 'profile', name: 'Coder', instructions: 'v1' } } : {}),
      afterSnapshot: { kind: 'profile', name: 'Coder', instructions: `v${i + 2}` },
    })
    if (i === 0) firstEventId = ev.id
    assert.equal(ev.target.fromVersion, i + 1)
    assert.equal(ev.target.toVersion, i + 2)
  }

  assert.equal(log.cacheStats().hydrationCount, 1, 'sequential appends must not re-parse events.jsonl')
  assert.equal(log.cacheStats().cachedEvents, 10)

  // Rollback updates rolledBackByEventId incrementally without re-reading disk.
  const rb = await log.append({
    kind: 'version_rolled_back',
    actor: { kind: 'user', name: 'Operator' },
    target: { kind: 'profile', id: 'prof-coder', name: 'Coder' },
    title: 'Rollback test',
    rollbackOfEventId: firstEventId,
  })
  assert.equal(rb.target.fromVersion, 11)
  assert.equal(rb.target.toVersion, 12)
  assert.equal(log.cacheStats().hydrationCount, 1)
  const loadedFirst = await log.get(firstEventId)
  assert.equal(loadedFirst?.rolledBackByEventId, rb.id)
  assert.equal(log.cacheStats().hydrationCount, 1)

  // Externally append a raw JSONL record directly on disk with toVersion: 25.
  const externalEvent = {
    id: 'ext-event-25',
    createdAt: Date.now() + 1000,
    kind: 'version_applied',
    actor: { kind: 'user', name: 'ExternalTool' },
    target: { kind: 'profile', id: 'prof-coder', name: 'Coder', fromVersion: 12, toVersion: 25 },
    title: 'External bump to v25',
  }
  await appendFile(log.filePath, `${JSON.stringify(externalEvent)}\n`, 'utf8')

  // list() detects the external modification and re-hydrates.
  const listed = await log.list({ targetId: 'prof-coder', limit: 50 })
  assert.equal(log.cacheStats().hydrationCount, 2)
  assert.ok(listed.some(item => item.id === 'ext-event-25'))

  // Next append continues monotonically from the externally written v25 -> v26.
  const nextEv = await log.append({
    kind: 'version_applied',
    actor: { kind: 'agent', name: 'Optimizer' },
    target: { kind: 'profile', id: 'prof-coder', name: 'Coder' },
    title: 'Post-external update',
  })
  assert.equal(nextEv.target.fromVersion, 25)
  assert.equal(nextEv.target.toVersion, 26)
})

test('W2-3.4: pi.artifacts() caches completed conversations by (conversationId, lastEntryId) and invalidates when new entries arrive', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-w2-artifacts-'))
  const wsPath = join(dir, 'ws')
  await mkdir(wsPath, { recursive: true })

  const store = await openPreferences(join(dir, 'preferences.json'))
  const workspace = { id: 'ws1', label: 'WS1', path: wsPath }
  await store.update(draft => {
    draft.workspaces = [workspace]
    draft.defaultWorkspace = workspace.id
  })
  const profiles = manageProfiles(store)
  const modelManager = await configureModels(store)
  const pi = await openPi(
    join(dir, 'state.sqlite'),
    () => [workspace],
    true,
    modelManager,
    store,
    async () => [],
    () => workspace.id,
  )
  t.after(async () => {
    await pi.close()
    await rm(dir, { recursive: true, force: true })
  })

  const [defaultProfile] = profiles.list()
  const sessionA = await pi.create(workspace, defaultProfile)
  const sessionB = await pi.create(workspace, defaultProfile)
  const convA = await pi.find(sessionA.id)
  const convB = await pi.find(sessionB.id)
  assert.ok(convA && convB)

  await convA.commit(async tx => {
    await tx.appendEntry(TeamArtifactEntry, convA.id, {
      data: { role: 'Analyst', label: 'Artifact A1', text: 'First artifact body', at: Date.now() },
    })
  }, BACKGROUND_CONTEXT)
  await convB.commit(async tx => {
    await tx.appendEntry(TeamArtifactEntry, convB.id, {
      data: { role: 'Writer', label: 'Artifact B1', text: 'Second artifact body', at: Date.now() },
    })
  }, BACKGROUND_CONTEXT)

  // First call scans both conversations.
  const list1 = await pi.artifacts()
  assert.equal(list1.length, 2)
  assert.deepEqual(list1.map(a => a.title).sort(), ['Artifact A1', 'Artifact B1'])
  const s1 = pi.artifactCacheStats()
  assert.equal(s1.artifactScans, 2)
  assert.equal(s1.artifactCacheHits, 0)

  // Second call with no new entries hits cache for BOTH conversations (0 additional scans).
  const list2 = await pi.artifacts()
  assert.equal(list2.length, 2)
  const s2 = pi.artifactCacheStats()
  assert.equal(s2.artifactScans, 2)
  assert.equal(s2.artifactCacheHits, 2)

  // Append a new artifact entry ONLY to sessionA: only sessionA is re-scanned, sessionB stays cached!
  await convA.commit(async tx => {
    await tx.appendEntry(TeamArtifactEntry, convA.id, {
      data: { role: 'Analyst', label: 'Artifact A2', text: 'Updated artifact body', at: Date.now() },
    })
  }, BACKGROUND_CONTEXT)

  const list3 = await pi.artifacts()
  assert.equal(list3.length, 3)
  assert.ok(list3.some(a => a.title === 'Artifact A2'))
  const s3 = pi.artifactCacheStats()
  assert.equal(s3.artifactScans, 3, 'only the modified conversation should be re-scanned')
  assert.equal(s3.artifactCacheHits, 3, 'the unchanged conversation must hit cache')

  // Deleting sessionB removes its artifacts and evicts it from cache.
  await pi.remove(convB)
  const list4 = await pi.artifacts()
  assert.equal(list4.length, 2)
  assert.ok(list4.every(a => a.sessionId === sessionA.id))
})

test('W2-4.1: TracePanel stops polling terminal runs and polls only while active', { timeout: 60_000 }, async t => {
  const temporary = await fixture()
  let browser
  t.after(async () => {
    await browser?.close()
    await temporary.close()
  })

  const host = await temporary.start({ coding: false })
  const [workspace] = (await json(host, '/settings')).workspaces
  const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })

  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.addInitScript(() => {
    localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools')
  })

  const now = 1_800_000_000_000
  let traceRequests = 0
  let phase = 'completed'
  await page.route(`**/api/sessions/${session.id}/trace**`, route => {
    traceRequests += 1
    if (phase === 'completed') {
      const run = { number: 1, id: 'run-done', source: 'chat', status: 'succeeded', startedAt: now, endedAt: now + 500 }
      return route.fulfill({ json: { runs: [run], selected: { run, steps: [{ id: 's1', kind: 'model', name: 'TestModel', status: 'succeeded', at: now, durationMs: 300 }] } } })
    }
    if (phase === 'running-once') {
      phase = 'transitioned-done'
      const run = { number: 2, id: 'run-live', source: 'chat', status: 'running', startedAt: now }
      return route.fulfill({ json: { runs: [run], selected: { run, steps: [{ id: 's2', kind: 'model', name: 'TestModel', status: 'running', at: now }] } } })
    }
    const run = { number: 2, id: 'run-live', source: 'chat', status: 'succeeded', startedAt: now, endedAt: now + 900 }
    return route.fulfill({ json: { runs: [run], selected: { run, steps: [{ id: 's2', kind: 'model', name: 'TestModel', status: 'succeeded', at: now, durationMs: 900 }] } } })
  })

  await page.goto(`${host.url}?session=${session.id}&trace=latest`)
  await page.locator('.trace-panel').waitFor()
  await page.getByRole('button', { name: 'TestModel', exact: true }).waitFor()

  // Terminal run must NOT poll after the initial load.
  const countAfterTerminalLoad = traceRequests
  await page.waitForTimeout(3200)
  assert.equal(traceRequests, countAfterTerminalLoad, 'completed historical trace must not poll every 2.5s')

  // Active running trace polls once (~2.5s), transitions to succeeded, then stops polling.
  phase = 'running-once'
  traceRequests = 0
  await page.reload()
  await page.locator('.trace-panel').waitFor()
  await page.getByRole('button', { name: 'TestModel', exact: true }).waitFor()
  assert.equal(traceRequests, 1)
  await page.waitForTimeout(3100)
  assert.equal(traceRequests, 2, 'active trace should poll once and transition to succeeded')
  await page.waitForTimeout(3100)
  assert.equal(traceRequests, 2, 'trace polling must stop once run reaches terminal status')
})

