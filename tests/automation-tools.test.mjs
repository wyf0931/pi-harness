import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import {
  AUTOMATION_TOOLS,
  AUTOMATION_WRITE_TOOLS,
  DEFAULT_PROFILE_TOOLS,
  NEW_AGENT_DEFAULT_TOOLS,
  PROFILE_TOOLS,
} from '../packages/protocol/index.ts'
import {
  automationSchedulesEqual,
  computeNextAutomationRun,
  describeAutomationSchedule,
  effectiveAutomationSchedule,
  parseCronExpression,
  validateAutomationSchedule,
} from '../packages/pi-adapter/automation-schedule.ts'
import { automationToolsExtension } from '../packages/pi-adapter/automation-tools.ts'

test('AUTOMATION_TOOLS are registered in PROFILE_TOOLS and strictly opt-in', () => {
  assert.equal(AUTOMATION_TOOLS.length, 7)
  assert.equal(AUTOMATION_WRITE_TOOLS.length, 4)
  for (const tool of AUTOMATION_TOOLS) {
    assert.ok(PROFILE_TOOLS.includes(tool), `PROFILE_TOOLS must include ${tool}`)
    assert.ok(!DEFAULT_PROFILE_TOOLS.includes(tool), `DEFAULT_PROFILE_TOOLS must NOT include ${tool}`)
    assert.ok(!NEW_AGENT_DEFAULT_TOOLS.includes(tool), `NEW_AGENT_DEFAULT_TOOLS must NOT include ${tool}`)
  }
})

test('daily schedule computes next wall-clock occurrence in target timezone without drift', () => {
  // 2026-06-15 07:30 Asia/Shanghai == 2026-06-14 23:30:00Z
  const before = Date.parse('2026-06-14T23:30:00.000Z')
  const nextSameDay = computeNextAutomationRun({ kind: 'daily', time: '08:00', timezone: 'Asia/Shanghai' }, before)
  assert.equal(new Date(nextSameDay).toISOString(), '2026-06-15T00:00:00.000Z')

  // 2026-06-15 08:00:00Z in Shanghai is 16:00 -> next 08:00 is 2026-06-16 00:00:00Z
  const after = Date.parse('2026-06-15T08:00:00.000Z')
  const nextDay = computeNextAutomationRun({ kind: 'daily', time: '08:00', timezone: 'Asia/Shanghai' }, after)
  assert.equal(new Date(nextDay).toISOString(), '2026-06-16T00:00:00.000Z')

  // Running slightly late still aligns to the next day's exact 08:00:00.000 (no drift)
  const late = Date.parse('2026-06-15T00:07:23.456Z')
  const nextAligned = computeNextAutomationRun({ kind: 'daily', time: '08:00', timezone: 'Asia/Shanghai' }, late)
  assert.equal(new Date(nextAligned).toISOString(), '2026-06-16T00:00:00.000Z')
})

test('cron schedule supports 5-field expressions, weekdays, and validation', () => {
  assert.ok(parseCronExpression('0 8 * * 1-5'))
  assert.equal(parseCronExpression('0 8 * *'), undefined)
  assert.equal(parseCronExpression('61 8 * * *'), undefined)
  assert.ok(validateAutomationSchedule({ kind: 'daily', time: '25:00' }))
  assert.ok(validateAutomationSchedule({ kind: 'daily', time: '08:00', timezone: 'Not/A_Zone' }))
  assert.equal(validateAutomationSchedule({ kind: 'daily', time: '08:00', timezone: 'UTC' }), undefined)

  // 2026-06-19 is Friday 08:00 UTC; next weekday 08:00 UTC is Monday 2026-06-22
  const fridayMorning = Date.parse('2026-06-19T08:00:00.000Z')
  const nextWeekday = computeNextAutomationRun({ kind: 'cron', expression: '0 8 * * 1-5', timezone: 'UTC' }, fridayMorning)
  assert.equal(new Date(nextWeekday).toISOString(), '2026-06-22T08:00:00.000Z')

  assert.equal(
    automationSchedulesEqual(
      effectiveAutomationSchedule({ intervalMinutes: 30 }),
      { kind: 'interval', intervalMinutes: 30 },
    ),
    true,
  )
  assert.equal(describeAutomationSchedule({ kind: 'daily', time: '08:00', timezone: 'UTC' }), 'Daily at 08:00 (UTC)')
})

test('automationToolsExtension enforces lifecycle, high-frequency & delete guardrails, and blocks subagents', async () => {
  const items = []
  const runs = []
  let seq = 1
  const controller = {
    list: () => items,
    activeRuns: () => runs.filter(r => r.status === 'running'),
    recentRuns: async (limit = 20, automationId) =>
      (automationId ? runs.filter(r => r.automationId === automationId) : runs).slice(0, limit),
    add: async input => {
      const created = {
        ...input,
        id: `auto-${seq++}`,
        enabled: true,
        nextAt: computeNextAutomationRun(effectiveAutomationSchedule(input), Date.parse('2026-06-15T00:00:00.000Z')),
      }
      items.push(created)
      return created
    },
    update: async (id, input) => {
      const item = items.find(entry => entry.id === id)
      if (!item) return { status: 'missing' }
      Object.assign(item, input)
      return { status: 'updated', item }
    },
    enable: async (id, enabled) => {
      const item = items.find(entry => entry.id === id)
      if (!item) return false
      item.enabled = enabled
      return true
    },
    remove: async id => {
      const idx = items.findIndex(entry => entry.id === id)
      if (idx === -1) return 'missing'
      if (items[idx].enabled) return 'enabled'
      items.splice(idx, 1)
      return 'deleted'
    },
    run: async id => {
      const item = items.find(entry => entry.id === id)
      if (!item) return
      runs.unshift({
        id: `run-${seq++}`,
        automationId: id,
        name: item.name,
        workspace: item.workspace,
        profileId: item.profileId,
        trigger: 'manual',
        status: 'succeeded',
        acceptedAt: Date.now(),
        endedAt: Date.now(),
      })
    },
  }

  let sessionMeta = { profileId: 'steward', profileName: 'Steward' }
  const auditEvents = []
  const ext = automationToolsExtension({
    listWorkspaces: () => [{ id: 'ws-main', label: 'Main Workspace' }],
    listProfiles: () => [{
      id: 'prof-news',
      name: 'AI Newser',
      description: 'News',
      instructions: '',
      skillIds: [],
      mcpServers: [],
    }],
    getController: () => controller,
    governanceLog: { append: async input => { auditEvents.push(input) } },
    getSessionMeta: async () => sessionMeta,
  })

  const toolOf = bundle => bundle.tools[0]
  const exec = (bundle, args) => toolOf(bundle).execute(args, { conversationId: 10 }, {})
  const parse = res => JSON.parse(res.content[0].text)

  // 1. list_workspaces
  const wsRes = await exec(ext.listWorkspacesExt, {})
  assert.equal(wsRes.isError, false)
  assert.equal(parse(wsRes).workspaces[0].label, 'Main Workspace')

  // 2. High-frequency interval blocked without confirmation
  const hfBlocked = await exec(ext.createAutomationExt, {
    name: 'Too frequent',
    workspace: 'Main Workspace',
    profile: 'AI Newser',
    prompt: 'Ping',
    scheduleKind: 'interval',
    intervalMinutes: 5,
  })
  assert.equal(hfBlocked.isError, true)
  assert.match(parse(hfBlocked).error, /confirmHighFrequency/)

  // 3. Create daily task
  const createRes = await exec(ext.createAutomationExt, {
    name: 'LLM Morning Brief',
    workspace: 'Main Workspace',
    profile: 'AI Newser',
    prompt: 'Summarize LLM releases only.',
    scheduleKind: 'daily',
    time: '08:00',
    timezone: 'Asia/Shanghai',
  })
  assert.equal(createRes.isError, false)
  const created = parse(createRes).automation
  assert.equal(created.schedule.kind, 'daily')
  assert.equal(created.schedule.time, '08:00')

  // 4. list_automations
  const listRes = await exec(ext.listAutomationsExt, {})
  assert.equal(parse(listRes).count, 1)

  // 5. Run manually + list_automation_runs
  const runRes = await exec(ext.runAutomationExt, { automation: created.id })
  assert.equal(runRes.isError, false)
  const runsRes = await exec(ext.listAutomationRunsExt, { automation: created.id })
  assert.equal(parse(runsRes).count, 1)
  assert.equal(parse(runsRes).runs[0].trigger, 'manual')

  // 6. Delete blocked without confirmDelete, and blocked while enabled
  const delNoConfirm = await exec(ext.deleteAutomationExt, { automation: created.id, confirmDelete: false })
  assert.equal(delNoConfirm.isError, true)
  const delEnabled = await exec(ext.deleteAutomationExt, { automation: created.id, confirmDelete: true })
  assert.equal(delEnabled.isError, true)
  assert.match(parse(delEnabled).error, /Pause it first/)

  // 7. Pause -> delete succeeds
  const pauseRes = await exec(ext.updateAutomationExt, { automation: created.id, enabled: false })
  assert.equal(pauseRes.isError, false)
  assert.equal(parse(pauseRes).automation.enabled, false)

  const delOk = await exec(ext.deleteAutomationExt, { automation: created.id, confirmDelete: true })
  assert.equal(delOk.isError, false)
  assert.equal(items.length, 0)
  assert.ok(auditEvents.length >= 4)

  // 8. Subagent / delegated session is hard-blocked on all write tools
  sessionMeta = { internal: true, profileId: 'worker', profileName: 'Worker' }
  for (const bundle of [ext.createAutomationExt, ext.updateAutomationExt, ext.deleteAutomationExt, ext.runAutomationExt]) {
    const res = await exec(bundle, {
      automation: 'x',
      name: 'x',
      workspace: 'Main Workspace',
      profile: 'AI Newser',
      prompt: 'x',
      scheduleKind: 'daily',
      time: '08:00',
      confirmDelete: true,
    })
    assert.equal(res.isError, true, `${toolOf(bundle).name} must reject subagents`)
    assert.match(parse(res).error, /unavailable inside delegated subagent/)
  }
})

test('registry Steward and automation-task-manager are portable with zero local bindings', async () => {
  const agents = JSON.parse(await readFile(new URL('../registry/agents.json', import.meta.url), 'utf8'))
  const skills = JSON.parse(await readFile(new URL('../registry/skills.json', import.meta.url), 'utf8'))
  const steward = agents.entries.find(entry => entry.name === 'Steward')
  const skill = skills.entries.find(entry => entry.name === 'automation-task-manager')
  assert.ok(steward, 'Steward must be published in registry/agents.json')
  assert.ok(skill, 'automation-task-manager must be published in registry/skills.json')
  assert.deepEqual(steward.payload.recommendedMcpServers, [])
  assert.deepEqual(steward.payload.recommendedExtensions, [])
  assert.equal(steward.payload.memory?.enabled, true)
  assert.equal(steward.payload.memory?.mode, 'deferred')
  for (const tool of AUTOMATION_TOOLS) {
    assert.ok(steward.payload.tools.includes(tool), `Steward must include ${tool}`)
  }
  const serialized = JSON.stringify({ steward, skill })
  assert.doesNotMatch(serialized, /\/Users\/|\/home\/|DEEPSEEK_API_KEY|aihot/i)
})
