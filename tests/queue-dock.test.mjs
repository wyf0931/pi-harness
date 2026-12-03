import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

test('Chrome manages the Durable inbox and restores queued messages after Host restart', { timeout: 120_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start({ coding: true })
    const [workspace] = (await json(host, '/settings')).workspaces
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    const other = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    const inbox = '/sessions/' + session.id + '/inbox'
    const submit = (text, whenBusy) => json(host, '/sessions/' + session.id + '/messages', {
      status: 202, body: { requestId: randomUUID(), text, whenBusy },
    })
    const gate = 'queue-release'
    const gateCommand = 'for attempt in {1..250}; do if test -f ' + gate + '; then break; fi; sleep 0.2; done; printf TOOL_FINISHED'
    await submit('Call bash exactly once with command: "' + gateCommand + '". Then reply GATE_FINISHED unless newer instructions arrive.')
    await eventUntil(host, session.id, frame => frame.messages.some(message =>
      message.kind === 'tool' && message.name === 'bash' && message.status === 'running'), 'queue gate tool')
    await submit('ORIGINAL_QUEUE_TEXT ' + 'Long queued text '.repeat(90), 'followUp')
    await submit('REMOVE_THIS_TEXT', 'followUp')

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(12_000)
    await page.goto(host.url + '?session=' + session.id)
    const list = page.getByRole('list', { name: 'Queued messages', exact: true })
    const toggle = page.getByText('Queued messages (2)', { exact: true })
    await list.getByText('ORIGINAL_QUEUE_TEXT').waitFor()
    await toggle.click()
    await list.waitFor({ state: 'hidden' })
    await toggle.click()
    const first = list.getByRole('listitem').filter({ hasText: 'ORIGINAL_QUEUE_TEXT' })
    await first.getByText('Follow-up', { exact: true }).waitFor()
    const [initial] = await json(host, inbox)
    assert.deepEqual(await json(host, '/sessions/' + other.id + '/inbox'), [])
    await json(host, '/sessions/' + other.id + '/inbox/' + initial.id, { body: { action: 'remove' }, status: 409 })

    const edit = first.getByRole('button', { name: 'Edit', exact: true })
    const preview = first.locator('.queue-preview')
    assert.ok(await preview.evaluate(element => element.scrollWidth > element.clientWidth &&
      getComputedStyle(element).textOverflow === 'ellipsis' && getComputedStyle(element).whiteSpace === 'nowrap'))
    assert.ok(await page.locator('.queue-dock').evaluate(element =>
      element.getBoundingClientRect().bottom <= document.querySelector('.composer').getBoundingClientRect().top))
    await page.getByRole('textbox', { name: 'Message', exact: true }).hover()
    assert.equal(await edit.evaluate(element => getComputedStyle(element.parentElement).opacity), '0')
    await edit.focus()
    assert.equal(await edit.evaluate(element => getComputedStyle(element.parentElement).opacity), '1')
    await page.getByRole('textbox', { name: 'Message', exact: true }).focus()
    await first.hover()
    assert.equal(await edit.evaluate(element => getComputedStyle(element.parentElement).opacity), '1')
    assert.equal(await first.getByRole('button').last().getAttribute('aria-label'), 'Edit')
    await edit.click()
    const edited = 'Reply exactly EDITED_QUEUE_ACCEPTED without more tools.'
    await list.getByRole('textbox', { name: 'Queued message', exact: true }).fill(edited)
    await list.getByRole('button', { name: 'Save', exact: true }).click()
    await list.getByText(edited, { exact: true }).waitFor()
    await list.getByRole('listitem').filter({ hasText: 'REMOVE_THIS_TEXT' })
      .getByRole('button', { name: 'Remove', exact: true }).click()
    await list.getByText('REMOVE_THIS_TEXT').waitFor({ state: 'detached' })
    assert.equal(await page.getByRole('button', { name: /Queued messages/ }).count(), 0)
    const expected = [{ ...initial, text: edited }]
    assert.deepEqual(await json(host, inbox), expected)

    await host.stop('SIGKILL')
    host = await working.start({ coding: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(host.url + '?session=' + session.id)
    assert.deepEqual(await json(host, inbox), expected)
    await list.getByText(edited, { exact: true }).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    const sent = page.waitForResponse(response => response.url().endsWith(inbox + '/' + initial.id))
    await list.getByRole('button', { name: 'Send now', exact: true }).click()
    assert.equal((await sent).status(), 200)
    await writeFile(join(working.paths[0], gate), '')
    const after = await eventUntil(host, session.id, frame => !frame.busy && frame.queue.length === 0 &&
      frame.messages.some(message => message.kind === 'assistant' && message.text.includes('EDITED_QUEUE_ACCEPTED')))
    assert.equal(after.messages.find(message => message.kind === 'user' && message.text === edited)?.delivery, 'steer')
    assert.ok(!after.messages.some(message => message.text?.startsWith('ORIGINAL_QUEUE_TEXT') || message.text === 'REMOVE_THIS_TEXT'))
    await page.locator('.queue-dock').waitFor({ state: 'detached' })
    await json(host, inbox + '/' + initial.id, { body: { action: 'edit', text: 'Too late' }, status: 409 })
  } finally { await browser?.close(); await working.close() }
})
