import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import {
  buildNotificationEvent,
  createNotificationBroker,
  normalizeNotificationSettings,
  sanitizeNotificationText,
} from '../packages/pi-adapter/notifications.ts'
import { DEFAULT_NOTIFICATION_SETTINGS } from '../packages/protocol/index.ts'
import {
  formatNotificationDuration,
  formatNotificationText,
  notificationReasonKey,
  shouldDeliverSystemNotification,
  shouldShowInAppToast,
} from '../apps/web/src/notifications.ts'
import { en as enMessages } from '../apps/web/src/i18n/en.ts'
import { zhCN as zhMessages } from '../apps/web/src/i18n/zh-CN.ts'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function sseReply(response, model, text) {
  const frame = (delta, finishReason) => 'data: ' + JSON.stringify({
    id: 'notif-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', content: text }, null) +
    frame({}, 'stop') +
    'data: [DONE]\n\n',
  )
}

function makeTranslator(dict) {
  return (key, params) => {
    let text = dict[key] ?? key
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v))
      }
    }
    return text
  }
}

test('notification redaction scrubs secrets, query strings, paths, and control chars', () => {
  const cases = [
    ['https://api.example.com/v1/chat?api_key=supersecret123', 'supersecret123'],
    ['token=abc123456', 'abc123456'],
    ['Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abcdef1234567890', 'eyJhbGciOi'],
    ['sk-proj-1234567890abcdefghijklmnop', 'sk-proj-1234567890'],
    ['ghp_1234567890abcdefghijklmnop', 'ghp_1234567890'],
    ['AKIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE'],
  ]
  for (const [sample, forbidden] of cases) {
    const clean = sanitizeNotificationText(sample, 400) ?? ''
    assert.ok(!clean.includes(forbidden), `must redact ${forbidden} from ${sample}, got ${clean}`)
  }

  const pathClean = sanitizeNotificationText('file at /Users/alice/private/.env and C:\\Users\\alice\\secrets.json\n\u0000done', 400) ?? ''
  assert.ok(!pathClean.includes('/Users/alice'), 'must redact macOS absolute path')
  assert.ok(!pathClean.includes('C:\\Users\\alice'), 'must redact Windows absolute path')
  assert.ok(!pathClean.includes('\u0000'), 'must strip control chars')
  assert.ok(pathClean.includes('[path]'))

  const jsonSecret = sanitizeNotificationText('{"apiKey":"top-secret-value","status":"ok"}', 200) ?? ''
  assert.ok(!jsonSecret.includes('top-secret-value'))
  assert.ok(jsonSecret.includes('***'))

  const truncated = sanitizeNotificationText('a'.repeat(100), 20) ?? ''
  assert.equal(truncated.length, 20)
  assert.ok(truncated.endsWith('…'))
})

test('notification broker deduplicates within TTL, enforces capacity, and expires entries', () => {
  let clock = 1_000
  const broker = createNotificationBroker({ ttlMs: 5_000, maxEntries: 2, now: () => clock })
  const received = []
  const unsubscribe = broker.subscribe(event => received.push(event))

  const e1 = buildNotificationEvent({ dedupeKey: 'session:1:run:a', kind: 'chat_succeeded', title: 'Alpha', sessionId: 1 })
  assert.equal(broker.publish(e1), true)
  assert.equal(broker.publish(e1), false, 'duplicate key must be suppressed')
  assert.equal(received.length, 1)

  clock += 1_000
  const e2 = buildNotificationEvent({ dedupeKey: 'session:2:run:b', kind: 'approval_pending', title: 'Beta', sessionId: 2 })
  const e3 = buildNotificationEvent({ dedupeKey: 'session:3:run:c', kind: 'automation_failed', title: 'Gamma', targetPage: 'automations' })
  assert.equal(broker.publish(e2), true)
  assert.equal(broker.publish(e3), true)
  assert.equal(broker.seenCount(), 2, 'broker must evict oldest entries past maxEntries')

  // e1 was evicted, so publishing after eviction delivers again.
  assert.equal(broker.publish(e1), true)

  // Advancing past TTL allows e3 to fire again.
  clock += 6_000
  assert.equal(broker.publish(e3), true)
  assert.equal(received.length, 5)

  unsubscribe()
  assert.equal(broker.subscriberCount(), 0)
  assert.equal(broker.publish(buildNotificationEvent({ dedupeKey: 'after-unsub', kind: 'chat_stopped' })), true)
  assert.equal(received.length, 5)
})

test('notification delivery policy and en/zh-CN formatting prevent duplicate spam', () => {
  const defaults = normalizeNotificationSettings()
  assert.deepEqual(defaults, DEFAULT_NOTIFICATION_SETTINGS)

  const chatDone = buildNotificationEvent({ dedupeKey: 's1', kind: 'chat_succeeded', title: 'Build app', sessionId: 10, durationMs: 65_000 })
  const approval = buildNotificationEvent({ dedupeKey: 'a1', kind: 'approval_pending', title: 'Deploy', summary: 'Run rm -rf build', sessionId: 10 })

  // Desktop background or different session -> OS notification, no duplicate toast.
  assert.equal(shouldDeliverSystemNotification(defaults, chatDone, { appFocused: false, viewingSessionId: 10 }, true), true)
  assert.equal(shouldDeliverSystemNotification(defaults, chatDone, { appFocused: true, viewingSessionId: 99 }, true), true)
  assert.equal(shouldShowInAppToast(defaults, chatDone, { appFocused: false, viewingSessionId: 10 }, true), false)

  // Desktop foreground viewing same session -> suppress OS banner by default, allow override.
  assert.equal(shouldDeliverSystemNotification(defaults, chatDone, { appFocused: true, viewingSessionId: 10 }, true), false)
  assert.equal(shouldShowInAppToast(defaults, chatDone, { appFocused: true, viewingSessionId: 10 }, false), false)
  assert.equal(shouldShowInAppToast(defaults, approval, { appFocused: true, viewingSessionId: 10 }, false), true)
  assert.equal(shouldDeliverSystemNotification({ ...defaults, notifyWhenForeground: true }, chatDone, { appFocused: true, viewingSessionId: 10 }, true), true)

  // Web non-desktop never invokes system notifications.
  assert.equal(shouldDeliverSystemNotification(defaults, chatDone, { appFocused: false, viewingSessionId: null }, false), false)

  // Category and master toggles suppress both system and toast delivery.
  assert.equal(shouldDeliverSystemNotification({ ...defaults, enabled: false }, approval, { appFocused: false, viewingSessionId: null }, true), false)
  assert.equal(shouldShowInAppToast({ ...defaults, enabled: false }, approval, { appFocused: false, viewingSessionId: null }, false), false)
  assert.equal(shouldDeliverSystemNotification({ ...defaults, needsAttention: false }, approval, { appFocused: false, viewingSessionId: null }, true), false)

  assert.equal(formatNotificationDuration(500), '')
  assert.equal(formatNotificationDuration(4_200), '4s')
  assert.equal(formatNotificationDuration(65_000), '1m 5s')
  assert.equal(formatNotificationDuration(3_720_000), '1h 2m')

  const kinds = [
    'chat_succeeded', 'chat_failed', 'chat_stopped', 'chat_interrupted', 'chat_turn_limit',
    'team_succeeded', 'team_failed', 'team_stopped', 'team_interrupted', 'team_turn_limit',
    'approval_pending', 'question_pending',
    'automation_succeeded', 'automation_failed', 'automation_interrupted',
  ]
  const tEn = makeTranslator(enMessages)
  const tZh = makeTranslator(zhMessages)
  for (const kind of kinds) {
    const ev = buildNotificationEvent({ dedupeKey: `k:${kind}`, kind, title: 'Demo task', durationMs: 3_000 })
    const enText = formatNotificationText(ev, tEn)
    const zhText = formatNotificationText(ev, tZh)
    assert.ok(enText.title && !enText.title.startsWith('notification.'), `missing en title for ${kind}`)
    assert.ok(zhText.title && !zhText.title.startsWith('notification.'), `missing zh-CN title for ${kind}`)
    assert.ok(enText.body.includes('Demo task'))
    assert.ok(zhText.body.includes('3s'))
  }

  // Internal failure reason codes must be localized instead of leaking raw kebab-case tokens.
  const failedReasons = [
    'workspace-unavailable', 'profile-unavailable', 'dispatch-failed', 'model-unavailable',
    'model-failed', 'turn-limit', 'context-reset', 'runtime-failed', 'restart', 'no-answer', 'not-admitted',
  ]
  for (const reason of failedReasons) {
    const ev = buildNotificationEvent({ dedupeKey: `r:${reason}`, kind: 'chat_failed', title: 'Task', reason })
    const key = notificationReasonKey(reason)
    assert.ok(key, `missing reason key for "${reason}"`)
    const zhText = formatNotificationText(ev, tZh)
    const enText = formatNotificationText(ev, tEn)
    assert.equal(zhText.body, `Task · ${zhMessages[key]}`)
    assert.equal(enText.body, `Task · ${enMessages[key]}`)
  }
})

test('Host persists notification settings across restart and emits sanitized completion SSE', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model } = JSON.parse(Buffer.concat(chunks))
    return sseReply(response, model, 'Task done cleanly.')
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    let host = await temporary.start()
    const initial = await json(host, '/settings')
    assert.deepEqual(initial.notifications, DEFAULT_NOTIFICATION_SETTINGS)

    const updated = {
      enabled: true,
      taskCompletion: true,
      needsAttention: true,
      automation: false,
      notifyWhenForeground: true,
      sound: false,
    }
    const saved = await json(host, '/settings/notifications', { body: updated })
    assert.deepEqual(saved, updated)

    // Restart Host on the same data directory and confirm persistence.
    await host.stop()
    host = await temporary.start()
    const reloaded = await json(host, '/settings/notifications')
    assert.deepEqual(reloaded, updated)

    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Notif Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-notif', name: 'Mock Notif', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Notif Mock').id
    const model = { provider, modelId: 'mock-notif' }
    const { workspaces } = await json(host, '/settings')

    // Subscribe to notifications SSE before creating/running a chat.
    const abort = new AbortController()
    const streamRes = await fetch(`${host.url}/api/notifications/events`, { signal: abort.signal })
    assert.equal(streamRes.status, 200)
    const reader = streamRes.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const events = []
    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const parts = buffer.split('\n\n')
          buffer = parts.pop() ?? ''
          for (const part of parts) {
            const line = part.split('\n').find(item => item.startsWith('data: '))
            if (!line) continue
            events.push(JSON.parse(line.slice(6)))
          }
        }
      } catch {
        // Expected on abort.
      }
    })()

    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, model },
    })
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Summarize with secret sk-proj-1234567890abcdefghijklmnop', requestId: randomUUID() },
    })
    await eventUntil(host, session.id, snap => snap.messages?.some(msg => msg.kind === 'assistant' && msg.text.includes('Task done cleanly.')))

    const deadline = Date.now() + 8_000
    while (Date.now() < deadline && !events.some(ev => ev.sessionId === session.id && ev.kind === 'chat_succeeded')) {
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    abort.abort()
    await pump

    const match = events.find(ev => ev.sessionId === session.id && ev.kind === 'chat_succeeded')
    assert.ok(match, `expected chat_succeeded notification event, got: ${JSON.stringify(events)}`)
    assert.equal(match.category, 'taskCompletion')
    assert.ok(!JSON.stringify(match).includes('sk-proj-1234567890'), 'notification payload must not leak secret')
  } finally {
    endpoint.closeAllConnections?.()
    endpoint.close()
    await temporary.close()
  }
})

test('Settings → Notifications UI, desktop bridge fallback, click navigation, and 390px layout', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model } = JSON.parse(Buffer.concat(chunks))
    return sseReply(response, model, 'Notification UI test complete.')
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Notif UI Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-ui', name: 'Mock UI', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Notif UI Mock').id
    const { workspaces } = await json(host, '/settings')
    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, model: { provider, modelId: 'mock-ui' } },
    })

    browser = await chromium.launch({ executablePath, headless: true })
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 } })
    const page = await context.newPage()
    const consoleErrors = []
    page.on('pageerror', error => consoleErrors.push(error.message))

    // Simulate macOS Desktop App with denied notification permission initially.
    await page.addInitScript(() => {
      window.__notifCalls = []
      window.__permState = 'denied'
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          window.__notifCalls.push({ cmd, args })
          if (cmd === 'notification_permission_status') return window.__permState
          if (cmd === 'request_notification_permission') {
            window.__permState = 'authorized'
            return 'authorized'
          }
          if (cmd === 'send_desktop_notification') return window.__permState === 'denied' ? 'denied' : 'sent'
          if (cmd === 'open_notification_settings') return null
          return null
        },
      }
      if (document.documentElement) {
        document.documentElement.classList.add('omatelier-desktop')
      } else {
        document.addEventListener('DOMContentLoaded', () => {
          document.documentElement?.classList.add('omatelier-desktop')
        }, { once: true })
      }
    })

    await page.goto(host.url, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.sidebar')

    // Open Settings → Notifications.
    await page.getByRole('button', { name: /Settings|设置/ }).click()
    await page.getByRole('button', { name: /Notifications|通知/ }).click()
    await page.waitForSelector('.notifications-settings')

    // Verify denied status + fallback message + Open System Settings button.
    const openBtn = page.getByRole('button', { name: /Open System Settings|打开系统设置/ })
    await openBtn.waitFor({ state: 'visible' })
    await openBtn.click()
    const openedSettings = await page.evaluate(() =>
      window.__notifCalls.some(call => call.cmd === 'open_notification_settings'),
    )
    assert.equal(openedSettings, true)

    // Verify Send test button appears when authorized/notDetermined, requests permission honestly, and sends.
    await page.evaluate(() => { window.__permState = 'notDetermined' })
    await page.getByRole('button', { name: /Refresh permission status|刷新权限状态/ }).click()
    const testBtn = page.getByRole('button', { name: /Send test|发送测试通知/ })
    await testBtn.waitFor({ state: 'visible' })
    await page.evaluate(() => { window.__permState = 'authorized' })
    await testBtn.click()
    await page.waitForFunction(() => document.querySelector('.notifications-settings')?.textContent?.match(/Test notification sent|测试通知已发送/))
    const testPayload = await page.evaluate(() =>
      window.__notifCalls.find(call => call.cmd === 'send_desktop_notification')?.args?.payload,
    )
    assert.equal(testPayload?.autoRequestPermission, true)

    // Toggle sound off and verify persisted via API.
    const soundSwitch = page.getByRole('switch', { name: /Play notification sound|播放通知提示音/ })
    assert.equal(await soundSwitch.isChecked(), true)
    await soundSwitch.click()
    await page.waitForFunction(() => document.querySelector('.notifications-settings')?.textContent?.match(/Saved|已保存/))
    const persisted = await json(host, '/settings/notifications')
    assert.equal(persisted.sound, false)

    // Verify 390px narrow screen has no horizontal overflow inside Settings → Notifications.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(100)
    const overflow = await page.evaluate(() => {
      const dialog = document.querySelector('.settings-dialog')
      return dialog ? dialog.scrollWidth - dialog.clientWidth : document.documentElement.scrollWidth - document.documentElement.clientWidth
    })
    assert.ok(overflow <= 2, `unexpected horizontal overflow at 390px: ${overflow}px`)

    // Close Settings and test clicking a system notification jumps directly to the target session.
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.keyboard.press('Escape')
    await page.evaluate(targetId => {
      window.dispatchEvent(new CustomEvent('omatelier:notification-click', {
        detail: { id: 'click-test', sessionId: targetId },
      }))
    }, session.id)
    await page.waitForURL(url => url.searchParams.get('session') === String(session.id))
    assert.deepEqual(consoleErrors, [], `unexpected browser errors: ${consoleErrors.join('; ')}`)
  } finally {
    await browser?.close()
    endpoint.closeAllConnections?.()
    endpoint.close()
    await temporary.close()
  }
})
