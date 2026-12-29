import { strict as assert } from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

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
    const groups = dialog.locator('.skill-directory-group > .control-card')
    assert.equal(await groups.count(), 2)
    const switchPaint = control => control.evaluate(element => {
      const style = getComputedStyle(element)
      return { width: parseFloat(style.width), height: parseFloat(style.height), border: style.borderTopWidth,
        thumb: getComputedStyle(element, '::before').content }
    })
    const on = await switchPaint(piUser)
    const off = await switchPaint(agentsUser)
    for (const paint of [on, off]) {
      assert.ok(paint.width > paint.height && paint.height >= 18)
      assert.equal(paint.border, '1px')
      assert.equal(paint.thumb, '""')
    }
    assert.equal(await dialog.getByText('Advanced', { exact: true }).count(), 0)
    assert.equal(await dialog.getByRole('button', { name: 'Save', exact: true }).count(), 0)
    const setSwitch = async control => {
      const response = page.waitForResponse(result => new URL(result.url()).pathname === '/api/skills/discovery' &&
        result.request().method() === 'POST')
      await control.click()
      assert.equal((await response).status(), 200)
    }
    await setSwitch(piUser)
    await setSwitch(agentsUser)
    await setSwitch(piWorkspace)
    await setSwitch(agentsWorkspace)
    assert.deepEqual(await json(host, '/skills/discovery'), {
      includePiHome: false, userPaths: [agentsUserPath], workspacePaths: [],
    })

    const add = dialog.getByRole('button', { name: 'New skill directory' })
    const newDirectory = page.getByRole('dialog', { name: 'New skill directory' })
    const directoryPath = newDirectory.getByRole('textbox', { name: 'Directory path' })
    await add.click()
    await directoryPath.fill('../escape')
    await newDirectory.getByRole('button', { name: 'Add', exact: true }).click()
    await newDirectory.getByRole('alert').waitFor()
    await directoryPath.fill('custom-skills')
    await newDirectory.getByRole('button', { name: 'Add', exact: true }).click()
    await newDirectory.waitFor({ state: 'hidden' })
    await add.click()
    await chooseOption(newDirectory.getByRole('combobox', { name: 'Scope' }), 'userPaths')
    await directoryPath.fill('~/user-skills')
    await newDirectory.getByRole('button', { name: 'Add', exact: true }).click()
    await newDirectory.waitFor({ state: 'hidden' })
    await setSwitch(agentsWorkspace)
    assert.equal(await agentsWorkspace.isChecked(), true)

    await dialog.getByRole('button', { name: 'Edit custom-skills', exact: true }).click()
    const editDirectory = page.getByRole('dialog', { name: 'Edit skill directory' })
    await editDirectory.getByRole('textbox', { name: 'Directory path' }).fill('renamed-skills')
    await editDirectory.getByRole('button', { name: 'Save', exact: true }).click()
    await editDirectory.waitFor({ state: 'hidden' })
    await setSwitch(dialog.getByRole('button', { name: 'Remove renamed-skills', exact: true }))
    await add.click()
    await directoryPath.fill('custom-skills')
    await newDirectory.getByRole('button', { name: 'Add', exact: true }).click()
    await newDirectory.waitFor({ state: 'hidden' })
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    const local = page.getByRole('heading', { name: 'custom-workspace-fixture', exact: true })
    await local.waitFor()
    await page.getByRole('heading', { name: 'custom-user-fixture', exact: true }).waitFor()
    await page.getByRole('heading', { name: 'agents-user-fixture', exact: true }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'explain-fixture', exact: true }).count(), 0)

    const scopedProfile = { name: 'Discovery test profile', description: '', instructions: 'Use the selected skill.',
      skillIds: [existing.id], mcpServers: [] }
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
    await setSwitch(piUser)
    await setSwitch(piUser)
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

test('Chrome Settings -> Skills displays ? help tooltips for all four default directories', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const home = join(temporary.projects, 'home')
    const host = await temporary.start({ home })
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url + '?page=settings')
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'Skills', exact: true }).click()

    for (const [label, expectedPath] of [
      ['Pi user skills', 'skills'],
      ['Agents user skills', '~/.agents/skills'],
      ['Pi workspace skills', '.pi/skills'],
      ['Agents workspace skills', '.agents/skills'],
    ]) {
      const help = dialog.getByRole('button', { name: `${label} path info`, exact: true })
      const toggle = dialog.getByRole('switch', { name: label, exact: true })
      const labelEl = dialog.locator('label', { hasText: label }).first()
      const [toggleBox, labelBox, helpBox] = await Promise.all([toggle.boundingBox(), labelEl.boundingBox(), help.boundingBox()])
      assert.ok(toggleBox && labelBox && helpBox)
      assert.ok(toggleBox.x < labelBox.x && labelBox.x < helpBox.x, `${label} switch should appear to the left of label and help icon`)
      await help.focus()
      const tip = dialog.getByRole('tooltip')
      await tip.waitFor({ state: 'visible' })
      assert.ok((await tip.textContent())?.includes(expectedPath), `${label} tooltip should mention ${expectedPath}`)
      await page.keyboard.press('Escape')
      await tip.waitFor({ state: 'hidden' })
      await help.hover()
      await tip.waitFor({ state: 'visible' })
      await page.mouse.move(1, 1)
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await dialog.getByRole('button', { name: 'Pi user skills path info', exact: true }).hover()
    await dialog.getByRole('tooltip').waitFor({ state: 'visible' })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
