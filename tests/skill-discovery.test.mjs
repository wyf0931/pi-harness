import { strict as assert } from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

test('Skill discovery updates browsing and profile validation, then persists after restart', { timeout: 110_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const home = join(temporary.projects, 'home')
    const extraUserPath = join(home, 'user-skills')
    const agentsUserPath = join(home, '.agents', 'skills')
    for (const [path, name] of [
      [join(temporary.paths[0], '.agents', 'skills'), 'agents-fixture'],
      [join(temporary.paths[0], 'custom-skills'), 'custom-workspace-fixture'],
      [extraUserPath, 'custom-user-fixture'],
      [agentsUserPath, 'agents-user-fixture'],
    ]) {
      await mkdir(path, { recursive: true })
      await writeFile(join(path, `${name}.md`), `---\nname: ${name}\ndescription: Discovery policy test\n---\nInstructions.\n`)
    }
    let host = await temporary.start({ home })
    const [workspace] = (await json(host, '/settings')).workspaces
    const route = `/skills?workspace=${workspace.id}`
    const defaults = await json(host, '/skills/discovery')
    assert.deepEqual(defaults.workspacePaths, ['.pi/skills', '.agents/skills'])
    const before = await json(host, route)
    assert.ok(before.some(item => item.name === 'agents-fixture'))
    const existing = before.find(item => item.name === 'explain-fixture')
    assert.ok(existing)
    await json(host, '/skills/discovery', { body: { ...defaults, workspacePaths: ['../escape'] }, status: 400 })
    await json(host, '/skills/discovery', { body: { ...defaults, userPaths: ['relative'] }, status: 400 })

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    await page.getByRole('tab', { name: 'Skills', exact: true }).click()
    await page.getByRole('heading', { name: 'explain-fixture', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'Skills', exact: true }).click()
    const piUser = dialog.getByRole('switch', { name: 'Pi user skills', exact: true })
    const agentsUser = dialog.getByRole('switch', { name: 'Agents user skills', exact: true })
    const piWorkspace = dialog.getByRole('switch', { name: 'Pi workspace skills', exact: true })
    const agentsWorkspace = dialog.getByRole('switch', { name: 'Agents workspace skills', exact: true })
    await piUser.waitFor()
    assert.deepEqual(await Promise.all([piUser, agentsUser, piWorkspace, agentsWorkspace].map(control => control.isChecked())), [true, false, true, true])
    assert.equal(await dialog.getByRole('group', { name: 'User-level' }).getByRole('switch').count(), 2)
    assert.equal(await dialog.getByRole('group', { name: 'Workspace-level' }).getByRole('switch').count(), 2)
    const advanced = dialog.getByText('Advanced', { exact: true })
    const customUser = dialog.getByLabel('Custom user directories')
    const customWorkspace = dialog.getByLabel('Custom workspace directories')
    assert.equal(await customUser.isVisible(), false)
    await piUser.uncheck()
    await agentsUser.check()
    await piWorkspace.uncheck()
    await agentsWorkspace.uncheck()
    assert.deepEqual(await json(host, '/skills/discovery'), defaults)
    await advanced.click()
    await customUser.fill('~/user-skills')
    await customWorkspace.fill('custom-skills')
    const save = dialog.getByRole('button', { name: 'Save', exact: true })
    const saved = dialog.getByRole('status').getByText('Skill discovery settings saved.')
    await save.click()
    await saved.waitFor()
    await agentsWorkspace.check()
    await save.click()
    await saved.waitFor()
    assert.equal(await dialog.getByRole('switch', { name: 'Agents workspace skills' }).isChecked(), true)
    assert.equal(await customWorkspace.isVisible(), false)
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    const local = page.getByRole('heading', { name: 'custom-workspace-fixture', exact: true })
    await local.waitFor()
    await page.getByRole('heading', { name: 'custom-user-fixture', exact: true }).waitFor()
    await page.getByRole('heading', { name: 'agents-user-fixture', exact: true }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'explain-fixture', exact: true }).count(), 0)

    const scopedProfile = { name: 'Discovery test profile', description: '', instructions: 'Use the selected skill.',
      workspace: workspace.id, skillIds: [existing.id], mcpServers: [] }
    await json(host, '/profiles', { body: scopedProfile, status: 400 })
    assert.deepEqual(await json(host, '/skills/discovery'), {
      includePiHome: false, userPaths: [agentsUserPath, extraUserPath], workspacePaths: ['.agents/skills', 'custom-skills'],
    })
    const ordered = await json(host, '/skills/discovery', { body: {
      includePiHome: false, userPaths: [extraUserPath, '~/.agents/skills/'], workspacePaths: ['custom-skills', '.agents/skills/'],
    } })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await dialog.getByRole('button', { name: 'Skills', exact: true }).click()
    await piUser.waitFor()
    assert.deepEqual(await Promise.all([piUser, agentsUser, piWorkspace, agentsWorkspace].map(control => control.isChecked())),
      [false, true, false, true])
    await advanced.click()
    assert.equal(await customUser.inputValue(), extraUserPath)
    assert.equal(await customWorkspace.inputValue(), 'custom-skills')
    await save.click()
    await saved.waitFor()
    assert.deepEqual(await json(host, '/skills/discovery'), ordered)
    await browser.close()
    browser = undefined
    await host.stop()
    host = await temporary.start({ home })
    assert.deepEqual(await json(host, '/skills/discovery'), ordered)
    const after = await json(host, route)
    const selected = after.find(item => item.name === 'custom-workspace-fixture')
    assert.ok(selected)
    const profile = await json(host, '/profiles', { body: { ...scopedProfile, tools: [], skillIds: [selected.id] }, status: 201 })
    const session = await json(host, '/sessions', { body: { workspace: workspace.id, profile: profile.id }, status: 201 })
    await json(host, `/sessions/${session.id}/messages`, {
      body: { text: 'Call load_skill for custom-workspace-fixture. Then reply SKILL_LOADED.', requestId: randomUUID() }, status: 202,
    })
    const result = await eventUntil(host, session.id, frame => !frame.busy &&
      (frame.failure || frame.messages.some(item => item.kind === 'assistant')), 'selected skill loaded')
    assert.equal(result.failure, undefined)
    assert.ok(result.messages.some(item => item.kind === 'tool' && item.name === 'load_skill' &&
      item.status === 'done' && item.text.includes('Instructions.')))
  } finally { await browser?.close(); await temporary.close() }
})
