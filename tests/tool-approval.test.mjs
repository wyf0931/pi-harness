import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import {
  describeToolApproval,
  shouldRequireToolApproval,
} from '../packages/pi-adapter/tool-approval.ts'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function sseReply(response, model, delta, finishReason) {
  const frame = (part, reason) => 'data: ' + JSON.stringify({
    id: 'fixture-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta: part, finish_reason: reason }],
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', ...delta }, null) +
    frame({}, finishReason) +
    'data: [DONE]\n\n',
  )
}

function createApprovalMockProvider() {
  return createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))

    const userIndices = messages.map((m, i) => (m.role === 'user' ? i : -1)).filter(i => i >= 0)
    const lastUserText = String(messages[userIndices.at(-1)]?.content ?? '')
    const turnStart = userIndices.at(-1) ?? 0
    const turnTools = messages.slice(turnStart).filter(m => m.role === 'tool')

    const textOfTool = item => typeof item.content === 'string'
      ? item.content
      : Array.isArray(item.content)
        ? item.content.map(part => part?.text ?? '').join('\n')
        : String(item.content ?? '')

    if (lastUserText.includes('SCENARIO_APPROVE_ONCE')) {
      if (turnTools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_approve_once_1',
            type: 'function',
            function: {
              name: 'bash',
              arguments: JSON.stringify({
                command: 'echo "exec-tick" >> counter.txt && echo "API_KEY=sk-live-secretapproval1234567890"',
              }),
            },
          }],
        }, 'tool_calls')
      }
      return sseReply(response, model, { content: 'Approved command finished.' }, 'stop')
    }

    if (lastUserText.includes('SCENARIO_DENY_WRITE')) {
      if (turnTools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_deny_write_1',
            type: 'function',
            function: {
              name: 'write',
              arguments: JSON.stringify({
                path: 'denied-file.txt',
                content: 'should never be written',
              }),
            },
          }],
        }, 'tool_calls')
      }
      return sseReply(response, model, { content: `Write outcome: ${textOfTool(turnTools[0])}` }, 'stop')
    }

    if (lastUserText.includes('SCENARIO_EXPIRE_WRITE')) {
      if (turnTools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_expire_write_1',
            type: 'function',
            function: {
              name: 'write',
              arguments: JSON.stringify({
                path: 'expired-file.txt',
                content: 'should expire before writing',
              }),
            },
          }],
        }, 'tool_calls')
      }
      return sseReply(response, model, { content: `Expiry outcome: ${textOfTool(turnTools[0])}` }, 'stop')
    }

    if (lastUserText.includes('SCENARIO_RESTART_APPROVE')) {
      if (turnTools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_restart_approve_1',
            type: 'function',
            function: {
              name: 'bash',
              arguments: JSON.stringify({
                command: 'echo "restart-tick" >> restart-counter.txt',
              }),
            },
          }],
        }, 'tool_calls')
      }
      return sseReply(response, model, { content: 'Restarted command completed.' }, 'stop')
    }

    if (lastUserText.includes('SCENARIO_UI_ALLOW')) {
      if (turnTools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_ui_allow_1',
            type: 'function',
            function: {
              name: 'write',
              arguments: JSON.stringify({
                path: 'ui-approved.txt',
                content: 'token=sk-live-uiapprovalsecret9876543210\nok=true\n',
              }),
            },
          }],
        }, 'tool_calls')
      }
      return sseReply(response, model, { content: 'UI write succeeded.' }, 'stop')
    }

    if (lastUserText.includes('SCENARIO_UI_DENY')) {
      if (turnTools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_ui_deny_1',
            type: 'function',
            function: {
              name: 'write',
              arguments: JSON.stringify({
                path: 'ui-denied.txt',
                content: 'must not exist',
              }),
            },
          }],
        }, 'tool_calls')
      }
      return sseReply(response, model, { content: 'UI write was denied.' }, 'stop')
    }

    return sseReply(response, model, { content: 'Fallback reply.' }, 'stop')
  })
}

async function setupMockProvider(host, port) {
  const catalog = await json(host, '/models/custom-provider', {
    body: {
      name: 'Approval fixture',
      api: 'openai-completions',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    },
  })
  const provider = catalog.providers.find(item => item.name === 'Approval fixture').id
  const model = { provider, modelId: 'fixture' }
  await json(host, '/models/default', { body: model })
  return model
}

async function setApprovalMode(host, toolApprovalMode) {
  const settings = await json(host, '/settings')
  return json(host, '/settings/guardrail-policy', {
    body: {
      ...settings.guardrailPolicy,
      toolApprovalMode,
    },
  })
}

test('shouldRequireToolApproval and describeToolApproval enforce policy modes and redact secrets', () => {
  const ws = '/tmp/example-workspace'
  // Mode: off
  assert.equal(shouldRequireToolApproval('off', 'bash', { command: 'rm -rf build' }, ws), false)
  assert.equal(shouldRequireToolApproval('off', 'write', { path: 'a.txt' }, ws), false)

  // Mode: destructive
  assert.equal(shouldRequireToolApproval('destructive', 'bash', { command: 'echo hello' }, ws), false)
  assert.equal(shouldRequireToolApproval('destructive', 'bash', { command: 'rm -rf build' }, ws), true)
  assert.equal(shouldRequireToolApproval('destructive', 'bash', { command: 'git push --force origin feat' }, ws), true)
  assert.equal(shouldRequireToolApproval('destructive', 'write', { path: 'inside.txt' }, ws), false)
  assert.equal(shouldRequireToolApproval('destructive', 'write', { path: '../outside.txt' }, ws), true)
  assert.equal(shouldRequireToolApproval('destructive', 'delete_memory', { id: 'm1' }, ws), true)
  assert.equal(shouldRequireToolApproval('destructive', 'read', { path: 'a.txt' }, ws), false)

  // Mode: side-effects
  for (const tool of ['bash', 'write', 'edit', 'codemode', 'delete_memory', 'mcp__github__create_issue']) {
    assert.equal(shouldRequireToolApproval('side-effects', tool, {}, ws), true, tool)
  }
  for (const ro of ['read', 'ls', 'find', 'grep', 'list_skills', 'ask_user']) {
    assert.equal(shouldRequireToolApproval('side-effects', ro, {}, ws), false, ro)
  }

  // Redaction of sensitive parameters & targets
  const desc = describeToolApproval(
    'bash',
    {
      command: 'curl -H "Authorization: Bearer sk-live-supersecretvalue1234567890" https://example.com',
      apiKey: 'secret-token-value',
    },
    'workspace-one',
  )
  assert.equal(desc.action, 'Run command')
  assert.ok(desc.argsPreview.includes('***'))
  assert.ok(!desc.argsPreview.includes('sk-live-supersecretvalue1234567890'))
  assert.ok(!desc.argsPreview.includes('secret-token-value'))
  assert.ok(!desc.target?.includes('sk-live-supersecretvalue1234567890'))
})

test('Tool approval gates approve (at-most-once + concurrent decisions), deny, and Host restart recovery', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const endpoint = createApprovalMockProvider()

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    let host = await working.start()

    const model = await setupMockProvider(host, endpoint.address().port)
    const savedPolicy = await setApprovalMode(host, 'side-effects')
    assert.equal(savedPolicy.toolApprovalMode, 'side-effects')

    const settings = await json(host, '/settings')
    assert.equal(settings.guardrailPolicy.toolApprovalMode, 'side-effects')
    const ws = settings.workspaces.find(item => item.label === 'workspace-one')
    assert.ok(ws)

    // --- 1. Approve once + redacted args + concurrent decision serialization ---
    const chatApprove = await json(host, '/sessions', { status: 201, body: { model, workspace: ws.id } })
    await json(host, `/sessions/${chatApprove.id}/messages`, {
      status: 202,
      body: { text: 'SCENARIO_APPROVE_ONCE', requestId: randomUUID() },
    })
    const pendingSnap = await eventUntil(
      host,
      chatApprove.id,
      frame => Array.isArray(frame.pendingApprovals) && frame.pendingApprovals.length === 1,
      'pending approval for bash command',
    )
    const approval = pendingSnap.pendingApprovals[0]
    assert.equal(approval.toolName, 'bash')
    assert.equal(approval.action, 'Run command')
    assert.equal(approval.workspace, 'workspace-one')
    assert.equal(approval.status, 'pending')
    assert.ok(approval.argsPreview.includes('***'), 'sensitive value must be redacted in argsPreview')
    assert.ok(!approval.argsPreview.includes('sk-live-secretapproval1234567890'))
    assert.ok(!approval.target?.includes('sk-live-secretapproval1234567890'))

    // File must not be written before approval.
    const counterPath = join(working.paths[0], 'counter.txt')
    assert.equal(existsSync(counterPath), false)

    // Desktop activity reflects pending approval.
    const activity = await json(host, '/desktop/activity')
    assert.equal(activity.pendingApprovals, 1)
    assert.ok(activity.items.some(item => item.kind === 'approval' && item.sessionId === chatApprove.id))

    // Concurrent decision attempts: 4 simultaneous approvals -> exactly 1 wins (200), 3 rejected (409).
    const concurrent = await Promise.all([0, 1, 2, 3].map(() =>
      fetch(`${host.url}/api/sessions/${chatApprove.id}/approvals/${encodeURIComponent(approval.approvalId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', connection: 'close' },
        body: JSON.stringify({ action: 'approve' }),
      }).then(async res => ({ status: res.status, body: await res.json() })),
    ))
    const wins = concurrent.filter(item => item.status === 200)
    const conflicts = concurrent.filter(item => item.status === 409)
    assert.equal(wins.length, 1, `expected 1 winning decision, got ${JSON.stringify(concurrent)}`)
    assert.equal(conflicts.length, 3, `expected 3 conflict responses, got ${JSON.stringify(concurrent)}`)
    assert.equal(wins[0].body.status, 'approved')

    const settledApprove = await eventUntil(
      host,
      chatApprove.id,
      frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.text.includes('Approved command finished')),
      'approved run settled',
    )
    const settledCard = settledApprove.messages.find(m => m.kind === 'tool-approval' && m.approvalId === approval.approvalId)
    assert.equal(settledCard?.status, 'approved')
    assert.equal(settledApprove.pendingApprovals, undefined)

    // Verify at-most-once execution: counter.txt has exactly ONE line.
    const lines = (await readFile(counterPath, 'utf8')).trim().split('\n')
    assert.equal(lines.length, 1)
    assert.equal(lines[0], 'exec-tick')

    // Verify trace captures approval lifecycle events.
    const trace = await json(host, `/sessions/${chatApprove.id}/trace`)
    const approvalSteps = (trace.selected?.steps ?? []).filter(step => step.ruleId === 'tool-approval')
    assert.ok(approvalSteps.length >= 2, 'expected requested + approved trace steps')

    // --- 2. Deny never executes tool and persists denied status + note ---
    const chatDeny = await json(host, '/sessions', { status: 201, body: { model, workspace: ws.id } })
    await json(host, `/sessions/${chatDeny.id}/messages`, {
      status: 202,
      body: { text: 'SCENARIO_DENY_WRITE', requestId: randomUUID() },
    })
    const pendingDenySnap = await eventUntil(
      host,
      chatDeny.id,
      frame => Array.isArray(frame.pendingApprovals) && frame.pendingApprovals.length === 1,
      'pending approval for write',
    )
    const denyApproval = pendingDenySnap.pendingApprovals[0]
    assert.equal(denyApproval.toolName, 'write')
    assert.equal(denyApproval.target, 'denied-file.txt')

    const denyResult = await json(host, `/sessions/${chatDeny.id}/approvals/${encodeURIComponent(denyApproval.approvalId)}`, {
      body: { action: 'deny', note: 'Write blocked by operator' },
    })
    assert.equal(denyResult.status, 'denied')

    const settledDeny = await eventUntil(
      host,
      chatDeny.id,
      frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.text.includes('Write outcome:')),
      'denied run settled',
    )
    assert.equal(existsSync(join(working.paths[0], 'denied-file.txt')), false)
    const deniedCard = settledDeny.messages.find(m => m.kind === 'tool-approval' && m.approvalId === denyApproval.approvalId)
    assert.equal(deniedCard?.status, 'denied')
    assert.equal(deniedCard?.decisionNote, 'Write blocked by operator')

    // --- 3. Host restart recovery: pause -> stop Host -> restart Host -> still pending -> approve once ---
    const chatRestart = await json(host, '/sessions', { status: 201, body: { model, workspace: ws.id } })
    await json(host, `/sessions/${chatRestart.id}/messages`, {
      status: 202,
      body: { text: 'SCENARIO_RESTART_APPROVE', requestId: randomUUID() },
    })
    const preRestartSnap = await eventUntil(
      host,
      chatRestart.id,
      frame => Array.isArray(frame.pendingApprovals) && frame.pendingApprovals.length === 1,
      'pending approval before Host restart',
    )
    const restartApprovalId = preRestartSnap.pendingApprovals[0].approvalId
    const restartCounterPath = join(working.paths[0], 'restart-counter.txt')
    assert.equal(existsSync(restartCounterPath), false)

    // Shut down Host completely and reopen on same dataDir.
    await host.stop('SIGTERM')
    host = await working.start()

    // Pending approval is still visible after Host restart with the same approvalId!
    const postRestartSnap = await eventUntil(
      host,
      chatRestart.id,
      frame => Array.isArray(frame.pendingApprovals) && frame.pendingApprovals.some(a => a.approvalId === restartApprovalId),
      'pending approval after Host restart',
    )
    assert.equal(postRestartSnap.pendingApprovals[0].approvalId, restartApprovalId)
    assert.equal(postRestartSnap.pendingApprovals[0].status, 'pending')
    const postRestartActivity = await json(host, '/desktop/activity')
    assert.equal(postRestartActivity.pendingApprovals, 1)

    // Denied card from before restart also persisted cleanly.
    const deniedAfterRestart = await eventUntil(
      host,
      chatDeny.id,
      frame => frame.messages.some(m => m.kind === 'tool-approval' && m.status === 'denied'),
      'persisted denied card after restart',
    )
    assert.equal(
      deniedAfterRestart.messages.find(m => m.kind === 'tool-approval')?.decisionNote,
      'Write blocked by operator',
    )

    // Now approve the restarted pending approval and prove tool executes ONCE.
    const approveAfterRestart = await json(
      host,
      `/sessions/${chatRestart.id}/approvals/${encodeURIComponent(restartApprovalId)}`,
      { body: { action: 'approve' } },
    )
    assert.equal(approveAfterRestart.status, 'approved')

    const settledRestart = await eventUntil(
      host,
      chatRestart.id,
      frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.text.includes('Restarted command completed')),
      'restarted run completed after approval',
    )
    assert.equal(settledRestart.pendingApprovals, undefined)
    const restartLines = (await readFile(restartCounterPath, 'utf8')).trim().split('\n')
    assert.equal(restartLines.length, 1)
    assert.equal(restartLines[0], 'restart-tick')

    // Repeat decision returns 409 and never re-executes.
    await json(host, `/sessions/${chatRestart.id}/approvals/${encodeURIComponent(restartApprovalId)}`, {
      body: { action: 'approve' },
      status: 409,
    })
    const restartLinesAfter = (await readFile(restartCounterPath, 'utf8')).trim().split('\n')
    assert.equal(restartLinesAfter.length, 1)
  } finally {
    endpoint.close()
    await working.close()
  }
})

test('Tool approval expires automatically after TTL without executing tool', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const endpoint = createApprovalMockProvider()

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const host = await working.start({ providerEnv: { PI_TOOL_APPROVAL_TTL_MS: '800' } })

    const model = await setupMockProvider(host, endpoint.address().port)
    await setApprovalMode(host, 'side-effects')
    const ws = (await json(host, '/settings')).workspaces.find(item => item.label === 'workspace-one')

    const chat = await json(host, '/sessions', { status: 201, body: { model, workspace: ws.id } })
    await json(host, `/sessions/${chat.id}/messages`, {
      status: 202,
      body: { text: 'SCENARIO_EXPIRE_WRITE', requestId: randomUUID() },
    })

    const settled = await eventUntil(
      host,
      chat.id,
      frame => !frame.busy && frame.messages.some(m => m.kind === 'tool-approval' && m.status === 'expired'),
      'expired tool approval settled',
    )
    assert.equal(existsSync(join(working.paths[0], 'expired-file.txt')), false)
    const expiredCard = settled.messages.find(m => m.kind === 'tool-approval')
    assert.equal(expiredCard?.status, 'expired')

    // Late decision after expiry returns 409 and never executes.
    await json(host, `/sessions/${chat.id}/approvals/${encodeURIComponent(expiredCard.approvalId)}`, {
      body: { action: 'approve' },
      status: 409,
    })
    assert.equal(existsSync(join(working.paths[0], 'expired-file.txt')), false)
  } finally {
    endpoint.close()
    await working.close()
  }
})

test('Chrome E2E: Settings selector saves, ToolApprovalCard renders cleanly (light/dark/390px) and executes Approve & Deny', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const endpoint = createApprovalMockProvider()
  let browser

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const host = await working.start()
    await setupMockProvider(host, endpoint.address().port)

    browser = await chromium.launch({ executablePath })
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' })
    const page = await context.newPage()
    await page.goto(host.url)

    // 1. Configure Tool approval in Settings -> Conversation -> Guardrails
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settingsDialog = page.getByRole('dialog', { name: 'Settings' })
    await settingsDialog.getByRole('button', { name: 'Conversation', exact: true }).click()

    const approvalSelect = settingsDialog.getByRole('combobox', { name: 'Tool approval', exact: true })
    await approvalSelect.waitFor()
    await chooseOption(approvalSelect, 'side-effects')
    await settingsDialog.getByRole('button', { name: 'Save guardrails', exact: true }).click()
    await settingsDialog.getByText('Saved').waitFor()
    await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()

    // Reload and confirm persistence
    await page.reload()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const reloadedSettings = page.getByRole('dialog', { name: 'Settings' })
    await reloadedSettings.getByRole('button', { name: 'Conversation', exact: true }).click()
    assert.match(
      await reloadedSettings.getByRole('combobox', { name: 'Tool approval', exact: true }).innerText(),
      /All side-effects/,
    )
    await reloadedSettings.getByRole('button', { name: 'Close dialog' }).click()

    // 2. Select workspace-one, trigger write approval in chat, and inspect ToolApprovalCard in light, dark, and 390px
    await chooseOption(page.getByRole('combobox', { name: 'Workspace', exact: true }), 'workspace-one')
    const composer = page.getByRole('textbox', { name: 'Message' })
    await composer.fill('SCENARIO_UI_ALLOW')
    await composer.press('Enter')

    const pendingCard = page.locator('.ta-card[data-status="pending"]').first()
    await pendingCard.waitFor({ timeout: 20_000 })
    const cardText = await pendingCard.innerText()
    assert.match(cardText, /Approval required/)
    assert.match(cardText, /write/)
    assert.match(cardText, /workspace-one/)
    assert.match(cardText, /ui-approved\.txt/)
    assert.match(cardText, /\*\*\*/)
    assert.doesNotMatch(cardText, /sk-live-uiapprovalsecret9876543210/)

    // Waiting banner and sidebar waiting dot visible
    await page.locator('.approval-pending-banner').waitFor()
    await page.locator('.session-item[data-waiting="true"]').waitFor()

    // Check dark mode + 390px narrow viewport layout (no horizontal overflow)
    await page.locator('.sidebar-color-modes button[data-mode="dark"]').click()
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark')
    await page.setViewportSize({ width: 390, height: 844 })
    const narrowCheck = await page.evaluate(() => {
      const card = document.querySelector('.ta-card[data-status="pending"]')
      if (!card) return null
      const rect = card.getBoundingClientRect()
      return {
        pageOverflow: document.documentElement.scrollWidth > 390,
        cardOverflow: card.scrollWidth > card.clientWidth + 1,
        fitsViewport: rect.right <= 391,
      }
    })
    assert.ok(narrowCheck, 'pending approval card missing at 390px')
    assert.equal(narrowCheck.pageOverflow, false, '390px page overflows horizontally with ToolApprovalCard')
    assert.equal(narrowCheck.cardOverflow, false, 'ToolApprovalCard overflows internally at 390px')
    assert.equal(narrowCheck.fitsViewport, true, 'ToolApprovalCard clips right edge at 390px')

    // Restore desktop light mode and approve via button
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.locator('.sidebar-color-modes button[data-mode="light"]').click()
    await pendingCard.getByRole('button', { name: 'Allow once', exact: true }).click()

    await page.locator('.ta-card[data-status="approved"]').first().waitFor({ timeout: 20_000 })
    await page.getByText('UI write succeeded.').waitFor({ timeout: 20_000 })
    const approvedContent = await readFile(join(working.paths[0], 'ui-approved.txt'), 'utf8')
    assert.match(approvedContent, /ok=true/)

    // 3. Trigger second write and Deny with a reason note
    await composer.fill('SCENARIO_UI_DENY')
    await composer.press('Enter')
    const secondCard = page.locator('.ta-card[data-status="pending"]').first()
    await secondCard.waitFor({ timeout: 20_000 })
    await secondCard.locator('.ta-input').fill('Keep workspace clean')
    await secondCard.getByRole('button', { name: 'Deny', exact: true }).click()

    const deniedCard = page.locator('.ta-card[data-status="denied"]').first()
    await deniedCard.waitFor({ timeout: 20_000 })
    assert.match(await deniedCard.innerText(), /Keep workspace clean/)
    await page.getByText('UI write was denied.').waitFor({ timeout: 20_000 })
    assert.equal(existsSync(join(working.paths[0], 'ui-denied.txt')), false)
  } finally {
    await browser?.close()
    endpoint.close()
    await working.close()
  }
})
