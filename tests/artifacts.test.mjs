import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
test('Library registers real text deliverables and file snapshots with a source chat', { timeout: 120_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    let host = await temporary.start({ coding: true })
    const [workspace] = (await json(host, '/settings')).workspaces
    const profile = await json(host, '/profiles', { status: 201, body: {
      name: 'Library verification', description: '', instructions: 'Only call tools explicitly requested by the user and then give a short answer.',
      skillIds: [], mcpServers: [],
    } })
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, profile: profile.id } })
    await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { requestId: randomUUID(),
      text: 'Call publish_artifact with title Library brief and text LIBRARY_TEXT_MARKER. Also call write with path library-report.txt and content LIBRARY_FILE_MARKER. Do both before replying.',
    } })
    const result = await eventUntil(host, session.id, frame =>
      !frame.busy && (frame.failure || frame.messages.some(message => message.kind === 'assistant')))
    assert.equal(result.failure, undefined)
    assert.match(await readFile(join(temporary.paths[0], 'library-report.txt'), 'utf8'), /LIBRARY_FILE_MARKER/)
    const items = await json(host, '/artifacts')
    const text = items.find(item => item.title === 'Library brief')
    const file = items.find(item => item.title === 'library-report.txt')
    assert.equal(text?.source, 'text')
    assert.equal(file?.source, 'file')
    assert.equal(file.sessionId, session.id)
    assert.equal('text' in file, false)
    await host.stop()
    host = await temporary.start({ coding: true })
    assert.match((await json(host, `/artifacts/${file.id}`)).text, /LIBRARY_FILE_MARKER/)

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage()
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Library', exact: true }).click()
    await page.getByRole('textbox', { name: 'Search deliverables' }).fill('Library brief')
    await page.getByRole('button', { name: 'Preview Library brief' }).click()
    const preview = page.getByRole('dialog', { name: 'Library brief' })
    await preview.getByText('LIBRARY_TEXT_MARKER', { exact: true }).waitFor()
    await preview.getByRole('button', { name: 'Open chat' }).click()
    await page.waitForURL(url => url.searchParams.get('session') === String(session.id))
  } finally { await browser?.close(); await temporary.close() }
})
