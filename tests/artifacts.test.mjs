import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, realpath, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const model = process.env.ARTIFACT_TEST_MODEL ? JSON.parse(process.env.ARTIFACT_TEST_MODEL) : undefined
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
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, profile: profile.id, model } })
    await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { requestId: randomUUID(),
      text: [
        'Call publish_artifact with title Library brief and text LIBRARY_TEXT_MARKER.',
        'Call write once for each exact filename and content listed below. Complete all writes before replying.',
        'library-report.txt: LIBRARY_FILE_MARKER',
        'library-note.md: ## Library heading',
        'library-code.js: const marker = "LIBRARY_CODE_MARKER";',
        'library-data.csv: Name,Value,api_token\n"Blue, green",42,CSV_PRIVATE_MARKER',
        'library-binary.zip: Placeholder bytes for the download test',
      ].join('\n'),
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
    assert.equal(file.workspace, workspace.id)
    assert.equal(file.workspaceLabel, workspace.label)
    assert.ok(file.createdAt > 0)
    assert.equal(file.size, (await readFile(join(temporary.paths[0], file.path))).length)
    assert.equal(text.size, Buffer.byteLength('LIBRARY_TEXT_MARKER'))
    const markdown = items.find(item => item.title === 'library-note.md')
    const code = items.find(item => item.title === 'library-code.js')
    const csv = items.find(item => item.title === 'library-data.csv')
    const binary = items.find(item => item.title === 'library-binary.zip')
    assert.deepEqual([markdown?.kind, code?.kind, csv?.kind, binary?.kind], ['markdown', 'code', 'csv', 'unsupported'])
    const binaryBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 255])
    await writeFile(join(temporary.paths[0], binary.path), binaryBytes)
    assert.equal('text' in file, false)
    await host.stop()
    host = await temporary.start({ coding: true })
    assert.match((await json(host, `/artifacts/${file.id}`)).text, /LIBRARY_FILE_MARKER/)

    assert.equal((await json(host, '/artifacts/' + binary.id)).text, undefined)
    const csvPreview = await json(host, '/artifacts/' + csv.id)
    assert.doesNotMatch(csvPreview.text, /CSV_PRIVATE_MARKER/)
    assert.match(csvPreview.text, /\*\*\*/)
    const binaryResponse = await fetch(host.url + '/api/artifacts/' + binary.id + '/download')
    assert.equal(binaryResponse.status, 200)
    assert.deepEqual(Buffer.from(await binaryResponse.arrayBuffer()), binaryBytes)

    const report = join(temporary.paths[0], file.path)
    const outside = join(temporary.paths[1], 'outside.txt')
    await writeFile(outside, 'OUTSIDE_WORKSPACE_MARKER')
    await unlink(report)
    await symlink(outside, report)
    assert.equal((await fetch(host.url + '/api/artifacts/' + file.id + '/download')).status, 404)
    await json(host, '/artifacts/' + file.id + '/location', { status: 404 })
    assert.equal((await json(host, '/artifacts')).find(item => item.id === file.id).size, undefined)
    await unlink(report)
    await writeFile(report, 'CURRENT_FILE_MARKER')
    const fileResponse = await fetch(host.url + '/api/artifacts/' + file.id + '/download')
    assert.equal(await fileResponse.text(), 'CURRENT_FILE_MARKER')
    assert.match(fileResponse.headers.get('content-disposition'), /^attachment; filename="?library-report\.txt"?$/)
    assert.deepEqual(await json(host, '/artifacts/' + file.id + '/location'),
      { root: await realpath(temporary.paths[0]), path: await realpath(report) })
    await json(host, '/artifacts/' + text.id + '/location', { status: 404 })

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Open navigation' }).click()
    await page.getByRole('button', { name: 'Library', exact: true }).click()
    const table = page.getByRole('table', { name: 'Chat deliverables' })
    await table.waitFor()
    assert.deepEqual(await table.getByRole('columnheader').allTextContents(), ['Name', 'Workspace', 'Created', 'Size', 'Actions'])
    const scroll = page.getByRole('region', { name: 'Scroll chat deliverables' })
    assert.ok(await scroll.evaluate(element => element.scrollWidth > element.clientWidth))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))

    async function previewFile(name) {
      await table.getByRole('button', { name: 'Preview ' + name, exact: true }).click()
      return page.getByRole('dialog', { name })
    }
    const markdownDialog = await previewFile('library-note.md')
    await markdownDialog.getByRole('heading', { name: 'Library heading' }).waitFor()
    await markdownDialog.getByRole('button', { name: 'Close dialog' }).click()
    const codeDialog = await previewFile('library-code.js')
    await codeDialog.locator('.hljs-keyword').filter({ hasText: 'const' }).waitFor()
    await codeDialog.getByRole('button', { name: 'Close dialog' }).click()
    const csvDialog = await previewFile('library-data.csv')
    await csvDialog.getByRole('table', { name: 'CSV preview' }).getByRole('cell', { name: 'Blue, green' }).waitFor()
    await csvDialog.getByRole('button', { name: 'Close dialog' }).click()
    const binaryDialog = await previewFile('library-binary.zip')
    await binaryDialog.getByText(/Preview is unavailable/).waitFor()
    const binaryDownload = page.waitForEvent('download')
    await binaryDialog.getByRole('link', { name: 'Download' }).click()
    const savedBinary = await binaryDownload
    assert.equal(savedBinary.suggestedFilename(), 'library-binary.zip')
    assert.deepEqual(await readFile(await savedBinary.path()), binaryBytes)
    await binaryDialog.getByRole('button', { name: 'Close dialog' }).click()
    await page.getByRole('textbox', { name: 'Search deliverables' }).fill('Library brief')
    await page.getByRole('button', { name: 'Preview Library brief' }).click()
    const preview = page.getByRole('dialog', { name: 'Library brief' })
    await preview.getByText('LIBRARY_TEXT_MARKER', { exact: true }).waitFor()
    await preview.getByRole('button', { name: 'Copy', exact: true }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'LIBRARY_TEXT_MARKER')
    const copied = preview.getByText('Copied', { exact: true })
    await copied.waitFor()
    await copied.waitFor({ state: 'hidden', timeout: 5000 })
    await preview.getByRole('button', { name: 'Copy', exact: true }).click()
    await copied.waitFor()
    const textDownload = page.waitForEvent('download')
    await preview.getByRole('link', { name: 'Download' }).click()
    const savedText = await textDownload
    assert.equal(savedText.suggestedFilename(), 'Library brief.txt')
    assert.equal(await readFile(await savedText.path(), 'utf8'), 'LIBRARY_TEXT_MARKER')
    await preview.getByRole('button', { name: 'Open chat' }).click()
    await page.waitForURL(url => url.searchParams.get('session') === String(session.id))
  } finally { await browser?.close(); await temporary.close() }
})

test('Library keeps the latest canonical file and named text while Trace preserves old writes', { timeout: 120_000 }, async () => {
  const working = await fixture()
  try {
    let host = await working.start({ coding: true })
    const [workspace, otherWorkspace] = (await json(host, '/settings')).workspaces
    const profile = await json(host, '/profiles', { status: 201, body: {
      name: 'Artifact revisions', description: '', instructions: 'Follow the exact tool calls specified. Give a brief reply after completing them.',
      skillIds: [], mcpServers: [],
    } })
    const create = selected => json(host, '/sessions', { status: 201, body: { workspace: selected.id, profile: profile.id, model } })
    const first = await create(workspace)
    const second = await create(workspace)
    const other = await create(otherWorkspace)
    const fileTitle = 'revisions.txt'
    const textTitle = 'Revision brief'

    async function publish(session, path, fileText, text, expectedReplies = 1) {
      const requestId = randomUUID()
      const prompt = ['Call write with path ' + JSON.stringify(path) + ' and content ' + JSON.stringify(fileText) + '.']
      if (text) prompt.push('Call publish_artifact with title ' + JSON.stringify(textTitle) + ' and text ' + JSON.stringify(text) + '.')
      prompt.push('Use no other tools. Then reply DONE.')
      await json(host, '/sessions/' + session.id + '/messages', { status: 202, body: { requestId, text: prompt.join(' ') } })
      const result = await eventUntil(host, session.id, frame => !frame.busy &&
        (frame.failure || frame.messages.filter(message => message.kind === 'assistant').length >= expectedReplies))
      assert.equal(result.failure, undefined)
      const trace = await json(host, '/sessions/' + session.id + '/trace?run=' + requestId)
      const write = trace.selected.steps.find(step => step.kind === 'tool' && step.name === 'write')
      assert.ok(write?.artifactId)
      return write.artifactId
    }

    const original = await publish(first, fileTitle, 'ORIGINAL_FILE', 'ORIGINAL_TEXT')
    const initial = await json(host, '/artifacts')
    const firstText = initial.find(item => item.title === textTitle)
    const firstFile = initial.find(item => item.id === original)
    assert.ok(firstText && firstFile)
    const alias = join(working.paths[0], 'revision-alias.txt')
    await symlink(fileTitle, alias)
    const revised = 'UPDATED_THROUGH_ALIAS'
    const aliased = await publish(first, alias, revised, 'UPDATED_NAMED_TEXT', 2)
    const afterAlias = await json(host, '/artifacts')
    const sameFile = afterAlias.filter(item => item.source === 'file')
    assert.deepEqual(sameFile.map(item => [item.id, item.title]), [[aliased, fileTitle]])
    assert.ok(sameFile[0].createdAt > firstFile.createdAt)
    assert.equal(sameFile[0].size, Buffer.byteLength(revised))
    const sameText = afterAlias.filter(item => item.source === 'text')
    assert.equal(sameText.length, 1)
    assert.ok(sameText[0].id > firstText.id)
    assert.ok(sameText[0].createdAt > firstText.createdAt)
    assert.equal((await json(host, '/artifacts/' + sameText[0].id)).text, 'UPDATED_NAMED_TEXT')
    assert.equal(await (await fetch(host.url + '/api/artifacts/' + sameText[0].id + '/download')).text(), 'UPDATED_NAMED_TEXT')

    const current = 'LATEST_FILE_FROM_ANOTHER_CHAT'
    const [newest, separate] = await Promise.all([
      publish(second, fileTitle, current),
      publish(other, fileTitle, 'OTHER_WORKSPACE', 'OTHER_CHAT_TEXT'),
    ])
    await host.stop()
    host = await working.start({ coding: true })
    const restored = await json(host, '/artifacts')
    assert.deepEqual(restored.filter(item => item.source === 'file').map(item => item.id).sort((a, b) => a - b),
      [newest, separate].sort((a, b) => a - b))
    const row = restored.find(item => item.id === newest)
    assert.equal(row.sessionId, second.id)
    assert.equal(row.size, Buffer.byteLength(current))
    assert.equal((await json(host, '/artifacts/' + newest)).text, current)
    assert.equal(await (await fetch(host.url + '/api/artifacts/' + newest + '/download')).text(), current)
    assert.equal((await json(host, '/artifacts/' + original)).text, 'ORIGINAL_FILE')
    assert.equal((await json(host, '/artifacts/' + aliased)).text, revised)
    assert.equal(restored.filter(item => item.title === textTitle).length, 2)
  } finally { await working.close() }
})

test('Library -> Chat deliverables paginates at 10 items per page with daisyUI join controls', { timeout: 60_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const [first, second] = (await json(host, '/settings')).workspaces
    const items = Array.from({ length: 25 }, (_, index) => ({
      id: index + 1,
      sessionId: 1,
      sessionTitle: 'Session ' + (index + 1),
      workspace: (index < 13 ? first : second).id,
      workspaceLabel: (index < 13 ? first : second).label,
      source: 'text',
      title: `Deliverable ${String(index + 1).padStart(2, '0')}`,
      kind: 'text',
      size: 128,
      createdAt: 1700000000000 + index * 1000,
    }))
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.route('**/api/artifacts', route => route.fulfill({ json: items }))
    await page.goto(host.url + '?page=library')

    const table = page.getByRole('table', { name: 'Chat deliverables' })
    await table.waitFor()
    assert.equal(await table.locator('tbody tr').count(), 10)
    await table.getByText('Deliverable 01', { exact: true }).waitFor()
    assert.equal(await table.getByText('Deliverable 11', { exact: true }).count(), 0)

    const nav = page.getByRole('navigation', { name: 'Chat deliverables pagination' })
    await nav.getByText('Showing 1–10 of 25', { exact: true }).waitFor()
    const layout = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('.deliverables-pagination .join-item')]
      const rects = buttons.map(el => el.getBoundingClientRect())
      const minGap = Math.min(...rects.slice(1).map((rect, i) => rect.left - rects[i].right))
      const scrollBorder = getComputedStyle(document.querySelector('.collection-table-scroll')).borderTopWidth
      const activeBorder = getComputedStyle(document.querySelector('.deliverables-pagination .btn-active')).borderTopWidth
      return { minGap, scrollBorder, activeBorder }
    })
    assert.ok(layout.minGap >= 3, `expected positive gap between pagination controls, got ${layout.minGap}`)
    assert.equal(layout.scrollBorder, '0px')
    assert.equal(layout.activeBorder, '0px')
    assert.equal(await nav.getByRole('button', { name: 'Previous page' }).isDisabled(), true)
    assert.equal(await nav.getByRole('button', { name: '1', exact: true }).getAttribute('aria-current'), 'page')

    await nav.getByRole('button', { name: 'Next page' }).click()
    assert.equal(await table.locator('tbody tr').count(), 10)
    await table.getByText('Deliverable 11', { exact: true }).waitFor()
    await nav.getByText('Showing 11–20 of 25', { exact: true }).waitFor()

    await nav.getByRole('button', { name: '3', exact: true }).click()
    assert.equal(await table.locator('tbody tr').count(), 5)
    await table.getByText('Deliverable 25', { exact: true }).waitFor()
    await nav.getByText('Showing 21–25 of 25', { exact: true }).waitFor()
    assert.equal(await nav.getByRole('button', { name: 'Next page' }).isDisabled(), true)

    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)

    await page.getByRole('textbox', { name: 'Search deliverables' }).fill('Deliverable 0')
    assert.equal(await table.locator('tbody tr').count(), 9)
    assert.equal(await nav.count(), 0)

    const workspace = page.getByRole('combobox', { name: 'Workspace', exact: true })
    const search = page.getByRole('textbox', { name: 'Search deliverables' })
    assert.equal(await page.locator('.library-filters').evaluate(filters => {
      const [search, picker] = [...filters.children].map(element => element.getBoundingClientRect())
      return search.right <= picker.left && search.top < picker.bottom && picker.right <= innerWidth
    }), true)
    await search.fill('')
    await nav.getByRole('button', { name: '3', exact: true }).click()
    await workspace.click({ timeout: 5000 })
    await page.getByRole('option', { name: second.label, exact: true }).click()
    await nav.getByText('Showing 1–10 of 12', { exact: true }).waitFor()
    assert.equal(await table.getByText(first.label, { exact: true }).count(), 0)
    await nav.getByRole('button', { name: 'Next page' }).click()
    await page.reload()
    await nav.getByText('Showing 11–12 of 12', { exact: true }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('workspace'), second.id)
    await search.fill('Deliverable 01')
    await page.getByText('No matching deliverables.').waitFor()
    await workspace.click()
    await page.getByRole('option', { name: 'All workspaces', exact: true }).click()
    await table.getByText('Deliverable 01', { exact: true }).waitFor()

    await page.route('**/api/artifacts', route => route.fulfill({ json: items.slice(0, 13) }))
    await page.goto(host.url + '?page=library&workspace=' + encodeURIComponent(second.id))
    await page.getByText('No deliverables in this workspace yet.').waitFor()
    await page.goto(host.url + '?page=library&workspace=removed-workspace')
    await page.getByRole('status').getByText('This workspace is no longer available. Showing all workspaces.').waitFor()
    await table.waitFor()
    assert.equal(new URL(page.url()).searchParams.has('workspace'), false)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)
  } finally {
    await browser?.close()
    await working.close()
  }
})
