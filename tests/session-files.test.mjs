import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { locateArtifactFile } from '../packages/pi-adapter/artifacts.ts'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const textBytes = Buffer.from('# Uploaded brief\n\nOriginal input content.')
const archiveBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0xff])
const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1sAAAAASUVORK5CYII=', 'base64')

test('file location stays inside the canonical workspace and rejects non-files', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pi-location-')))
  const outside = join(tmpdir(), `pi-location-outside-${process.pid}.txt`)
  try {
    await writeFile(join(root, 'report.txt'), 'fixture')
    await writeFile(outside, 'outside')
    await symlink(outside, join(root, 'escape.txt'))
    await symlink('report.txt', join(root, 'alias.txt'))
    assert.deepEqual(await locateArtifactFile(root, 'report.txt'), { root, path: join(root, 'report.txt') })
    assert.deepEqual(await locateArtifactFile(root, 'alias.txt'), { root, path: join(root, 'report.txt') })
    assert.equal(await locateArtifactFile(root, '../' + outside.split('/').pop()), undefined)
    assert.equal(await locateArtifactFile(root, outside), undefined)
    assert.equal(await locateArtifactFile(root, 'escape.txt'), undefined)
    assert.equal(await locateArtifactFile(root, '.'), undefined)
    assert.equal(await locateArtifactFile(join(root, 'missing'), 'report.txt'), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { force: true })
  }
})

test('Chrome chat files follow durable uploads and deliveries across chats and restarts', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const requests = []
  const gate = Promise.withResolvers()
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model, messages } = JSON.parse(Buffer.concat(chunks))
    const user = messages.findLast(message => message.role === 'user')
    requests.push(user.content)
    const prompt = JSON.stringify(user.content)
    if (prompt.includes('Hold for queued file')) await gate.promise
    const writes = prompt.includes('Make files') ? [
      ['write', { path: 'one/report.md', content: '# First snapshot' }],
      ['write', { path: 'two/report.md', content: '# Second snapshot' }],
      ['write', { path: 'data.bin', content: 'Binary format fixture' }],
      ['publish_artifact', { title: 'Delivery note', text: 'First delivery' }],
    ] : prompt.includes('Revise files') ? [
      ['write', { path: 'alias.md', content: '# Latest snapshot' }],
      ['publish_artifact', { title: 'Delivery note', text: 'Latest delivery' }],
    ] : []
    const frame = (delta, finish_reason) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-files', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    if (messages.at(-1).role === 'tool' || !writes.length) {
      response.end(frame({ role: 'assistant', content: 'Files fixture finished.' }, 'stop') + 'data: [DONE]\n\n')
    } else {
      response.end(frame({ role: 'assistant', tool_calls: writes.map(([name, args], index) => ({
        index, id: 'file-' + index, type: 'function', function: { name, arguments: JSON.stringify(args) },
      })) }, 'tool_calls') + 'data: [DONE]\n\n')
    }
  })
  let browser
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    let host = await working.start({ coding: true })
    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Session files fixture', api: 'openai-completions', baseUrl: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    } })
    const provider = catalog.providers.find(item => item.name === 'Session files fixture').id
    const [workspace] = await json(host, '/workspaces')
    const create = () => json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model: { provider, modelId: 'fixture' } } })
    const first = await create()
    const second = await create()
    const firstFiles = `/sessions/${first.id}/files`
    const secondFiles = `/sessions/${second.id}/files`

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } })
    page.setDefaultTimeout(10_000)
    async function assertUserBubbleAligned(text) {
      const bubble = page.locator('.user-message').filter({ hasText: text })
      assert.equal(await bubble.evaluate(element => {
        const bounds = element.getBoundingClientRect()
        const column = element.closest('.transcript').getBoundingClientRect()
        return Math.abs(bounds.right - column.right) < 1 && bounds.left > column.left &&
          element.scrollWidth <= element.clientWidth
      }), true)
    }
    const openChat = id => page.goto(host.url + '?session=' + id)
    await openChat(first.id)
    const toggle = page.getByRole('button', { name: 'Chat files', exact: true })
    const panel = page.getByRole('dialog', { name: 'Chat files' })
    const inputTab = panel.getByRole('tab', { name: /^Input/ })
    const outputTab = panel.getByRole('tab', { name: /^Output/ })
    const input = panel.getByRole('tabpanel', { name: /^Input/ })
    const output = panel.getByRole('tabpanel', { name: /^Output/ })
    await toggle.press('Enter')
    await input.getByText('No uploaded files yet.').waitFor()
    assert.equal(await inputTab.getAttribute('aria-selected'), 'true')
    await inputTab.press('ArrowRight')
    await output.getByText('No deliverables yet.').waitFor()
    assert.equal(await outputTab.getAttribute('aria-selected'), 'true')
    assert.equal(await outputTab.evaluate(element => element === document.activeElement), true)
    await outputTab.press('Tab')
    assert.equal(await output.evaluate(element => element === document.activeElement), true)
    await outputTab.press('Home')
    await input.getByText('No uploaded files yet.').waitFor()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    assert.equal(await panel.evaluate(element => element.matches(':modal')), false)
    assert.equal(await page.evaluate(() => {
      const panelEl = document.querySelector('.chat-files')
      const sidebarEl = document.querySelector('.sidebar')
      const panel = panelEl.getBoundingClientRect()
      const detail = document.querySelector('.chat-detail').getBoundingClientRect()
      const panelStyle = getComputedStyle(panelEl)
      const sidebarStyle = getComputedStyle(sidebarEl)
      return document.querySelector('.composer').getBoundingClientRect().right < panel.left &&
        Math.abs(panel.height - detail.height) <= 1 &&
        panelStyle.borderLeftWidth === sidebarStyle.borderRightWidth &&
        panelStyle.borderLeftColor === sidebarStyle.borderRightColor
    }), true)
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Make files')
    const picker = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Attach files' }).click()
    await (await picker).setFiles([
      { name: 'brief.md', mimeType: 'text/markdown', buffer: textBytes },
      { name: 'archive.zip', mimeType: 'application/zip', buffer: archiveBytes },
    ])
    await page.getByRole('button', { name: 'Remove attachment brief.md' }).waitFor()
    await page.getByRole('button', { name: 'Send message' }).click()
    await input.getByText('brief.md', { exact: true }).waitFor()
    await inputTab.getByText('2', { exact: true }).waitFor()
    await outputTab.click()
    const reportRows = output.getByRole('listitem').filter({ hasText: 'report.md' })
    await reportRows.first().waitFor()
    assert.equal(await output.getByText('one/report.md', { exact: true }).isVisible(), false)
    await reportRows.filter({ hasText: 'one/report.md' }).hover()
    await output.getByText('one/report.md', { exact: true }).waitFor({ state: 'visible' })
    await reportRows.filter({ hasText: 'two/report.md' }).hover()
    await output.getByText('two/report.md', { exact: true }).waitFor({ state: 'visible' })
    await page.mouse.move(1, 1)
    await outputTab.getByText('4', { exact: true }).waitFor()
    assert.equal(await input.isVisible(), false)
    assert.equal(await output.getByText('example.txt', { exact: true }).count(), 0)
    assert.ok(requests.some(content => JSON.stringify(content).includes('Original input content.')))
    const frame = await eventUntil(host, first.id, snapshot => !snapshot.busy && snapshot.messages.some(message => message.kind === 'assistant'))
    assert.doesNotMatch(JSON.stringify(frame), /Original input content\./)
    await assertUserBubbleAligned('Make files')

    await outputTab.press('ArrowLeft')
    const briefRow = input.getByRole('listitem').filter({ hasText: 'brief.md' })
    await briefRow.getByRole('button', { name: 'Preview brief.md' }).click()
    const preview = page.getByRole('dialog', { name: 'brief.md', exact: true })
    await preview.getByRole('heading', { name: 'Uploaded brief' }).waitFor()
    const downloaded = page.waitForEvent('download')
    await preview.getByRole('link', { name: 'Download' }).click()
    assert.deepEqual(await readFile(await (await downloaded).path()), textBytes)
    await preview.getByRole('button', { name: 'Back to chat files' }).click()
    assert.equal(await briefRow.getByRole('button', { name: 'Preview brief.md' }).evaluate(element => element === document.activeElement), true)
    await input.getByRole('listitem').filter({ hasText: 'archive.zip' }).getByText('Preview unavailable').waitFor()
    await briefRow.getByRole('button', { name: 'Go to source for brief.md' }).click()
    assert.equal(await page.locator('.chat-file-source:focus').innerText(), 'Make files\nbrief.md · archive.zip')
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    await toggle.press('Enter')
    await outputTab.click()
    await output.getByRole('listitem').filter({ hasText: 'one/report.md' }).getByRole('button', { name: 'Go to source for report.md' }).click()
    await page.locator('.chat-file-source:focus').getByText(/Write · one\/report.md/).waitFor()

    await symlink('one/report.md', join(working.paths[0], 'alias.md'))
    const repeat = { name: 'brief.md', data: textBytes.toString('base64') }
    const revised = { name: 'brief.md', data: Buffer.from('Same name, different bytes').toString('base64') }
    const send = (session, text, files, requestId = randomUUID()) =>
      json(host, `/sessions/${session.id}/messages`, { status: 202, body: { text, requestId, files } })
    const requestId = randomUUID()
    const longMessage = 'Revise files\n\n' + 'https://example.test/' + 'long-path-'.repeat(35)
    await send(first, longMessage, [repeat, revised], requestId)
    await send(first, longMessage, [repeat, revised], requestId)
    await eventUntil(host, first.id, snapshot => !snapshot.busy && snapshot.messages.filter(message => message.kind === 'assistant').length === 2)
    await send(second, 'Hold for queued file')
    await eventUntil(host, second.id, snapshot => snapshot.busy)
    await json(host, '/commands/run', { status: 202, body: {
      name: 'skill:explain-fixture', args: 'Second chat', sessionId: second.id, requestId: randomUUID(),
      files: [
        { name: 'second.txt', data: 'b3RoZXI=' },
        { name: 'photo.png', data: imageBytes.toString('base64') },
      ],
    } })
    const [queued] = await json(host, `/sessions/${second.id}/inbox`)
    assert.match(queued.text, /Explain this project concisely/)
    assert.deepEqual(queued.attachments, [{ name: 'second.txt' }, { name: 'photo.png' }])
    await json(host, `/sessions/${second.id}/inbox/${queued.id}`, { body: { action: 'edit', text: 'Edited upload message' } })
    gate.resolve()
    await eventUntil(host, second.id, snapshot => !snapshot.busy && snapshot.messages.filter(message => message.kind === 'assistant').length === 2)
    assert.ok(requests.some(content => JSON.stringify(content).includes('Edited upload message') && JSON.stringify(content).includes('other')))
    const all = await json(host, firstFiles)
    assert.equal(all.filter(file => file.title === 'brief.md').length, 2)
    assert.equal(all.filter(file => file.path === 'one/report.md').length, 1)
    assert.equal(all.filter(file => file.title === 'Delivery note').length, 1)
    const latest = all.find(file => file.path === 'one/report.md')
    const library = await json(host, '/artifacts')
    assert.equal(library.filter(item => item.path === 'one/report.md').length, 1)
    assert.equal('output-' + library.find(item => item.path === 'one/report.md').id, latest.id)
    assert.equal((await json(host, firstFiles + '/' + latest.id)).text, '# Latest snapshot')
    await writeFile(join(working.paths[0], 'one/report.md'), 'Live workspace content')
    const downloadUrl = firstFiles + '/' + latest.id + '/download'
    assert.equal(await (await fetch(host.url + '/api' + downloadUrl)).text(), 'Live workspace content')
    assert.deepEqual(await json(host, firstFiles + '/' + latest.id + '/location'),
      { root: await realpath(working.paths[0]), path: await realpath(join(working.paths[0], 'one/report.md')) })
    await json(host, firstFiles + '/' + all.find(file => file.title === 'brief.md').id + '/location', { status: 404 })
    const secondList = await json(host, secondFiles)
    assert.deepEqual(secondList.map(file => file.title), ['second.txt', 'photo.png'])
    const brief = all.find(file => file.title === 'brief.md')
    for (const file of [brief, latest]) {
      await json(host, secondFiles + '/' + file.id, { status: 404 })
      await json(host, secondFiles + '/' + file.id + '/download', { status: 404 })
    }
    await json(host, `/sessions/${first.id}/messages`, { status: 400, body: {
      text: 'Invalid', requestId: randomUUID(), files: [{ name: '../escape.txt', data: 'YQ==' }],
    } })

    await rename(join(working.paths[0], 'one/report.md'), join(working.paths[0], 'moved.md'))
    await symlink(join(working.paths[1], 'other.txt'), join(working.paths[0], 'one/report.md'))
    await json(host, downloadUrl, { status: 404 })
    await json(host, firstFiles + '/' + latest.id + '/location', { status: 404 })
    const saved = await json(host, firstFiles + '/' + latest.id)
    assert.equal(saved.available, false)
    assert.equal(saved.text, '# Latest snapshot')
    await host.stop()
    host = await working.start({ coding: true })
    await page.setViewportSize({ width: 320, height: 240 })
    await openChat(first.id)
    await toggle.press('Space')
    await inputTab.press('End')
    await output.getByText('Current file unavailable').waitFor()
    assert.equal(await panel.evaluate(element => element.matches(':modal')), true)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
    const scrolled = await output.evaluate(element => {
      element.scrollTop = element.scrollHeight
      return element.scrollTop
    })
    assert.ok(scrolled > 0)
    await inputTab.click()
    await outputTab.click()
    assert.equal(await output.evaluate(element => element.scrollTop), scrolled)
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await page.locator('.chat-files-toggle:focus').waitFor()
    await assertUserBubbleAligned('Revise files')
    const restored = await json(host, firstFiles)
    assert.deepEqual(restored.map(file => file.id), all.map(file => file.id))
    await openChat(second.id)
    await toggle.press('Enter')
    await input.getByText('second.txt', { exact: true }).waitFor()
    await outputTab.click()
    await output.getByText('No deliverables yet.').waitFor()
    await inputTab.click()
    await input.getByRole('button', { name: 'Preview photo.png' }).click()
    const image = page.getByRole('img', { name: 'photo.png' })
    await image.waitFor()
    await page.waitForFunction(() => document.querySelector('.chat-file-preview img').naturalWidth === 1)

    // Use a short live transcript window and keep the Host's real history endpoint.
    const archive = all.find(file => file.title === 'archive.zip')
    await page.addInitScript(({ session, before }) => {
      const EventStream = window.EventSource
      window.EventSource = class extends EventStream {
        set onmessage(listener) {
          super.onmessage = event => {
            if (!this.url.endsWith('/sessions/' + session + '/events')) return listener(event)
            const state = JSON.parse(event.data)
            state.before = before
            state.messages = state.messages.filter(message => Number(message.id.split(':')[0]) > before)
            listener(new MessageEvent('message', { data: JSON.stringify(state) }))
          }
        }
      }
    }, { session: first.id, before: Number(archive.messageId.split(':')[0]) })
    await openChat(first.id)
    await page.getByRole('button', { name: 'Load earlier messages' }).waitFor()
    await toggle.press('Enter')
    await panel.getByRole('button', { name: 'Go to source for archive.zip' }).click()
    await page.locator('.chat-file-source:focus').getByText('brief.md · archive.zip').waitFor()
  } finally {
    gate.resolve()
    await browser?.close()
    await working.close()
    endpoint.closeAllConnections()
    await new Promise(resolve => endpoint.close(resolve))
  }
})
