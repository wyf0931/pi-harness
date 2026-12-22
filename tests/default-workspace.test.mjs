import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

test('new chats use the persisted default while explicit projects keep their workspace', { timeout: 90_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start({ coding: true })
    const settings = await json(host, '/settings')
    const initial = await json(host, '/workspaces/default')
    assert.equal(initial.id, settings.defaultWorkspace)
    assert.equal(initial.path, await realpath(join(working.data, 'workspaces', 'default')))
    assert.notEqual(initial.path, process.cwd())
    const project = settings.workspaces.find(item => item.label === 'workspace-one')

    async function write(session, path, marker) {
      await json(host, '/sessions/' + session.id + '/messages', {
        body: { requestId: randomUUID(), text: 'Call write with relative path result.txt and exact content ' + marker + '. Then reply DONE.' },
        status: 202,
      })
      const result = await eventUntil(host, session.id, frame => !frame.busy && (
        frame.failure || frame.messages.some(message => message.kind === 'assistant')))
      assert.equal(result.failure, undefined)
      assert.equal((await readFile(join(path, 'result.txt'), 'utf8')).trim(), marker)
    }

    const implicit = await json(host, '/sessions', { body: {}, status: 201 })
    assert.equal(implicit.workspace, initial.id)
    await write(implicit, initial.path, 'DEFAULT_WORKSPACE_MARKER')
    assert.equal(existsSync(join(working.paths[0], 'result.txt')), false)

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage()
    await page.goto(host.url)
    const picker = page.getByRole('combobox', { name: 'Workspace', exact: true })
    assert.equal(await picker.getAttribute('data-value'), initial.id)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'General', exact: true }).click()
    await dialog.getByLabel('Folder path').fill('relative-folder')
    await dialog.getByRole('button', { name: 'Save workspace', exact: true }).click()
    await dialog.getByRole('alert').filter({ hasText: 'Enter an accessible absolute folder path.' }).waitFor()
    const changedPath = join(working.projects, 'output')
    await dialog.getByLabel('Folder path').fill(changedPath)
    await dialog.getByRole('button', { name: 'Save workspace', exact: true }).click()
    await dialog.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    const changed = await json(host, '/workspaces/default')
    assert.ok((await stat(changedPath)).isDirectory())
    await page.waitForFunction(id => document.querySelector('[role="combobox"][aria-label="Workspace"]')?.getAttribute('data-value') === id, changed.id)
    await chooseOption(picker, project.id)
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    assert.equal(await picker.getAttribute('data-value'), changed.id)

    await host.stop()
    host = await working.start({ coding: true })
    assert.deepEqual(await json(host, '/workspaces/default'), changed)
    assert.equal((await json(host, '/sessions')).find(item => item.id === implicit.id).workspace, initial.id)
    const explicit = await json(host, '/sessions', { body: { workspace: project.id }, status: 201 })
    await write(explicit, working.paths[0], 'EXPLICIT_PROJECT_MARKER')
    assert.equal((await json(host, '/sessions', { body: {}, status: 201 })).workspace, changed.id)
  } finally { await browser?.close(); await working.close() }
})
