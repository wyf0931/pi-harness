import { strict as assert } from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { projectEntries } from '../packages/pi-adapter/project.ts'
import { CommandEntry } from '../packages/pi-adapter/runs.ts'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('projectEntries folds prompt and skill slash commands into a single user message', () => {
  const longArgs = '---title: Post---\nParagraph one.\nParagraph two.'
  const normalOrder = projectEntries([
    { id: 1, kind: 'pi.user', model: [{ role: 'user', content: `Expanded template\n\n${longArgs}`, timestamp: 100 }] },
    { id: 2, kind: CommandEntry.kind, data: { name: 'blog', args: longArgs } },
  ])
  assert.equal(normalOrder.length, 1)
  assert.equal(normalOrder[0].kind, 'user')
  assert.equal(normalOrder[0].text, `/blog ${longArgs}`)
  assert.deepEqual(normalOrder[0].command, { name: 'blog', args: longArgs })

  const teamOrder = projectEntries([
    { id: 1, kind: CommandEntry.kind, data: { name: 'blog', args: longArgs } },
    { id: 2, kind: 'pi.user', model: [{ role: 'user', content: `Expanded template\n\n${longArgs}`, timestamp: 100 }] },
  ])
  assert.equal(teamOrder.length, 1)
  assert.equal(teamOrder[0].kind, 'user')
  assert.equal(teamOrder[0].text, `/blog ${longArgs}`)

  const skillOrder = projectEntries([
    { id: 1, kind: 'pi.user', model: [{ role: 'user', content: 'SKILL_BODY\n\nexplain', timestamp: 100 }] },
    { id: 2, kind: CommandEntry.kind, data: { name: 'skill:explain-fixture', args: 'explain' } },
  ])
  assert.equal(skillOrder.length, 1)
  assert.equal(skillOrder[0].kind, 'user')
  assert.equal(skillOrder[0].text, '/skill:explain-fixture explain')

  const plainPath = projectEntries([
    { id: 1, kind: 'pi.user', model: [{ role: 'user', content: '/usr/bin/env node', timestamp: 100 }] },
  ])
  assert.equal(plainPath.length, 1)
  assert.equal(plainPath[0].kind, 'user')
  assert.equal(plainPath[0].text, '/usr/bin/env node')
  assert.equal(plainPath[0].command, undefined)
})

test('Custom prompt slash command renders once in user bubble without duplicate left-side record across restart', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    let host = await temporary.start()
    const [workspace] = (await json(host, '/settings')).workspaces
    await json(host, '/commands/save', { body: {
      workspace: workspace.id,
      command: { name: 'blog', description: 'Draft blog post', argumentHint: 'Article', source: 'prompt',
        body: 'TEMPLATE_PREFIX_DO_NOT_DUPLICATE\n\n{{args}}' },
    } })
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })
    await json(host, '/commands/run', { status: 400, body: {
      name: 'blog', args: '', requestId: randomUUID(), sessionId: session.id,
      files: Array(5).fill({ name: 'note.txt', data: 'aGk=' }),
    } })
    const longArgs = 'Title: Clean Transcript\n\nThis is a long article body that must only appear once in the user bubble.'
    await json(host, '/commands/run', { status: 202, body: {
      name: 'blog', args: longArgs, files: [{ name: 'note.txt', data: 'aGk=' }], requestId: randomUUID(), sessionId: session.id,
    } })

    const snapshot = await eventUntil(host, session.id, frame => frame.messages.some(item => item.kind === 'user'), 'user command recorded')
    assert.equal(snapshot.messages.some(item => item.kind === 'command'), false)
    const userMessage = snapshot.messages.find(item => item.kind === 'user')
    assert.equal(userMessage.text, `/blog ${longArgs}`)
    assert.deepEqual(userMessage.files, ['note.txt'])
    assert.deepEqual(userMessage.command, { name: 'blog', args: longArgs, outcome: 'accepted' })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(5000)
    await page.goto(`${host.url}/?session=${session.id}`)
    const bubble = page.locator('.user-message-row .user-message')
    await bubble.waitFor()
    assert.equal(await page.locator('.slash-record').count(), 0)
    assert.equal(await bubble.locator('.slash-token').textContent(), '/blog')
    assert.match(await bubble.textContent(), /This is a long article body/)
    assert.doesNotMatch(await bubble.textContent(), /TEMPLATE_PREFIX_DO_NOT_DUPLICATE/)

    await host.stop()
    host = await temporary.start()
    await page.goto(`${host.url}/?session=${session.id}`)
    await bubble.waitFor()
    assert.equal(await page.locator('.slash-record').count(), 0)
    assert.equal(await bubble.locator('.slash-token').textContent(), '/blog')
    assert.equal(await bubble.locator('.user-attachments').textContent(), 'note.txt')
    const [file] = await json(host, `/sessions/${session.id}/files`)
    assert.equal(file.group, 'input')
    assert.equal(file.title, 'note.txt')
    assert.equal((await json(host, `/sessions/${session.id}/files/${file.id}`)).text, 'hi')

    const message = page.getByRole('textbox', { name: 'Message', exact: true })
    await page.locator('input[type=file][multiple]').setInputFiles({
      name: 'skill.txt', mimeType: 'text/plain', buffer: Buffer.from('skill context'),
    })
    await message.fill('/skill:explain-fixture explain')
    await message.press('Enter')
    const skill = bubble.filter({ hasText: '/skill:explain-fixture' })
    await skill.locator('.user-attachments').waitFor({ timeout: 10_000 })
    assert.equal(await skill.locator('.user-attachments').textContent(), 'skill.txt')
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
