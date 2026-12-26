import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json, eventUntil } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function finished(host, sessionId, assistantCount = 1) {
  return eventUntil(host, sessionId, frame => !frame.busy && (frame.failure || frame.messages.filter(item => item.kind === 'assistant').length >= assistantCount))
}

test('Trace numbers runs in trigger order across pages and defaults to the latest run', { timeout: 40_000 }, async () => {
  const working = await fixture()
  const upstream = createServer((request, response) => {
    request.resume()
    response.writeHead(400, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: { message: 'Trace numbering fixture' } }))
  })
  let browser
  try {
    upstream.listen(0, '127.0.0.1')
    await once(upstream, 'listening')
    const host = await working.start({ coding: false })
    const { providers } = await json(host, '/models/custom-provider', { body: {
      name: 'Trace fixture', api: 'openai-completions', baseUrl: `http://127.0.0.1:${upstream.address().port}`,
      models: [{ id: 'test', name: 'Test', contextWindow: 8192, maxTokens: 1024 }],
    } })
    const model = { provider: providers.find(item => item.custom).id, modelId: 'test' }
    const session = await json(host, '/sessions', { status: 201, body: { model } })
    const path = `/sessions/${session.id}`
    const ids = Array.from({ length: 27 }, () => randomUUID())
    for (const requestId of ids) {
      await json(host, path + '/messages', { status: 202, body: { requestId, text: 'Trace order fixture' } })
      const deadline = Date.now() + 2000
      let status
      do {
        status = (await json(host, path + '/trace?run=' + requestId)).selected?.run.status
        if (status !== 'failed') await setTimeout(20)
      } while (status !== 'failed' && Date.now() < deadline)
      assert.equal(status, 'failed')
    }
    const latest = await json(host, path + '/trace')
    assert.equal(latest.selected.run.number, 27)
    const first = await json(host, path + '/trace?run=' + ids[0])
    assert.equal(first.selected.run.number, 1)

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage()
    await page.addInitScript(() => localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools'))
    await page.goto(host.url + '?session=' + session.id + '&trace=latest')
    const picker = page.getByRole('combobox', { name: 'Select run' })
    const list = page.getByRole('listbox', { name: 'Select run' })
    const numbers = async () => {
      await picker.click()
      await list.waitFor()
      const labels = await list.getByRole('option').allTextContents()
      await page.keyboard.press('Escape')
      await list.waitFor({ state: 'detached' })
      return labels.map(label => parseInt(label.replace(/^#/, ''), 10))
    }
    await picker.getByText(/^#27 · /).waitFor({ state: 'attached' })
    assert.equal(await picker.getAttribute('aria-haspopup'), 'listbox')
    assert.equal(await page.locator('select[aria-label="Select run"]').count(), 0)
    assert.deepEqual(await numbers(), Array.from({ length: 25 }, (_, index) => index + 3))
    await picker.click()
    assert.equal(await list.getByRole('option', { name: /^#27 · / }).getAttribute('aria-selected'), 'true')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Older runs' }).click()
    assert.deepEqual(await numbers(), [1, 2])
    await picker.click()
    await list.getByRole('option', { name: /^#1 · / }).click()
    await page.waitForURL(url => url.searchParams.get('trace') === ids[0])
    await page.reload()
    await picker.getByText('Selected run from another page').waitFor({ state: 'attached' })
    assert.equal((await json(host, path + '/trace?run=' + ids[0])).selected.run.number, 1)
  } finally {
    await browser?.close()
    await working.close()
    if (upstream.listening) await new Promise(resolve => upstream.close(resolve))
  }
})

test('real Qwen model and write steps survive restart, project redacted details, and preserve drafts in Chrome', { timeout: 100_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start({ coding: true })
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { body: { workspace: workspace.id }, status: 201 })
    const file = join(working.paths[0], 'trace-deliverable.txt')
    const privateText = 'TRACE_PRIVATE_CONTENT_6F78'
    const secret = 'TRACE_SECRET_VALUE_970'
    const contents = privateText + '\npassword: ' + secret
    const firstId = randomUUID()
    const secondId = randomUUID()
    const submit = (requestId, text) => json(host, `/sessions/${session.id}/messages`, { status: 202, body: { requestId, text } })
    await submit(firstId, `Use the write tool to create the file ${file} with the exact two lines inside the delimiters:\n---\n${contents}\n---\n After it succeeds, say only WRITTEN_OK.`)
    const first = await finished(host, session.id)
    assert.equal(first.failure, undefined)
    assert.ok(first.messages.some(item => item.kind === 'tool' && item.name === 'write' && item.status === 'done'))
    assert.equal((await readFile(file, 'utf8')).trim(), contents)
    await submit(secondId, 'Respond with SECOND_TRACE_OK and use no tools.')
    const second = await finished(host, session.id, 2)
    assert.equal(second.failure, undefined)
    const getTrace = (run = '') => json(host, `/sessions/${session.id}/trace${run ? '?run=' + run : ''}`)
    const history = await getTrace(firstId)
    assert.deepEqual(history.runs.map(run => run.id), [secondId, firstId])
    assert.ok(history.runs.every(run => run.source === 'chat' && run.status === 'succeeded'))
    assert.ok(history.runs.every(run => run.acceptedAt <= run.startedAt && run.startedAt <= run.endedAt))
    assert.equal(history.selected.run.id, firstId)
    assert.ok(history.selected.totalTokens > 0)
    const write = history.selected.steps.find(step => step.kind === 'tool' && step.name === 'write')
    assert.ok(write?.artifactId)
    assert.ok(write.durationMs >= 0)
    assert.ok(history.selected.steps.some(step => step.kind === 'model' && step.provider && step.totalTokens))
    assert.ok(!(await getTrace(secondId)).selected.steps.some(step => step.kind === 'tool'))
    assert.equal(JSON.parse(write.input).content.trim(), privateText + '\npassword: ***')
    assert.match(write.output, /trace-deliverable\.txt/)
    assert.ok(history.selected.steps.some(step => step.kind === 'model' && step.output?.includes('WRITTEN_OK')))
    const callingModel = history.selected.steps.find(step => step.kind === 'model' && write.id.startsWith(step.id + '-tool-'))
    assert.match(callingModel?.output, /^Tool calls:\n- write/)
    assert.ok(!callingModel.output.includes(contents))
    const safeResponse = JSON.stringify(history)
    for (const privateValue of [secret, 'SECOND_TRACE_OK', 'errorMessage', 'arguments']) {
      assert.ok(!safeResponse.includes(privateValue), privateValue)
    }
    await host.stop('SIGKILL')
    host = await working.start({ coding: true })
    assert.deepEqual(await getTrace(firstId), history)

    const task = await json(host, '/automations', { status: 201, body: {
      name: 'Traceable schedule', workspace: workspace.id, intervalMinutes: 60, prompt: 'Reply exactly FROM_AUTOMATION.',
    } })
    await json(host, `/automations/${task.id}`, { body: { action: 'run' } })
    const [automationRun] = (await json(host, `/automations/runs?automation=${task.id}`)).runs
    await finished(host, automationRun.sessionId)
    const automationTrace = await json(host, `/sessions/${automationRun.sessionId}/trace?run=${automationRun.id}`)
    assert.equal(automationTrace.selected.run.id, automationRun.id)
    assert.equal(automationTrace.selected.run.source, 'automation')
    const foreign = await json(host, `/sessions/${session.id}/trace?run=${automationRun.id}`)
    assert.equal(foreign.selected, undefined)

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
    await page.addInitScript(() => {
      if (localStorage.getItem('ohmyagent.removed-ui-plugins') === null && localStorage.getItem('ohmyagent.enabled-ui-plugins') === null) {
        localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools')
      }
    })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(host.url + '?session=' + session.id)
    await page.getByText('SECOND_TRACE_OK', { exact: true }).waitFor()
    await page.getByRole('tab', { name: 'Trace' }).waitFor()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    const traceSwitch = settings.getByRole('switch', { name: /Enable Harness Lab/ })
    assert.equal(await traceSwitch.isChecked(), true)
    await traceSwitch.click()
    assert.equal(await traceSwitch.isChecked(), false)
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    assert.equal(await page.getByRole('tab', { name: 'Trace' }).count(), 0)
    await page.reload()
    await page.getByText('SECOND_TRACE_OK', { exact: true }).waitFor()
    assert.equal(await page.getByRole('tab', { name: 'Trace' }).count(), 0)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    await traceSwitch.click()
    assert.equal(await traceSwitch.isChecked(), true)
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    await page.getByRole('tab', { name: 'Trace' }).waitFor()
    await page.getByRole('button', { name: 'Automations', exact: true }).click()
    await page.getByRole('button', { name: 'Run history for Traceable schedule' }).click()
    await page.getByRole('button', { name: 'View trace' }).click()
    const trace = page.getByRole('tab', { name: 'Trace' })
    const chat = page.getByRole('tab', { name: 'Chat' })
    await page.getByRole('heading', { name: 'Automation run' }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('trace'), automationRun.id)
    assert.equal(await trace.getAttribute('aria-selected'), 'true')
    const traceWidth = () => page.locator('.trace-panel').evaluate(element => parseFloat(getComputedStyle(element).width))
    await page.setViewportSize({ width: 1600, height: 900 })
    assert.equal(await traceWidth(), 1280)
    await trace.focus()
    await page.keyboard.press('ArrowLeft')
    assert.equal(await chat.getAttribute('aria-selected'), 'true')
    assert.ok(Math.abs(await page.locator('.composer-area').evaluate(element => parseFloat(getComputedStyle(element).width)) - 876.8) < 1)
    await page.getByRole('textbox', { name: 'Message' }).fill('Draft across tabs')
    await trace.click()
    await page.getByRole('region', { name: 'Run details' }).waitFor()
    await chat.click()
    assert.equal(await page.getByRole('textbox', { name: 'Message' }).inputValue(), 'Draft across tabs')

    await page.goto(host.url + `?session=${session.id}&trace=${firstId}`)
    const timeline = page.getByRole('table', { name: 'Timeline' })
    await timeline.getByRole('rowgroup').last().waitFor()
    assert.deepEqual(await timeline.getByRole('columnheader').allTextContents(), ['#', 'Kind', 'Summary', 'Tokens', 'Timing', 'Status', 'Duration'])
    await timeline.getByRole('rowheader', { name: /Turn 2.*Chat input/ }).waitFor()
    assert.equal(await page.getByRole('combobox', { name: 'Filter by step kind' }).count(), 0)
    assert.equal(await page.getByRole('searchbox', { name: 'Search timeline' }).count(), 0)
    const summary = page.getByRole('group', { name: 'Timeline summary' })
    assert.equal(await summary.getByText(/steps/).count(), 1)
    assert.ok(await summary.evaluate(element => {
      const meta = element.previousElementSibling.getBoundingClientRect()
      const summary = element.getBoundingClientRect()
      return summary.left >= meta.right && Math.abs(summary.right - element.parentElement.getBoundingClientRect().right) < 1
    }))
    await timeline.getByRole('button', { name: 'write', exact: true }).click()
    await page.getByRole('complementary', { name: 'Step details' }).getByRole('heading', { name: 'write' }).waitFor()
    const stepDetails = page.getByRole('complementary', { name: 'Step details' })
    const input = stepDetails.locator('pre[aria-label="Input"]')
    await input.waitFor({ state: 'visible' })
    assert.equal(await input.textContent(), write.input)
    await stepDetails.getByRole('button', { name: 'Copy input' }).click()
    await stepDetails.getByText('Copied', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), write.input)
    assert.equal(await stepDetails.locator('pre[aria-label="Output"]').textContent(), write.output)
    await page.getByRole('button', { name: 'View artifact for write' }).click()
    const artifact = page.getByRole('dialog', { name: 'trace-deliverable.txt' })
    await artifact.getByText(privateText).waitFor()
    await artifact.getByRole('button', { name: 'Close dialog' }).click()
    await page.setViewportSize({ width: 375, height: 720 })
    const detail = page.getByRole('region', { name: 'Run details' })
    await detail.waitFor()
    assert.equal(await traceWidth(), 335)
    assert.equal(await detail.evaluate(element => element.scrollWidth <= element.clientWidth), true)
    assert.equal(await page.getByRole('region', { name: 'Scroll timeline' }).evaluate(element => element.scrollWidth > element.clientWidth), true)
    await page.reload()
    await timeline.getByRole('button', { name: 'write', exact: true }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('trace'), firstId)
    assert.deepEqual(errors, [])
    assert.deepEqual(await getTrace(firstId), history)
    assert.equal((await json(host, '/sessions')).length, 2)

    await page.setViewportSize({ width: 1600, height: 900 })
    const now = 1_800_000_000_000
    const run = { ...history.selected.run, acceptedAt: now, startedAt: now, endedAt: now + 1000, status: 'failed', reason: 'turn-limit' }
    const synthetic = { runs: [run], next: run.id, selected: { run, truncated: true, steps: [
      { id: 'known-model', kind: 'model', name: 'Timed model', provider: 'Provider in details', status: 'succeeded', at: now + 100, durationMs: 200,
        params: '{"thinkingLevel":"high"}', output: 'MODEL_DETAIL_MARKER' },
      { id: 'known-tool', kind: 'tool', name: 'mcp__chrome_devtools__evaluate_script', status: 'succeeded', at: now + 400, durationMs: 100, output: 'LONG_OUTPUT_'.repeat(600) },
      { id: 'known-tool-nested-0', kind: 'tool', name: 'Untimed child', status: 'succeeded', at: now + 450 },
      ...Array.from({ length: 30 }, (_, index) => ({ id: 'context-' + index, kind: 'member', name: 'Member ' + index, status: 'succeeded' })),
      { id: 'known-tool-nested-1', kind: 'tool', name: 'Unplaced child', status: 'succeeded', durationMs: 60 },
    ] } }
    await page.route(`**/api/sessions/${session.id}/trace**`, route => {
      const url = new URL(route.request().url())
      return route.fulfill({ json: url.searchParams.has('before') ? { runs: [] } : synthetic })
    })
    await page.reload()
    const overview = page.getByRole('region', { name: 'Timing overview' })
    await overview.waitFor()
    await page.getByText('Showing the first recorded steps from this run.').waitFor()
    assert.equal(await page.getByText('The run reached its tool round limit.').count(), 0)
    assert.equal(await overview.getByText('Selected turn', { exact: true }).count(), 0)
    const inputMark = overview.getByRole('button', { name: 'Input', exact: true })
    const modelMark = overview.getByRole('button', { name: 'Timed model · 200 ms' })
    const toolMark = overview.getByRole('button', { name: 'mcp__chrome_devtools__evaluate_script · 100 ms' })
    const paint = mark => mark.evaluate(element => ({
      shape: element.dataset.shape, left: element.style.left, width: element.style.width,
      color: getComputedStyle(element).backgroundColor,
    }))
    const [inputPaint, modelPaint, toolPaint] = await Promise.all([inputMark, modelMark, toolMark].map(paint))
    assert.equal(new Set([inputPaint.color, modelPaint.color, toolPaint.color]).size, 3)
    assert.deepEqual([inputPaint.shape, inputPaint.left, inputPaint.width], ['point', '0%', ''])
    assert.deepEqual([modelPaint.shape, modelPaint.left, modelPaint.width], ['bar', '10%', '20%'])
    assert.deepEqual([toolPaint.shape, toolPaint.left, toolPaint.width], ['bar', '40%', '10%'])
    const untimed = await paint(overview.getByRole('button', { name: 'Untimed child · No timing' }))
    assert.deepEqual([untimed.shape, untimed.left, untimed.width], ['hollow', '45%', ''])
    const unplaced = await paint(overview.getByRole('button', { name: 'Unplaced child · No start time' }))
    assert.deepEqual([unplaced.shape, unplaced.left, unplaced.width], ['hollow', '', ''])
    await inputMark.click()
    await timeline.locator('.trace-turn[data-selected="true"]').waitFor()
    await timeline.getByRole('button', { name: 'evaluate_script', exact: true }).click()
    const longOutput = stepDetails.locator('pre[aria-label="Output"]')
    for (const width of [1600, 375]) {
      await page.setViewportSize({ width, height: 900 })
      assert.ok(await longOutput.evaluate(element =>
        element.scrollHeight > element.clientHeight && element.scrollWidth <= element.clientWidth))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    }
    await page.setViewportSize({ width: 1600, height: 900 })
    await modelMark.click()
    const modelStep = timeline.getByRole('button', { name: 'Timed model', exact: true })
    assert.equal(await modelStep.evaluate(element => getComputedStyle(element).fontWeight), '400')
    assert.equal(await timeline.getByText('Provider in details').count(), 0)
    await stepDetails.getByText('Provider in details').waitFor()
    assert.match(await stepDetails.locator('pre[aria-label="Parameters"]').textContent(), /thinkingLevel/)
    await stepDetails.getByText('MODEL_DETAIL_MARKER', { exact: true }).waitFor()
    await toolMark.click()
    const mcpStep = timeline.locator('.trace-step[data-selected="true"]').getByRole('button', { name: 'evaluate_script', exact: true })
    await mcpStep.waitFor()
    assert.equal(await mcpStep.evaluate(element => getComputedStyle(element).fontWeight), '400')
    assert.equal(await mcpStep.getAttribute('title'), 'mcp__chrome_devtools__evaluate_script')
    assert.equal(await mcpStep.locator('span').evaluate(element => getComputedStyle(element).whiteSpace), 'nowrap')
    await page.getByRole('complementary', { name: 'Step details' }).getByRole('heading', { name: 'mcp__chrome_devtools__evaluate_script' }).waitFor()
    assert.equal(await timeline.locator('.trace-step[data-nested="true"]').count(), 2)
    const tableScroll = page.getByRole('region', { name: 'Scroll timeline' })
    const detailTop = await stepDetails.evaluate(element => element.getBoundingClientRect().top)
    const outerScroll = page.locator('.trace-host')
    const outerTop = await outerScroll.evaluate(element => element.scrollTop)
    await tableScroll.hover()
    await page.mouse.wheel(0, 300)
    await page.waitForFunction(() => document.querySelector('.trace-table-scroll').scrollTop > 0)
    assert.equal(await stepDetails.evaluate(element => element.getBoundingClientRect().top), detailTop)
    assert.equal(await outerScroll.evaluate(element => element.scrollTop), outerTop)
    await overview.getByRole('button', { name: 'Unplaced child · No start time' }).click()
    await stepDetails.getByRole('heading', { name: 'Unplaced child' }).waitFor()
    assert.equal(await outerScroll.evaluate(element => element.scrollTop), outerTop)
    assert.equal(await stepDetails.evaluate(element => element.getBoundingClientRect().top), detailTop)
    assert.ok(await tableScroll.evaluate(element => {
      const row = element.querySelector('.trace-step[data-selected="true"]').getBoundingClientRect()
      const bounds = element.getBoundingClientRect()
      return row.bottom <= bounds.bottom && row.top >= bounds.top
    }))
    await page.getByRole('button', { name: 'Older runs' }).click()
    await page.getByRole('combobox', { name: 'Select run' }).getByText('No runs on this page').waitFor({ state: 'attached' })
    await page.getByRole('button', { name: 'Newer runs' }).click()
    await overview.waitFor()
  } finally { await browser?.close(); await working.close() }
})

test('Team trace links real handoffs and counts child model tokens once', { timeout: 100_000 }, async () => {
  const working = await fixture()
  try {
    const host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const team = await json(host, '/teams', { status: 201, body: {
      name: 'Trace team', mode: 'sequential', leaderProfileId: 'default', workflow: 'Short text collaboration. Do not use tools.',
      members: [
        { profileId: 'default', role: 'Author', artifact: 'Brief', handoff: 'Return only TRACE_HANDOFF_OK.' },
        { profileId: 'default', role: 'Reviewer', artifact: 'Review', handoff: 'Repeat the token from the earlier handoff.' },
      ],
    } })
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, team: team.id } })
    const requestId = randomUUID()
    await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { requestId, text: 'Perform the handoff and quote the token.' } })
    const snapshot = await finished(host, session.id)
    assert.equal(snapshot.failure, undefined)
    assert.equal(snapshot.messages.filter(item => item.kind === 'team-artifact').length, 2)
    const trace = await json(host, `/sessions/${session.id}/trace?run=${requestId}`)
    assert.equal(trace.selected.run.id, requestId)
    assert.equal(trace.selected.run.status, 'succeeded')
    assert.ok(trace.selected.run.startedAt >= trace.selected.run.acceptedAt)
    const handoffs = trace.selected.steps.filter(step => step.kind === 'handoff')
    assert.deepEqual(handoffs.map(step => [step.name, step.upstream]), [['Brief', []], ['Review', ['Brief']]])
    for (const step of handoffs) {
      const artifact = await json(host, `/artifacts/${step.artifactId}`)
      assert.equal(artifact.sessionId, session.id)
      assert.match(artifact.text, /TRACE_HANDOFF_OK/)
    }
    const modelSteps = trace.selected.steps.filter(step => step.kind === 'model')
    assert.equal(modelSteps.length, 3)
    assert.equal(trace.selected.totalTokens, modelSteps.reduce((sum, step) => sum + step.totalTokens, 0))
    assert.ok(modelSteps.some(step => step.output?.includes('TRACE_HANDOFF_OK')))
    assert.ok(handoffs.every(step => step.output === undefined))
    await setTimeout(100)
    assert.deepEqual(await json(host, `/sessions/${session.id}/trace`), trace)
  } finally { await working.close() }
})
