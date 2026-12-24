import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, webkit } from 'playwright-core'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

async function until(find, message, timeout = 15_000) {
  const start = Date.now()
  do {
    const value = await find()
    if (value) return value
    await sleep(50)
  } while (Date.now() - start < timeout)
  assert.fail(message)
}

async function startProvider({ delayMs = 0 } = {}) {
  const requests = []
  const endpoint = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    let payload = {}
    try { payload = JSON.parse(body) } catch {}
    requests.push(payload)
    if (delayMs) await sleep(delayMs)
    const frame = (delta, finishReason, extra = {}) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-automation-fixture', object: 'chat.completion.chunk', created: 1, model: payload.model,
      choices: [{ index: 0, delta, finish_reason: finishReason }], ...extra,
    }) + '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
    response.end(
      frame({ role: 'assistant', content: 'AUTOMATION_FIXTURE_OK' }, null) +
      frame({}, 'stop', { usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 } }) +
      'data: [DONE]\n\n',
    )
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  return {
    requests,
    url: `http://127.0.0.1:${endpoint.address().port}/v1`,
    async close() {
      endpoint.closeAllConnections()
      await new Promise(resolve => endpoint.close(resolve))
    },
  }
}

async function configureProvider(host, endpoint) {
  const catalog = await json(host, '/models/custom-provider', { body: {
    name: 'Automation fixture provider', api: 'openai-completions', baseUrl: endpoint.url,
    models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
  } })
  const provider = catalog.providers.find(item => item.id && item.name === 'Automation fixture provider').id
  await json(host, '/models/default', { body: { provider, modelId: 'fixture' } })
  return provider
}

async function addProfile(host, name, instructions, extra = {}) {
  return json(host, '/profiles', { status: 201, body: {
    name, description: '', instructions, skillIds: [], mcpServers: [], ...extra,
  } })
}

async function latestRun(host, automationId) {
  return (await json(host, `/automations/runs?automation=${automationId}`)).runs[0]
}

async function waitLatestRun(host, automationId, message = 'Automation run should settle') {
  return until(async () => {
    const run = await latestRun(host, automationId)
    return run && run.status !== 'starting' && run.status !== 'running' ? run : undefined
  }, message)
}

function updateBody(input) {
  return { action: 'update', ...input }
}

async function assertScheduleLayout(dialog, { stacked = false } = {}) {
  const row = await dialog.locator('.automation-schedule-fields').boundingBox()
  const agentField = await dialog.locator('.automation-agent-field').boundingBox()
  const repeatField = await dialog.locator('.automation-interval-field').boundingBox()
  const agent = await dialog.getByRole('combobox', { name: 'Agent' }).boundingBox()
  const repeat = await dialog.getByLabel('Repeat every (minutes)').boundingBox()
  assert.ok(row && agentField && repeatField && agent && repeat, 'Automation schedule fields should have layout boxes')
  if (stacked) {
    assert.ok(repeatField.y >= agentField.y + agentField.height - 1, 'Repeat should stack below Agent on narrow screens')
    assert.ok(Math.abs(agentField.x - repeatField.x) <= 1, 'Stacked fields should share the same left edge')
    assert.ok(Math.abs(agentField.width - repeatField.width) <= 1, 'Stacked fields should fill the same width')
  } else {
    assert.ok(Math.abs(agentField.y - repeatField.y) <= 1, 'Agent and Repeat should share one row')
    assert.ok(agentField.x + agentField.width < repeatField.x, 'Agent should be in the left column and Repeat in the right')
    assert.ok(Math.abs(agentField.width - repeatField.width) <= 1, 'Agent and Repeat columns should have equal width')
    assert.ok(Math.abs(agentField.width + repeatField.width + 12 - row.width) <= 2, 'The two columns should fill the row with the 12px gap')
    assert.ok(Math.abs(agent.y - repeat.y) <= 1, 'Agent trigger and Repeat input should align vertically')
  }
  assert.ok(Math.abs(agent.height - repeat.height) <= 1, 'Agent trigger and Repeat input should have equal height')
  assert.ok(Math.abs(agent.width - repeat.width) <= 1, 'Agent trigger and Repeat input should fill their columns equally')
}

test('edits persist, preserve identity and run records, recompute nextAt only when needed, and reject invalid updates', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const endpoint = await startProvider()
  try {
    let host = await working.start()
    await configureProvider(host, endpoint)
    const [workspace, secondWorkspace] = await json(host, '/workspaces')
    const alpha = await addProfile(host, 'Alpha agent', 'Use the Alpha instructions.')
    const beta = await addProfile(host, 'Beta agent', 'Use the Beta instructions.')

    const created = await json(host, '/automations', { status: 201, body: {
      name: 'Original task', workspace: workspace.id, intervalMinutes: 60, prompt: 'Original prompt', profileId: alpha.id,
    } })
    const defaultProfileTask = await json(host, '/automations', { status: 201, body: {
      name: 'Default profile task', workspace: workspace.id, intervalMinutes: 60, prompt: 'Default prompt',
    } })
    assert.equal(defaultProfileTask.profileId, 'default')
    await json(host, '/automations', { status: 400, body: {
      name: 'Bad agent', workspace: workspace.id, intervalMinutes: 60, prompt: 'Bad prompt', profileId: 'missing-profile',
    } })

    await json(host, `/automations/${created.id}`, { body: { action: 'run' } })
    const firstRun = await waitLatestRun(host, created.id, 'Initial automation run should finish')
    assert.equal(firstRun.status, 'succeeded')
    const beforeEdit = (await json(host, '/automations')).find(item => item.id === created.id)
    assert.ok(beforeEdit.lastSession)
    assert.equal(beforeEdit.enabled, true)

    const unchangedInterval = await json(host, `/automations/${created.id}`, { body: updateBody({
      name: 'Edited task', workspace: secondWorkspace.id, intervalMinutes: 60, prompt: 'Edited prompt', profileId: beta.id,
    }) })
    const edited = unchangedInterval.find(item => item.id === created.id)
    assert.equal(edited.id, created.id)
    assert.equal(edited.name, 'Edited task')
    assert.equal(edited.workspace, secondWorkspace.id)
    assert.equal(edited.prompt, 'Edited prompt')
    assert.equal(edited.profileId, beta.id)
    assert.equal(edited.intervalMinutes, 60)
    assert.equal(edited.enabled, true)
    assert.equal(edited.lastSession, beforeEdit.lastSession)
    assert.equal(edited.nextAt, beforeEdit.nextAt)

    const beforeIntervalUpdate = Date.now()
    const changedInterval = await json(host, `/automations/${created.id}`, { body: updateBody({
      name: 'Edited task', workspace: secondWorkspace.id, intervalMinutes: 15, prompt: 'Edited prompt', profileId: beta.id,
    }) })
    const afterIntervalUpdate = Date.now()
    const rescheduled = changedInterval.find(item => item.id === created.id)
    assert.equal(rescheduled.intervalMinutes, 15)
    assert.ok(rescheduled.nextAt >= beforeIntervalUpdate + 15 * 60_000 - 1_000)
    assert.ok(rescheduled.nextAt <= afterIntervalUpdate + 15 * 60_000 + 1_000)

    const pausedList = await json(host, `/automations/${created.id}`, { body: { action: 'enable', enabled: false } })
    const paused = pausedList.find(item => item.id === created.id)
    const pausedNextAt = paused.nextAt
    const pausedEdit = await json(host, `/automations/${created.id}`, { body: updateBody({
      name: 'Edited task', workspace: secondWorkspace.id, intervalMinutes: 30, prompt: 'Edited prompt', profileId: beta.id,
    }) })
    assert.equal(pausedEdit.find(item => item.id === created.id).nextAt, pausedNextAt)
    const resumed = await json(host, `/automations/${created.id}`, { body: { action: 'enable', enabled: true } })
    assert.ok(resumed.find(item => item.id === created.id).nextAt > Date.now() + 29 * 60_000)

    await json(host, `/automations/${randomUUID()}`, { status: 404, body: updateBody({
      name: 'Missing', workspace: workspace.id, intervalMinutes: 30, prompt: 'Missing', profileId: beta.id,
    }) })
    await json(host, `/automations/${created.id}`, { status: 404, body: updateBody({
      name: 'Bad workspace', workspace: 'missing-workspace', intervalMinutes: 30, prompt: 'Prompt', profileId: beta.id,
    }) })
    const badProfile = await json(host, `/automations/${created.id}`, { status: 400, body: updateBody({
      name: 'Bad profile', workspace: workspace.id, intervalMinutes: 30, prompt: 'Prompt', profileId: 'missing-profile',
    }) })
    assert.match(badProfile.error, /Profile not found/)
    await json(host, `/automations/${created.id}`, { status: 400, body: updateBody({
      name: 'Bad interval', workspace: workspace.id, intervalMinutes: 0, prompt: 'Prompt', profileId: beta.id,
    }) })
    await json(host, `/automations/${created.id}`, { status: 400, body: updateBody({
      name: 'Bad prompt', workspace: workspace.id, intervalMinutes: 30, prompt: '   ', profileId: beta.id,
    }) })
    await json(host, `/automations/${created.id}`, { status: 400, body: updateBody({
      name: '  ', workspace: workspace.id, intervalMinutes: 30, prompt: 'Prompt', profileId: beta.id,
    }) })

    const afterFailures = (await json(host, '/automations')).find(item => item.id === created.id)
    assert.equal(afterFailures.name, 'Edited task')
    assert.equal(afterFailures.workspace, secondWorkspace.id)
    assert.equal(afterFailures.intervalMinutes, 30)
    assert.equal(afterFailures.prompt, 'Edited prompt')
    assert.equal(afterFailures.profileId, beta.id)
    assert.equal(afterFailures.lastSession, beforeEdit.lastSession)
    assert.equal(afterFailures.enabled, true)

    await host.stop()
    host = await working.start()
    const restored = (await json(host, '/automations')).find(item => item.id === created.id)
    assert.deepEqual(restored, afterFailures)
  } finally {
    await working.close()
    await endpoint.close()
  }
})

test('legacy tasks without profileId migrate to Default and dispatch with that profile', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const endpoint = await startProvider()
  try {
    let host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const task = await json(host, '/automations', { status: 201, body: {
      name: 'Legacy task', workspace: workspace.id, intervalMinutes: 60, prompt: 'Legacy prompt',
    } })
    const second = await addProfile(host, 'Other agent', 'Use other agent instructions.')
    await host.stop()
    const preferencesPath = join(working.data, 'preferences.json')
    const preferences = JSON.parse(await readFile(preferencesPath, 'utf8'))
    const stored = preferences.automations.find(item => item.id === task.id)
    delete stored.profileId
    stored.enabled = false
    await writeFile(preferencesPath, JSON.stringify(preferences, null, 2) + '\n')

    host = await working.start()
    await configureProvider(host, endpoint)
    const migrated = (await json(host, '/automations')).find(item => item.id === task.id)
    assert.equal(migrated.profileId, 'default')
    const persisted = JSON.parse(await readFile(preferencesPath, 'utf8')).automations.find(item => item.id === task.id)
    assert.equal(persisted.profileId, 'default')

    await json(host, `/automations/${task.id}`, { body: updateBody({
      name: 'Legacy task', workspace: workspace.id, intervalMinutes: 60, prompt: 'Legacy prompt', profileId: second.id,
    }) })
    await json(host, `/automations/${task.id}`, { body: updateBody({
      name: 'Legacy task', workspace: workspace.id, intervalMinutes: 60, prompt: 'Legacy prompt', profileId: 'default',
    }) })
    await json(host, `/automations/${task.id}`, { body: { action: 'run' } })
    const run = await waitLatestRun(host, task.id)
    assert.equal(run.status, 'succeeded')
    const session = (await json(host, '/sessions')).find(item => item.id === run.sessionId)
    assert.equal(session.profile.id, 'default')
    assert.equal(session.profile.name, 'Default')
  } finally {
    await working.close()
    await endpoint.close()
  }
})

test('dispatch uses the selected Agent profile and deleted profiles fail with a readable error', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const endpoint = await startProvider()
  try {
    const host = await working.start()
    await configureProvider(host, endpoint)
    const [workspace] = await json(host, '/workspaces')
    const alpha = await addProfile(host, 'Alpha dispatch agent',
      'AUTOMATION_PROFILE_ALPHA_INSTRUCTIONS: reply with the fixture token.', { tools: ['read'] })
    const task = await json(host, '/automations', { status: 201, body: {
      name: 'Profile dispatch task', workspace: workspace.id, intervalMinutes: 60,
      prompt: 'AUTOMATION_ALPHA_PROMPT', profileId: alpha.id,
    } })

    await json(host, `/automations/${task.id}`, { body: { action: 'run' } })
    const run = await waitLatestRun(host, task.id)
    assert.equal(run.status, 'succeeded')
    const sessions = await json(host, '/sessions')
    const session = sessions.find(item => item.id === run.sessionId)
    assert.equal(session.profile.id, alpha.id)
    assert.equal(session.profile.name, 'Alpha dispatch agent')
    const snapshot = await eventUntil(host, session.id, frame =>
      !frame.busy && frame.messages.some(message => message.kind === 'user'))
    assert.ok(snapshot.messages.some(message => message.kind === 'user'))
    const request = endpoint.requests.at(-1)
    const requestText = JSON.stringify(request)
    assert.match(requestText, /AUTOMATION_PROFILE_ALPHA_INSTRUCTIONS/)
    assert.match(requestText, /AUTOMATION_ALPHA_PROMPT/)
    const toolNames = (request.tools ?? []).map(tool => tool.function?.name ?? tool.name)
    assert.ok(toolNames.includes('read'))
    assert.ok(!toolNames.includes('bash') && !toolNames.includes('write'))

    const removed = await json(host, `/profiles/${alpha.id}/remove`, { body: {} })
    assert.equal(removed.removed, true)
    await json(host, `/automations/${task.id}`, { body: { action: 'run' } })
    const failed = await waitLatestRun(host, task.id)
    assert.equal(failed.status, 'failed')
    assert.equal(failed.reason, 'profile-unavailable')
    assert.equal((await json(host, '/sessions')).length, sessions.length)
    const failedTask = (await json(host, '/automations')).find(item => item.id === task.id)
    assert.match(failedTask.lastError, /Agent unavailable.*profile not found/i)
    assert.equal(failedTask.lastSession, run.sessionId)

    const rejected = await json(host, `/automations/${task.id}`, { status: 400, body: updateBody({
      name: 'Still missing', workspace: workspace.id, intervalMinutes: 60, prompt: 'Prompt', profileId: alpha.id,
    }) })
    assert.match(rejected.error, /Profile not found/)
    const updated = await json(host, `/automations/${task.id}`, { body: updateBody({
      name: 'Recovered task', workspace: workspace.id, intervalMinutes: 60, prompt: 'Recovered prompt', profileId: 'default',
    }) })
    const recovered = updated.find(item => item.id === task.id)
    assert.equal(recovered.lastError, failedTask.lastError)
    await json(host, `/automations/${task.id}`, { body: { action: 'run' } })
    const resumed = await waitLatestRun(host, task.id)
    assert.equal(resumed.status, 'succeeded')
    assert.equal((await json(host, '/automations')).find(item => item.id === task.id).lastError, undefined)
  } finally {
    await working.close()
    await endpoint.close()
  }
})

test('editing during a run keeps the dispatched snapshot and the next run uses the updated configuration', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const endpoint = await startProvider({ delayMs: 700 })
  try {
    const host = await working.start()
    await configureProvider(host, endpoint)
    const [workspace] = await json(host, '/workspaces')
    const alpha = await addProfile(host, 'Running Alpha', 'AUTOMATION_SNAPSHOT_ALPHA_INSTRUCTIONS')
    const beta = await addProfile(host, 'Updated Beta', 'AUTOMATION_SNAPSHOT_BETA_INSTRUCTIONS')
    const task = await json(host, '/automations', { status: 201, body: {
      name: 'Running task', workspace: workspace.id, intervalMinutes: 60,
      prompt: 'OLD_PROMPT_ALPHA', profileId: alpha.id,
    } })

    await json(host, `/automations/${task.id}`, { body: { action: 'run' } })
    await json(host, `/automations/${task.id}`, { body: updateBody({
      name: 'Updated task', workspace: workspace.id, intervalMinutes: 60,
      prompt: 'NEW_PROMPT_BETA', profileId: beta.id,
    }) })
    assert.equal((await json(host, '/sessions')).length, 1)
    const first = await waitLatestRun(host, task.id)
    assert.equal(first.status, 'succeeded')
    const firstSession = (await json(host, '/sessions')).find(item => item.id === first.sessionId)
    assert.equal(firstSession.profile.id, alpha.id)
    const firstSnapshot = await eventUntil(host, first.sessionId, frame =>
      !frame.busy && frame.messages.some(message => message.kind === 'user'))
    assert.ok(!JSON.stringify(firstSnapshot).includes('NEW_PROMPT_BETA'))
    assert.ok(endpoint.requests[0] && JSON.stringify(endpoint.requests[0]).includes('OLD_PROMPT_ALPHA'))
    assert.ok(JSON.stringify(endpoint.requests[0]).includes('AUTOMATION_SNAPSHOT_ALPHA_INSTRUCTIONS'))

    await json(host, `/automations/${task.id}`, { body: { action: 'run' } })
    const second = await waitLatestRun(host, task.id)
    assert.equal(second.status, 'succeeded')
    assert.notEqual(second.sessionId, first.sessionId)
    const secondSession = (await json(host, '/sessions')).find(item => item.id === second.sessionId)
    assert.equal(secondSession.profile.id, beta.id)
    const secondSnapshot = await eventUntil(host, second.sessionId, frame =>
      !frame.busy && frame.messages.some(message => message.kind === 'user'))
    assert.ok(JSON.stringify(secondSnapshot).includes('NEW_PROMPT_BETA'))
    assert.ok(JSON.stringify(endpoint.requests.at(-1)).includes('NEW_PROMPT_BETA'))
    assert.ok(JSON.stringify(endpoint.requests.at(-1)).includes('AUTOMATION_SNAPSHOT_BETA_INSTRUCTIONS'))
  } finally {
    await working.close()
    await endpoint.close()
  }
})

test('Chrome creates, edits, filters agents, guards duplicate saves, and handles profile load failure', { timeout: 60_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const custom = await addProfile(host, 'Custom Agent', 'Custom agent instructions.')
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const wait = { timeout: 15_000 }
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Automations', exact: true }).click()
    const table = page.getByRole('table', { name: 'Scheduled tasks' })
    await page.getByRole('button', { name: 'New automation' }).click()
    let dialog = page.getByRole('dialog', { name: 'New automation' })
    await dialog.getByLabel('Name').fill('Browser task')
    await chooseOption(dialog.getByLabel('Workspace'), 'workspace-two')
    await assertScheduleLayout(dialog)
    const agent = dialog.getByRole('combobox', { name: 'Agent' })
    assert.match(await agent.textContent(), /Default/)
    assert.equal(await agent.getAttribute('title'), 'Default')
    await agent.click()
    const agentList = dialog.getByRole('listbox', { name: 'Agent' })
    assert.deepEqual(await agentList.getByRole('option').allTextContents(), ['Default', 'Custom Agent'])
    await agentList.getByRole('option', { name: 'Custom Agent', exact: true }).click()
    assert.match(await agent.textContent(), /Custom Agent/)
    assert.equal(await agent.getAttribute('title'), 'Custom Agent')
    await dialog.getByLabel('Repeat every (minutes)').fill('45')
    await dialog.getByLabel('Prompt').fill('Browser prompt')
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 15_000 })
    const row = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Browser task' }) })
    await row.waitFor(wait)
    assert.deepEqual(await table.getByRole('columnheader').allTextContents(),
      ['Name', 'Workspace', 'Agent', 'Schedule', 'Status', 'Next run', 'Actions'])
    assert.deepEqual((await row.getByRole('cell').allTextContents()).slice(0, 4),
      ['workspace-two', 'Custom Agent', 'Every 45 min', 'Active'])
    let stored = (await json(host, '/automations'))[0]
    assert.equal(stored.profileId, custom.id)
    assert.equal(stored.intervalMinutes, 45)
    const actions = row.getByRole('cell').last().getByRole('button')
    assert.deepEqual(await actions.evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), [
      'Run now: Browser task', 'Pause: Browser task', 'Run history for Browser task', 'Edit scheduled task: Browser task',
    ])
    assert.equal(await row.locator('.lucide-pencil').count(), 1)
    assert.equal(await page.getByRole('button', { name: 'Delete task: Browser task' }).count(), 0)

    const edit = row.getByRole('button', { name: 'Edit scheduled task: Browser task' })
    await edit.focus()
    await page.keyboard.press('Enter')
    dialog = page.getByRole('dialog', { name: 'Edit scheduled task' })
    await dialog.waitFor(wait)
    assert.equal(await dialog.getByLabel('Name').inputValue(), 'Browser task')
    assert.equal(await dialog.getByRole('combobox', { name: 'Workspace' }).getAttribute('data-value'), stored.workspace)
    assert.equal(await dialog.getByLabel('Repeat every (minutes)').inputValue(), '45')
    assert.equal(await dialog.getByLabel('Prompt').inputValue(), 'Browser prompt')
    assert.match(await dialog.getByRole('combobox', { name: 'Agent' }).textContent(), /Custom Agent/)
    await assertScheduleLayout(dialog)

    await page.setViewportSize({ width: 390, height: 844 })
    await assertScheduleLayout(dialog, { stacked: true })
    const bounds = await dialog.boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390)
    assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    await page.setViewportSize({ width: 1280, height: 800 })

    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await edit.evaluate(button => document.activeElement === button), true)

    await edit.press('Enter')
    dialog = page.getByRole('dialog', { name: 'Edit scheduled task' })
    await dialog.getByLabel('Name').fill('Browser task edited')
    await chooseOption(dialog.getByLabel('Workspace'), 'workspace-one')
    await dialog.getByRole('combobox', { name: 'Agent' }).click()
    await dialog.getByRole('listbox', { name: 'Agent' }).getByRole('option', { name: 'Default', exact: true }).click()
    await dialog.getByLabel('Repeat every (minutes)').fill('30')
    await dialog.getByLabel('Prompt').fill('Edited browser prompt')
    let updates = 0
    let releaseUpdate
    const heldUpdate = new Promise(resolve => { releaseUpdate = resolve })
    await page.route('**/api/automations/*', async route => {
      if (route.request().method() === 'POST' && route.request().postDataJSON()?.action === 'update') {
        updates++
        await heldUpdate
      }
      await route.continue()
    })
    const save = dialog.getByRole('button', { name: 'Save', exact: true })
    await save.click()
    const saving = dialog.getByRole('button', { name: 'Saving…', exact: true })
    await saving.waitFor(wait)
    assert.equal(await saving.isDisabled(), true)
    releaseUpdate()
    await dialog.waitFor({ state: 'hidden', timeout: 15_000 })
    assert.equal(updates, 1)
    await page.unroute('**/api/automations/*')
    const editedRow = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Browser task edited', exact: true }) })
    await editedRow.waitFor(wait)
    assert.deepEqual((await editedRow.getByRole('cell').allTextContents()).slice(0, 4),
      ['workspace-one', 'Default', 'Every 30 min', 'Active'])
    stored = (await json(host, '/automations'))[0]
    assert.equal(stored.name, 'Browser task edited')
    assert.equal(stored.profileId, 'default')
    assert.equal(stored.intervalMinutes, 30)
    assert.equal(stored.prompt, 'Edited browser prompt')

    await page.reload()
    await table.getByRole('rowheader', { name: 'Browser task edited', exact: true }).waitFor(wait)
    assert.equal(await page.getByRole('button', { name: 'Run history for Browser task edited' }).count(), 1)

    let profileRequests = 0
    await page.route('**/api/profiles', route => {
      profileRequests++
      if (profileRequests === 1) return route.continue()
      return route.fulfill({
        status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Profiles offline' }),
      })
    })
    await page.goto(host.url + '/?page=library')
    await page.getByRole('button', { name: 'Automations', exact: true }).click()
    await page.getByRole('button', { name: 'New automation' }).click()
    dialog = page.getByRole('dialog', { name: 'New automation' })
    const profilesAlert = dialog.getByRole('alert').filter({ hasText: 'Could not load agents. Close this dialog and try again.' })
    await profilesAlert.waitFor(wait)
    const scheduleRow = await dialog.locator('.automation-schedule-fields').boundingBox()
    const alertBox = await profilesAlert.boundingBox()
    assert.ok(scheduleRow && alertBox && alertBox.y >= scheduleRow.y + scheduleRow.height - 1,
      'Profile load error should appear below the schedule row')
    assert.equal(await dialog.getByRole('button', { name: 'Create', exact: true }).isDisabled(), true)
    assert.equal(await dialog.getByRole('combobox', { name: 'Agent' }).isDisabled(), true)
  } finally {
    await browser?.close()
    await working.close()
  }
})

test('WebKit selects an Agent and edits a scheduled task', { skip: process.platform !== 'darwin', timeout: 45_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    await addProfile(host, 'WebKit Agent', 'WebKit agent instructions.')
    browser = await webkit.launch()
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const wait = { timeout: 15_000 }
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Automations', exact: true }).click()
    await page.getByRole('button', { name: 'New automation' }).click()
    let dialog = page.getByRole('dialog', { name: 'New automation' })
    await dialog.getByLabel('Name').fill('WebKit task')
    await dialog.getByRole('combobox', { name: 'Agent' }).click()
    await dialog.getByRole('listbox', { name: 'Agent' }).getByRole('option', { name: 'WebKit Agent', exact: true }).click()
    assert.match(await dialog.getByRole('combobox', { name: 'Agent' }).textContent(), /WebKit Agent/)
    await dialog.getByLabel('Prompt').fill('WebKit prompt')
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 15_000 })
    const edit = page.getByRole('button', { name: 'Edit scheduled task: WebKit task' })
    await edit.click()
    dialog = page.getByRole('dialog', { name: 'Edit scheduled task' })
    assert.match(await dialog.getByRole('combobox', { name: 'Agent' }).textContent(), /WebKit Agent/)
    await dialog.getByLabel('Name').fill('WebKit task edited')
    await dialog.getByRole('combobox', { name: 'Agent' }).click()
    await dialog.getByRole('listbox', { name: 'Agent' }).getByRole('option', { name: 'Default', exact: true }).click()
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 15_000 })
    await page.getByRole('rowheader', { name: 'WebKit task edited', exact: true }).waitFor(wait)
    const stored = (await json(host, '/automations'))[0]
    assert.equal(stored.name, 'WebKit task edited')
    assert.equal(stored.profileId, 'default')
  } finally {
    await browser?.close()
    await working.close()
  }
})
