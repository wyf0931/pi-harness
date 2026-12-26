import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

test('Chrome sends steering during tools and a follow-up after the current run', { timeout: 120_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start({ coding: true })
    const [workspace] = (await json(host, '/settings')).workspaces
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage()
    page.setDefaultTimeout(12_000)
    await page.goto(host.url + '?session=' + session.id)

    async function chooseMode(mode) {
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('dialog', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Conversation', exact: true }).click()
      const saved = page.waitForResponse(response =>
        response.url().endsWith('/api/settings/busy-enter') && response.ok())
      await chooseOption(settings.getByLabel('Enter while Omatelier is running'), mode)
      await saved
      await settings.getByRole('button', { name: 'Close dialog' }).click()
    }
    await chooseMode('steer')
    const gate = 'busy-release'
    const start = 'Call the bash tool first, exactly once, with this command: ' +
      'for attempt in {1..200}; do if test -f ' + gate + '; then break; fi; sleep 0.2; done; printf TOOL_FINISHED. ' +
      'After the tool completes, reply RUN_FINISHED unless a newer instruction arrives.'
    await json(host, '/sessions/' + session.id + '/messages', { status: 202, body: { requestId: randomUUID(), text: start } })
    await eventUntil(host, session.id, frame => frame.messages.some(message =>
      message.kind === 'tool' && message.name === 'bash' && message.status === 'running'), 'running gate tool')

    const composer = page.getByRole('textbox', { name: 'Message' })
    assert.equal(await composer.getAttribute('placeholder'), 'Steer the current run…')
    const steer = 'Reply exactly STEERING_ACCEPTED without more tools.'
    await page.getByRole('button', { name: 'Stop generation' }).waitFor()
    await composer.fill(steer)
    const send = page.getByRole('button', { name: 'Send message', exact: true })
    await send.waitFor()
    assert.equal(await send.textContent(), '')
    assert.equal(await send.getAttribute('title'), 'Steer the current run…')
    // This tab has connected but has yet to receive the running update.
    const stale = await browser.newPage()
    await stale.addInitScript(() => {
      window.EventSource = class {
        constructor() {
          queueMicrotask(() => this.onmessage?.(new MessageEvent('message', {
            data: JSON.stringify({ busy: false, queue: [], messages: [], partial: '' }),
          })))
        }
        close() {}
      }
    })
    await stale.goto(host.url + '?session=' + session.id)
    const staleComposer = stale.getByRole('textbox', { name: 'Message' })
    assert.equal(await staleComposer.getAttribute('placeholder'), 'Message Omatelier…')
    await staleComposer.fill(steer)
    const sentSteer = stale.waitForResponse(response =>
      response.url().endsWith('/messages') && response.request().method() === 'POST')
    await staleComposer.press('Enter')
    const steerResponse = await sentSteer
    assert.equal(steerResponse.status(), 202)
    assert.equal(steerResponse.request().postDataJSON().whenBusy, 'steer')
    const queue = await json(host, '/sessions/' + session.id + '/inbox')
    assert.ok(queue.some(item => item.text === steer && item.mode === 'steer'))
    await stale.close()
    await composer.fill('')

    await chooseMode('followUp')
    assert.equal(await composer.getAttribute('placeholder'), 'Queue a message for the next run…')
    const followUp = 'Reply exactly FOLLOWUP_ACCEPTED without tools.'
    await composer.fill(followUp)
    const sentFollowUp = page.waitForResponse(response =>
      response.url().endsWith('/messages') && response.request().method() === 'POST')
    assert.equal(await send.textContent(), '')
    assert.equal(await send.getAttribute('title'), 'Queue a message for the next run…')
    await send.click()
    assert.equal((await sentFollowUp).status(), 202)

    const before = await eventUntil(host, session.id, frame => frame.busy)
    assert.ok(!before.messages.some(message => message.text === steer || message.text === followUp))
    await writeFile(join(working.paths[0], gate), '')
    const after = await eventUntil(host, session.id, frame => !frame.busy &&
      frame.messages.some(message => message.kind === 'assistant' && message.text.includes('FOLLOWUP_ACCEPTED')))
    const steeredAt = after.messages.findIndex(message => message.kind === 'user' && message.text === steer)
    const followUpAt = after.messages.findIndex(message => message.kind === 'user' && message.text === followUp)
    // Tool cards are updated in place by the projection when their result arrives.
    assert.equal(after.messages.find(message => message.kind === 'tool' && message.name === 'bash').status, 'done')
    assert.equal(after.messages[steeredAt].delivery, 'steer')
    assert.equal(after.messages[followUpAt].delivery, 'followUp')
    assert.ok(after.messages.slice(steeredAt + 1, followUpAt).some(message =>
      message.kind === 'assistant' && message.text.includes('STEERING_ACCEPTED')))
    await page.locator('.user-message').filter({ hasText: steer }).getByText('Steer', { exact: true }).waitFor()
    await page.locator('.user-message').filter({ hasText: followUp }).getByText('Follow-up', { exact: true }).waitFor()

    await host.stop('SIGKILL')
    host = await working.start({ coding: true })
    assert.equal((await json(host, '/settings')).busyEnter, 'followUp')
    const restored = await eventUntil(host, session.id, frame => !frame.busy)
    assert.deepEqual(restored.messages.filter(message => message.delivery).map(message => message.delivery), ['steer', 'followUp'])
  } finally { await browser?.close(); await working.close() }
})
