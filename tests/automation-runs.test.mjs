import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import { manageProfiles } from '../apps/server/profiles.ts'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)
const pause = { action: 'enable', enabled: false }

async function until(find, message) {
  const start = Date.now()
  do {
    const value = await find()
    if (value) return value
    await setTimeout(250)
  } while (Date.now() - start < 50_000)
  assert.fail(message)
}

test('real automation replies survive restart and can be opened from the task history dialog', { timeout: 100_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const task = await json(host, '/automations', { status: 201, body: {
      name: 'Daily summary', workspace: workspace.id, intervalMinutes: 60, prompt: 'Reply exactly SCHEDULE_TRACE_OK.',
    } })
    for (let i = 0; i < 2; i++) await json(host, `/automations/${task.id}`, { body: { action: 'run' } })
    const getRuns = async () => (await json(host, `/automations/runs?automation=${task.id}`)).runs
    await json(host, '/automations/runs', { status: 400 })
    const initial = await getRuns()
    assert.equal(initial.length, 2)
    assert.equal(new Set(initial.map(run => run.id)).size, 2)
    assert.equal(new Set(initial.map(run => run.sessionId)).size, 2)
    for (const record of initial) {
      assert.equal(record.trigger, 'manual')
      assert.equal(record.sessionAvailable, true)
      await eventUntil(host, record.sessionId, frame => !frame.busy && frame.messages.some(item =>
        item.kind === 'assistant' && item.text.includes('SCHEDULE_TRACE_OK')))
    }
    const finished = await until(async () => {
      const records = await getRuns()
      return records.every(run => run.status === 'succeeded') && records
    }, 'Both runs should settle after the real Qwen replies')
    assert.ok(finished.every(run => run.startedAt >= run.acceptedAt && run.endedAt >= run.startedAt))
    await host.stop('SIGKILL')
    host = await working.start()
    assert.deepEqual(await getRuns(), finished)

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Automations', exact: true }).click()
    const history = page.getByRole('button', { name: 'Run history for Daily summary' })
    await history.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Run history' })
    await dialog.getByText('Succeeded', { exact: true }).first().waitFor()
    assert.equal(await dialog.getByText('Succeeded', { exact: true }).count(), 2)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Run history for Daily summary')
    await history.click()
    await dialog.getByRole('button', { name: 'Open chat' }).first().click()
    await page.locator('.assistant-message').getByText('SCHEDULE_TRACE_OK').waitFor()
    assert.equal(new URL(page.url()).searchParams.get('session'), String(finished[0].sessionId))

    await json(host, `/automations/${task.id}`, { body: pause })
    await json(host, `/sessions/${finished[0].sessionId}/delete`, { body: {} })
    await page.getByRole('button', { name: 'Automations', exact: true }).click()
    const paused = page.locator('.status-label', { hasText: 'Paused' })
    await paused.locator('.status-dot').waitFor()
    assert.equal(await page.getByRole('button', { name: 'All runs', exact: true }).count(), 0)
    await history.click()
    await dialog.getByText('Source chat unavailable').waitFor()
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    await json(host, `/automations/${task.id}`, { body: { action: 'delete' } })
    assert.equal((await getRuns()).length, 2)
  } finally { await browser?.close(); await working.close() }
})

test('recovery distinguishes pre-dispatch, bound-only, and admitted SQLite runs and claims a scheduled time once', { timeout: 100_000 }, async () => {
  const working = await fixture()
  try {
    let host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const add = name => json(host, '/automations', { status: 201, body: {
      name, workspace: workspace.id, intervalMinutes: 60, prompt: 'Reply exactly RECOVERY_OK.',
    } })
    const [task, schedule, legacyTask, unavailableTask] = await Promise.all([
      add('Recovery'), add('Due once'), add('Imported'), add('Missing workspace'),
    ])
    await host.stop()
    const store = await openPreferences(join(working.data, 'preferences.json'))
    const models = await configureModels(store)
    const pi = await openPi(join(working.data, 'sessions.sqlite'), () => [workspace], false, models, store, async () => [])
    const recovery = Array.from({ length: 3 }, () => ({
      id: randomUUID(), automationId: task.id, name: task.name, workspace: workspace.id,
      trigger: 'manual', status: 'starting', acceptedAt: Date.now(),
    }))
    let onlyBound, admitted, legacyId
    try {
      onlyBound = (await pi.create(workspace, manageProfiles(store).list()[0], undefined, undefined, recovery[1].id)).id
      admitted = (await pi.create(workspace, manageProfiles(store).list()[0], undefined, undefined, recovery[2].id)).id
      legacyId = (await pi.create(workspace, manageProfiles(store).list()[0])).id
      assert.equal(await pi.send(await pi.find(admitted), task.prompt, recovery[2].id, 'automation'), 'accepted')
    } finally { await pi.close() }
    const scheduledFor = Date.now() - 1000
    await store.update(draft => {
      // Represent the preferences commit at each interruption boundary. The SQLite binding and admission use the real adapter.
      draft.automationRuns = recovery
      draft.automations.find(item => item.id === schedule.id).nextAt = scheduledFor
      draft.automations.find(item => item.id === unavailableTask.id).workspace = 'old-workspace'
      draft.automations.find(item => item.id === legacyTask.id).lastSession = legacyId
    })
    host = await working.start()
    const restored = (await json(host, `/automations/runs?automation=${task.id}`)).runs
    assert.equal(restored[0].status, 'interrupted')
    assert.equal(restored[0].sessionId, undefined)
    assert.equal(restored[1].status, 'interrupted')
    assert.equal(restored[1].sessionId, onlyBound)
    assert.equal(restored[2].sessionId, admitted)
    await eventUntil(host, admitted, frame => !frame.busy && frame.messages.some(item => item.kind === 'assistant' && item.text.includes('RECOVERY_OK')))
    const getScheduled = () => json(host, `/automations/runs?automation=${schedule.id}`)
    const scheduled = await until(async () => {
      const { runs } = await getScheduled()
      return runs[0]?.status === 'succeeded' && runs
    }, 'The scheduled run should finish')
    assert.equal(scheduled.length, 1)
    assert.equal(scheduled[0].trigger, 'scheduled')
    assert.equal(scheduled[0].scheduledFor, scheduledFor)

    await json(host, `/automations/${unavailableTask.id}`, { body: { action: 'run' } })
    const [failed] = (await json(host, `/automations/runs?automation=${unavailableTask.id}`)).runs
    assert.equal(failed.status, 'failed')
    assert.equal(failed.reason, 'workspace-unavailable')
    assert.equal(failed.sessionId, undefined)
    await host.stop()
    host = await working.start()
    assert.deepEqual((await getScheduled()).runs, scheduled)
    assert.equal((await json(host, '/sessions')).length, 4)

    // Simulate an upgrade from a preferences file whose only history was lastSession.
    await host.stop()
    const oldStore = await openPreferences(join(working.data, 'preferences.json'))
    await oldStore.update(draft => { delete draft.automationRuns })
    host = await working.start()
    const [legacy] = (await json(host, `/automations/runs?automation=${legacyTask.id}`)).runs
    assert.equal(legacy.trigger, 'legacy')
    assert.equal(legacy.status, 'unknown')
    assert.equal(legacy.sessionId, legacyId)
    assert.equal(legacy.acceptedAt, undefined)
  } finally { await working.close() }
})
