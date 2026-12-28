import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { ExternalAgentRunEntry } from '../packages/pi-adapter/external-agents/bridge.ts'
import { buildUsageBuckets, buildUsageReport } from '../packages/pi-adapter/usage-stats.ts'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function assistantEntry(id, timestamp, usage, provider = 'openai', model = 'gpt-5-mini') {
  return {
    id,
    model: [{
      role: 'assistant',
      timestamp,
      provider,
      model,
      content: [{ type: 'text', text: 'ok' }],
      usage,
    }],
  }
}

test('buildUsageBuckets generates zero-filled contiguous ranges in caller timezone', () => {
  // 2026-12-28T01:00:00Z is 2026-12-28T09:00:00 in UTC+8 (tzOffsetMinutes = -480)
  const nowUtc = Date.UTC(2026, 11, 28, 1, 0, 0)
  const utcPlus8 = -480

  const b7 = buildUsageBuckets('7d', nowUtc, utcPlus8)
  assert.equal(b7.granularity, 'day')
  assert.equal(b7.buckets.length, 7)
  assert.equal(b7.buckets[0].key, '2026-12-22')
  assert.equal(b7.buckets[6].key, '2026-12-28')

  const b30 = buildUsageBuckets('30d', nowUtc, utcPlus8)
  assert.equal(b30.granularity, 'day')
  assert.equal(b30.buckets.length, 30)
  assert.equal(b30.buckets[0].key, '2026-11-29')
  assert.equal(b30.buckets[29].key, '2026-12-28')

  const b12 = buildUsageBuckets('12m', nowUtc, utcPlus8)
  assert.equal(b12.granularity, 'month')
  assert.equal(b12.buckets.length, 12)
  assert.equal(b12.buckets[0].key, '2026-01')
  assert.equal(b12.buckets[11].key, '2026-12')

  // Boundary check: 2026-12-27T16:30:00Z is 2026-12-28T00:30:00 in UTC+8
  const earlyLocalMorning = Date.UTC(2026, 11, 27, 16, 30, 0)
  assert.ok(earlyLocalMorning >= b7.buckets[6].startAt && earlyLocalMorning <= b7.buckets[6].endAt)
})

test('buildUsageReport aggregates multi-day chats, teams without double-counting, external CLIs, and deleted objects', () => {
  const nowUtc = Date.UTC(2026, 11, 28, 10, 0, 0)
  const day26 = Date.UTC(2026, 11, 26, 12, 0, 0)
  const day27 = Date.UTC(2026, 11, 27, 12, 0, 0)
  const day28 = Date.UTC(2026, 11, 28, 9, 0, 0)
  const tooOld = Date.UTC(2026, 11, 10, 12, 0, 0)

  const conversations = [
    // Normal multi-day chat in deleted workspace
    {
      conversationId: 1,
      rootSessionId: 1,
      isRoot: true,
      workspaceId: 'ws-old',
      workspaceLabel: 'Legacy Repo',
      workspaceDeleted: true,
      profileId: 'agent-chat',
      profileName: 'Chat',
      entries: [
        assistantEntry(10, tooOld, { input: 999, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 1000 }),
        assistantEntry(11, day26, { input: 100, output: 50, cacheRead: 200, cacheWrite: 0, totalTokens: 350 }),
        assistantEntry(12, day28, { input: 40, output: 60, cacheRead: 100, cacheWrite: 0, totalTokens: 200 }),
      ],
    },
    // Team root wrapper mirrors leader summary — must NOT be double counted
    {
      conversationId: 2,
      rootSessionId: 2,
      isRoot: true,
      isTeam: true,
      workspaceId: 'ws-main',
      workspaceLabel: 'Main App',
      teamId: 'team-alpha',
      teamName: 'Alpha Squad',
      teamDeleted: true,
      entries: [
        assistantEntry(20, day27, { input: 9999, output: 9999, cacheRead: 0, cacheWrite: 0, totalTokens: 19998 }),
      ],
    },
    // Team leader internal conversation
    {
      conversationId: 3,
      rootSessionId: 2,
      isRoot: false,
      isTeamLeader: true,
      isTeam: true,
      workspaceId: 'ws-main',
      workspaceLabel: 'Main App',
      teamId: 'team-alpha',
      teamName: 'Alpha Squad',
      teamDeleted: true,
      entries: [
        assistantEntry(30, day27, { input: 300, output: 100, cacheRead: 600, cacheWrite: 0, totalTokens: 1000 }, 'anthropic', 'claude-sonnet'),
      ],
    },
    // Delegated external CLI child under the same team
    {
      conversationId: 4,
      rootSessionId: 2,
      isRoot: false,
      isTeam: true,
      workspaceId: 'ws-main',
      workspaceLabel: 'Main App',
      teamId: 'team-alpha',
      teamName: 'Alpha Squad',
      teamDeleted: true,
      externalEngineId: 'codex',
      profileName: 'Codex',
      entries: [
        {
          id: 40,
          kind: ExternalAgentRunEntry.kind,
          data: {
            phase: 'completed',
            engineId: 'codex',
            engineName: 'Codex',
            role: 'coder',
            permissionMode: 'workspace-write',
            commandPreview: 'codex exec',
            status: 'done',
            startedAt: day28 - 5000,
            endedAt: day28,
            model: 'gpt-5-codex',
            usage: { inputTokens: 150, outputTokens: 50, cacheReadTokens: 300, totalTokens: 500 },
          },
        },
      ],
    },
  ]

  const report = buildUsageReport({
    range: '7d',
    tzOffsetMinutes: 0,
    now: nowUtc,
    conversations,
  })

  // Total excludes old message (1000) and mirrored team root (19998)
  assert.equal(report.totals.totalTokens, 350 + 200 + 1000 + 500)
  assert.equal(report.totals.input, 100 + 40 + 300 + 150)
  assert.equal(report.totals.output, 50 + 60 + 100 + 50)
  assert.equal(report.totals.cacheRead, 200 + 100 + 600 + 300)
  assert.equal(report.totals.sessions, 2)
  assert.equal(report.totals.chats, 1)
  assert.equal(report.totals.teamRuns, 1)
  assert.equal(report.totals.externalRuns, 1)
  assert.equal(report.totals.delegations, 1)

  const byKey = Object.fromEntries(report.series.map(p => [p.key, p.totalTokens]))
  assert.equal(byKey['2026-12-26'], 350)
  assert.equal(byKey['2026-12-27'], 1000)
  assert.equal(byKey['2026-12-28'], 700)
  assert.equal(byKey['2026-12-25'], 0)

  // Breakdown checks & deleted flags
  assert.equal(report.breakdown.team.length, 1)
  assert.equal(report.breakdown.team[0].id, 'team-alpha')
  assert.equal(report.breakdown.team[0].totalTokens, 1500)
  assert.equal(report.breakdown.team[0].deleted, true)

  const wsOld = report.breakdown.workspace.find(row => row.id === 'ws-old')
  assert.ok(wsOld)
  assert.equal(wsOld.deleted, true)
  assert.equal(wsOld.totalTokens, 550)

  const codex = report.breakdown.agent.find(row => row.id === 'external:codex')
  assert.ok(codex)
  assert.equal(codex.sublabel, 'CLI')
  assert.equal(codex.totalTokens, 500)

  // Filtered view: filter by team-alpha while keeping full workspace/agent/team lists
  const filtered = buildUsageReport({
    range: '7d',
    tzOffsetMinutes: 0,
    now: nowUtc,
    filter: { dimension: 'team', id: 'team-alpha' },
    conversations,
  })
  assert.equal(filtered.activeFilter?.dimension, 'team')
  assert.equal(filtered.activeFilter?.label, 'Alpha Squad')
  assert.equal(filtered.totals.totalTokens, 1500)
  assert.equal(filtered.totals.sessions, 1)
  assert.equal(filtered.breakdown.workspace.length, 2)
})

test('buildUsageReport resolves custom provider/model names and hides deleted custom UUIDs', () => {
  const nowUtc = Date.UTC(2026, 11, 28, 10, 0, 0)
  const day28 = Date.UTC(2026, 11, 28, 9, 0, 0)
  const activeCustomId = 'custom-cd05ba33-4380-4b8a-950a-a3509fa7d88d'
  const deletedCustomId = 'custom-f660be82-0545-45b4-b3ae-f5ade3551b7f'

  const report = buildUsageReport({
    range: '7d',
    tzOffsetMinutes: 0,
    now: nowUtc,
    providerNames: new Map([[activeCustomId, 'My Relay Provider']]),
    modelNames: new Map([[`${activeCustomId}/glm-5.1`, 'GLM 5.1 Relay']]),
    conversations: [
      {
        conversationId: 10,
        rootSessionId: 10,
        isRoot: true,
        workspaceId: 'ws-main',
        workspaceLabel: 'Main App',
        entries: [
          assistantEntry(101, day28, { input: 100, output: 50, cacheRead: 200, cacheWrite: 0, totalTokens: 350 }, activeCustomId, 'glm-5.1'),
          assistantEntry(102, day28, { input: 200, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 300 }, deletedCustomId, 'legacy-model-x'),
        ],
      },
    ],
  })

  const activeRow = report.breakdown.model.find(row => row.id === `${activeCustomId}/glm-5.1`)
  assert.ok(activeRow)
  assert.equal(activeRow.label, 'GLM 5.1 Relay')
  assert.equal(activeRow.sublabel, 'My Relay Provider')
  assert.equal(activeRow.deleted, undefined)

  const deletedRow = report.breakdown.model.find(row => row.id === `${deletedCustomId}/legacy-model-x`)
  assert.ok(deletedRow)
  assert.equal(deletedRow.label, 'legacy-model-x')
  assert.equal(deletedRow.sublabel, undefined)
  assert.equal(deletedRow.deleted, true)
})

test('GET /api/usage and Settings Usage UI render cleanly across desktop, 390px, and zh-CN', { skip: !executablePath }, async () => {
  const temporary = await fixture()
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    const host = await temporary.start()
    const empty = await json(host, '/usage?range=7d&tzOffsetMinutes=0')
    assert.equal(empty.schemaVersion, 1)
    assert.equal(empty.range, '7d')
    assert.equal(empty.series.length, 7)
    assert.equal(empty.totals.totalTokens, 0)

    const empty12m = await json(host, '/usage?range=12m&tzOffsetMinutes=-480')
    assert.equal(empty12m.granularity, 'month')
    assert.equal(empty12m.series.length, 12)

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    await page.goto(`${host.url}/?page=settings&section=usage`)

    await page.getByRole('heading', { name: 'Usage', exact: true }).waitFor({ state: 'visible', timeout: 10_000 })
    await page.getByRole('button', { name: '30D' }).click()
    await page.getByRole('button', { name: '30D', pressed: true }).waitFor({ state: 'visible' })
    await page.getByRole('button', { name: '12M' }).click()
    await page.getByRole('button', { name: '12M', pressed: true }).waitFor({ state: 'visible' })
    await page.getByText('No usage recorded yet').waitFor({ state: 'visible' })

    // Verify long model/provider names truncate cleanly without hiding the model name or overlapping columns
    await page.route('**/api/usage?*', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          schemaVersion: 1,
          generatedAt: new Date().toISOString(),
          range: '30d',
          granularity: 'day',
          tzOffsetMinutes: 0,
          windowStartAt: Date.now() - 86_400_000,
          windowEndAt: Date.now(),
          totals: { totalTokens: 217_400_000, input: 5_500_000, output: 1_800_000, cacheRead: 210_000_000, cacheWrite: 0, cacheHitRate: 0.97, calls: 42, sessions: 16, chats: 10, teamRuns: 6, externalRuns: 0, delegations: 0 },
          series: [{ key: '2026-12-28', label: '12-28', startAt: Date.now() - 3600_000, endAt: Date.now(), totalTokens: 217_400_000, input: 5_500_000, output: 1_800_000, cacheRead: 210_000_000, cacheWrite: 0, cacheHitRate: 0.97, calls: 42, sessions: 16 }],
          breakdown: {
            agent: [],
            workspace: [],
            team: [],
            model: [
              {
                id: 'custom-cd05ba33-4380-4b8a-950a-a3509fa7d88d/glm-5.1-turbo',
                label: 'GLM 5.1 Turbo Preview',
                sublabel: 'custom-cd05ba33-4380-4b8a-950a-a3509fa7d88d',
                share: 1,
                totalTokens: 217_400_000,
                input: 5_500_000,
                output: 1_800_000,
                cacheRead: 210_000_000,
                cacheWrite: 0,
                cacheHitRate: 0.97,
                calls: 42,
                sessions: 16,
              },
            ],
          },
        }),
      })
    })
    await page.getByRole('button', { name: '30D' }).click()
    await page.getByRole('tab', { name: 'Model' }).click()
    await page.locator('.usage-breakdown-row').first().waitFor({ state: 'visible' })
    const layout = await page.evaluate(() => {
      const row = document.querySelector('.usage-breakdown-row')
      const identity = row?.querySelector('.usage-row-identity')?.getBoundingClientRect()
      const name = row?.querySelector('.usage-row-name')?.getBoundingClientRect()
      const badge = row?.querySelector('.usage-row-badge')?.getBoundingClientRect()
      const firstNum = row?.querySelector('.usage-num')?.getBoundingClientRect()
      return {
        nameWidth: name?.width ?? 0,
        badgeFitsIdentity: Boolean(badge && identity && badge.right <= identity.right + 1),
        identityNoOverlapNum: Boolean(identity && firstNum && identity.right <= firstNum.left + 1),
      }
    })
    assert.ok(layout.nameWidth > 40, `Expected visible model name width > 40px, got ${layout.nameWidth}`)
    assert.equal(layout.badgeFitsIdentity, true, 'Provider badge must stay within the identity column')
    assert.equal(layout.identityNoOverlapNum, true, 'Identity column must not overlap Total Tokens column')
    await page.unroute('**/api/usage?*')

    // Switch to zh-CN via localStorage and check 390px narrow screen for no overflow
    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => localStorage.setItem('ohmyagent.locale', 'zh-CN'))
    await page.reload()
    await page.getByRole('heading', { name: '用量统计' }).waitFor({ state: 'visible', timeout: 10_000 })
    const overflow = await page.evaluate(() => {
      const dialog = document.querySelector('.settings-body')
      return dialog ? dialog.scrollWidth > dialog.clientWidth + 1 : document.documentElement.scrollWidth > window.innerWidth + 1
    })
    assert.equal(overflow, false, 'Usage settings must not overflow horizontally at 390px')
  } finally {
    await browser.close()
    await temporary.close()
  }
})
