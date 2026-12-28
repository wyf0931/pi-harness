import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { chromium } from 'playwright-core'
import { createGovernanceLog } from '../packages/pi-adapter/governance-log.ts'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import { manageProfiles } from '../apps/server/profiles.ts'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('Phase 4 (#203): GovernanceLog redacts secrets, tracks monotonic versions, and links rollbacks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-gov-log-'))
  try {
    const log = createGovernanceLog(dir)
    const ev1 = await log.append({
      kind: 'version_applied',
      actor: { kind: 'agent', name: 'Harness Analyst', sessionId: 42 },
      target: { kind: 'profile', id: 'p-1', name: 'QA Engineer' },
      title: 'Tightened Smoke mode budget',
      problem: 'Leaked token sk-proj-1234567890abcdefghijklmnop and Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456',
      change: 'Added <30s smoke ceiling.',
      beforeSnapshot: { kind: 'profile', name: 'QA Engineer', instructions: 'OLD_INSTRUCTIONS' },
      afterSnapshot: { kind: 'profile', name: 'QA Engineer', instructions: 'NEW_INSTRUCTIONS' },
    })
    assert.equal(ev1.target.fromVersion, 1)
    assert.equal(ev1.target.toVersion, 2)
    assert.doesNotMatch(ev1.problem ?? '', /sk-proj-|eyJhbGci/)
    assert.match(ev1.problem ?? '', /\[REDACTED\]/)

    const ev2 = await log.append({
      kind: 'version_rolled_back',
      actor: { kind: 'user', name: 'Governance Rollback' },
      target: { kind: 'profile', id: 'p-1', name: 'QA Engineer' },
      title: 'Rolled back QA Engineer to v1',
      beforeSnapshot: { kind: 'profile', name: 'QA Engineer', instructions: 'NEW_INSTRUCTIONS' },
      afterSnapshot: { kind: 'profile', name: 'QA Engineer', instructions: 'OLD_INSTRUCTIONS' },
      rollbackOfEventId: ev1.id,
    })
    assert.equal(ev2.target.fromVersion, 2)
    assert.equal(ev2.target.toVersion, 3)

    const listed = await log.list()
    assert.equal(listed.length, 2)
    const reloaded1 = listed.find(item => item.id === ev1.id)
    assert.equal(reloaded1?.rolledBackByEventId, ev2.id)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Phase 4 (#203): update_agent auto-emits versioned event, publish_governance_briefing publishes executive report, and rollback restores snapshot + Chrome Governance Log UI', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-gov-tools-'))
  const wsPath = join(dir, 'ws')
  await mkdir(wsPath, { recursive: true })
  await writeFile(join(wsPath, 'note.txt'), 'ok\n')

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

  const analyst = await profiles.add({
    name: 'Analyst Bot',
    description: 'Governance analyst',
    instructions: 'Audit and publish.',
    skillIds: [],
    extensionIds: [],
    mcpServers: [],
    tools: ['read', 'get_agent', 'update_agent', 'list_governance_events', 'publish_governance_briefing'],
  })
  const coder = await profiles.add({
    name: 'Target Coder',
    description: 'Coder',
    instructions: 'V1_CODER_INSTRUCTIONS',
    skillIds: [],
    extensionIds: [],
    mcpServers: [],
    tools: ['read'],
  })
  assert.ok(analyst && coder)

  const session = await pi.create(workspace, analyst)
  const conv = await pi.find(session.id)
  const agent = await conv.agent(BACKGROUND_CONTEXT)

  const updateTool = agent.callable.find(tool => tool.name === 'update_agent')
  const publishTool = agent.callable.find(tool => tool.name === 'publish_governance_briefing')
  const listTool = agent.callable.find(tool => tool.name === 'list_governance_events')
  assert.ok(updateTool && publishTool && listTool)

  // 1. update_agent automatically writes a versioned event with before/after snapshots to the Governance Event Bus!
  const updRes = await updateTool.execute(
    { agent: 'Target Coder', instructions: 'V2_CODER_INSTRUCTIONS_IMPROVED' },
    { conversationId: session.id },
    BACKGROUND_CONTEXT,
  )
  assert.ok(!updRes.isError)

  // 2. publish_governance_briefing writes a structured executive briefing
  const pubRes = await publishTool.execute(
    {
      kind: 'briefing',
      targetKind: 'profile',
      targetName: 'Target Coder',
      title: 'Eliminated repetitive test loop in Target Coder',
      background: 'Discovered in Session #42 during MVP build.',
      problem: 'Coder re-ran full pytest suite 5 times.',
      change: 'Added fail-fast single-run test rule.',
      expectedImpact: 'Cut turn latency by 50%.',
      verificationTier: 'tier1_smoke',
      verificationStatus: 'met',
      verificationSummary: 'Smoke suite passed in 12s with 0 retries.',
      beforeSummary: '5 full runs / 4m12s',
      afterSummary: '1 targeted run / 12s',
      risksAndSideEffects: 'Full regression still required before L-tier release.',
      nextSteps: 'Monitor holdout suite over next 5 sessions.',
    },
    { conversationId: session.id },
    BACKGROUND_CONTEXT,
  )
  assert.ok(!pubRes.isError)

  // 3. list_governance_events returns both events
  const listRes = await listTool.execute({ targetName: 'Target Coder' }, { conversationId: session.id }, BACKGROUND_CONTEXT)
  assert.ok(!listRes.isError)
  assert.match(listRes.output[0].text, /Eliminated repetitive test loop/)
  assert.match(listRes.output[0].text, /v1→v2/)

  // 4. Full HTTP + Chrome UI end-to-end test: publish briefing & rollback via Evaluations -> Governance Log tab!
  const env = await fixture()
  const host = await env.start()
  t.after(() => env.close())

  const uiProfile = await json(host, '/profiles', {
    status: 201,
    body: {
      name: 'Rollback Demo Agent',
      description: 'Demo',
      instructions: 'ORIGINAL_V1_TEXT',
      skillIds: [],
      mcpServers: [],
      tools: ['read'],
    },
  })

  // Record a versioned event with before/after snapshot in host dataDir & mutate profile to V2, then rollback via Chrome UI!
  await json(host, `/profiles/${uiProfile.id}`, {
    body: {
      name: uiProfile.name,
      description: uiProfile.description,
      instructions: 'MUTATED_V2_TEXT',
      skillIds: [],
      mcpServers: [],
      tools: ['read'],
    },
  })
  const hostGovLog = createGovernanceLog(env.data)
  const sourceSession = await json(host, '/sessions', { status: 201, body: {} })
  const issueUrl = 'https://example.test/issues/203'
  const v2Event = await hostGovLog.append({
    kind: 'version_applied',
    actor: { kind: 'agent', name: 'Harness Analyst', sessionId: sourceSession.id },
    target: { kind: 'profile', id: uiProfile.id, name: uiProfile.name },
    title: 'Applied V2 instruction update',
    change: 'Updated instructions from V1 to V2.',
    issueUrl,
    verification: { tier: 'tier1_smoke', status: 'pending', summary: 'Pending smoke validation.' },
    beforeSnapshot: { kind: 'profile', name: uiProfile.name, description: 'Demo', instructions: 'ORIGINAL_V1_TEXT', tools: ['read'], skillIds: [], extensionIds: [], mcpServers: [] },
    afterSnapshot: { kind: 'profile', name: uiProfile.name, description: 'Demo', instructions: 'MUTATED_V2_TEXT', tools: ['read'], skillIds: [], extensionIds: [], mcpServers: [] },
  })
  assert.equal(v2Event.target.fromVersion, 1)
  assert.equal(v2Event.target.toVersion, 2)

  // Also record a structured executive briefing via HTTP POST /api/governance/events
  const briefing = await json(host, '/governance/events', {
    status: 201,
    body: {
      kind: 'briefing',
      targetKind: 'profile',
      targetId: uiProfile.id,
      targetName: uiProfile.name,
      title: 'Executive Briefing: Tightened Tool Discipline',
      background: 'Found during UAT trace inspection.',
      problem: 'Excessive tool chatter.',
      change: 'Added concise tool budget instruction.',
      expectedImpact: 'Reduce tokens by 30%.',
      verification: {
        tier: 'tier1_smoke',
        status: 'met',
        summary: 'Tokens dropped 34% with identical quality.',
        beforeSummary: '120k tok',
        afterSummary: '79k tok',
      },
      risksAndSideEffects: 'Low risk.',
      nextSteps: 'Observe next 3 team runs.',
    },
  })
  assert.ok(briefing.id)

  const events = await json(host, '/governance/events')
  assert.equal(events.length, 2)

  if (executablePath) {
    const browser = await chromium.launch({ headless: true, executablePath })
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    await page.addInitScript(() => localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools'))
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Evaluations' }).click()
    await page.getByRole('tab', { name: 'Governance Log', exact: true }).click()
    await page.getByText('Executive Briefing: Tightened Tool Discipline').waitFor()
    await page.getByText('Met expectation').waitFor()
    await page.getByText('Tokens dropped 34% with identical quality.').waitFor()
    await page.getByText('v1 → v2').waitFor()

    const kindFilter = page.getByRole('combobox', { name: 'Filter by event kind' })
    await kindFilter.click()
    await page.getByRole('option', { name: 'Briefing', exact: true }).click()
    const versionCard = page.locator('article').filter({ hasText: v2Event.title })
    await versionCard.waitFor({ state: 'hidden' })
    await kindFilter.click()
    await page.getByRole('option', { name: 'All events', exact: true }).click()
    await versionCard.waitFor()
    assert.equal(await versionCard.getByRole('link', { name: 'Issue' }).getAttribute('href'), issueUrl)

    // Click universal Rollback to v1 button in Chrome UI!
    await page.getByRole('button', { name: 'Rollback to v1', exact: true }).click()
    await page.getByText('v2 → v3').waitFor()

    const profilesAfterRollback = await json(host, '/profiles')
    const restored = profilesAfterRollback.find(p => p.id === uiProfile.id)
    assert.equal(restored.instructions, 'ORIGINAL_V1_TEXT')
    await versionCard.getByRole('button', { name: '#' + sourceSession.id, exact: true }).click()
    await page.waitForURL(url => url.searchParams.get('session') === String(sourceSession.id))
  } else {
    await json(host, `/governance/events/${v2Event.id}/rollback`, { body: { reason: 'Test revert' } })
    const profilesAfterRollback = await json(host, '/profiles')
    const restored = profilesAfterRollback.find(p => p.id === uiProfile.id)
    assert.equal(restored.instructions, 'ORIGINAL_V1_TEXT')
  }
})

test('#219: Chrome Governance Log keeps long card text and snapshots within the content column', { timeout: 45_000 }, async t => {
  const work = await fixture()
  t.after(() => work.close())
  const log = createGovernanceLog(work.data)
  const path = `/workspace/${'config-segment'.repeat(65)}/settings.json`
  const url = `https://example.test/report/${'revision-'.repeat(85)}`
  const tool = `mcp__chrome-devtools__${'inspect_target_'.repeat(60)}`
  const jsonToken = JSON.stringify({ result: 'confirmed'.repeat(100) })
  await log.append({
    kind: 'version_applied',
    actor: { kind: 'agent', name: 'Inspector' },
    target: { kind: 'profile', id: 'layout-fixture', name: 'WorkspaceAudit'.repeat(8) },
    title: `治理报告 ${'GovernanceRevision'.repeat(13)}`,
    background: `Background ${path}`,
    problem: `发现问题 ${tool}`,
    change: `Review ${url}`,
    expectedImpact: '保留完整评测记录',
    verification: { status: 'met', beforeSummary: jsonToken, afterSummary: url, summary: `Verified ${tool}` },
    risksAndSideEffects: path,
    nextSteps: tool,
    beforeSnapshot: { kind: 'profile', name: 'Layout fixture', instructions: `${path}\n${tool}` },
    afterSnapshot: { kind: 'profile', name: 'Layout fixture', mcpServers: [jsonToken] },
  })

  const host = await work.start()
  const browser = await chromium.launch({ executablePath })
  t.after(() => browser.close())
  for (const [locale, tabName, filterLabel] of [
    ['en', 'Governance Log', 'Filter by target'],
    ['zh-CN', '治理日志', '按目标对象筛选'],
  ]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } })
    await page.addInitScript(locale => localStorage.setItem('ohmyagent.locale', locale), locale)
    await page.goto(host.url + '/?page=evaluations')
    await page.getByRole('tab', { name: tabName, exact: true }).click()
    const panel = page.getByRole('tabpanel', { name: tabName })
    const card = panel.locator('article').filter({ hasText: '治理报告' })
    const snapshot = card.locator('details')
    await card.waitFor()
    const targetFilter = panel.getByRole('combobox', { name: filterLabel })
    await targetFilter.click()
    await page.getByRole('option', { name: /WorkspaceAudit/ }).click()
    assert.equal(await targetFilter.getAttribute('data-value'), 'profile:layout-fixture')

    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme })
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 })
        for (const expanded of [false, true]) {
          assert.equal(await snapshot.evaluate(element => element.open), expanded)
          const overflowing = await card.evaluate(element => {
            const column = element.closest('.eval-page')
            const columnBounds = column.getBoundingClientRect()
            const cardBounds = element.getBoundingClientRect()
            const containers = [document.documentElement, element.closest('.control-page'), column, element]
            if (element.querySelector('details').open) containers.push(...element.querySelectorAll('pre'))
            const overflow = containers.filter(node => node.scrollWidth > node.clientWidth)
              .map(node => `${node.className || node.tagName} (${node.scrollWidth} > ${node.clientWidth})`)
            if (cardBounds.left < columnBounds.left || cardBounds.right > columnBounds.right) overflow.push('card exceeds content column')
            return overflow
          })
          assert.deepEqual(overflowing, [], `${locale}, ${colorScheme}, ${width}px, snapshot ${expanded ? 'open' : 'closed'}`)
          await snapshot.locator('summary').click()
        }
      }
    }
    await page.close()
  }
})
