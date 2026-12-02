import { strict as assert } from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

test('Skill discovery updates browsing and profile validation, then persists after restart', { timeout: 110_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const extraUserPath = join(temporary.projects, 'user-skills')
    for (const [path, name] of [
      [join(temporary.paths[0], '.agents', 'skills'), 'agents-fixture'],
      [join(temporary.paths[0], 'custom-skills'), 'custom-workspace-fixture'],
      [extraUserPath, 'custom-user-fixture'],
    ]) {
      await mkdir(path, { recursive: true })
      await writeFile(join(path, `${name}.md`), `---\nname: ${name}\ndescription: Discovery policy test\n---\nInstructions.\n`)
    }
    let host = await temporary.start()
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
    await dialog.getByRole('checkbox', { name: 'Include the Pi user skills directory' }).uncheck()
    await dialog.getByLabel('User skill directories').fill(extraUserPath)
    await dialog.getByLabel('Workspace skill directories').fill('.agents/skills\ncustom-skills')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await dialog.getByRole('status').getByText('Skill discovery settings saved.').waitFor()
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    const local = page.getByRole('heading', { name: 'custom-workspace-fixture', exact: true })
    await local.waitFor()
    await page.getByRole('heading', { name: 'custom-user-fixture', exact: true }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'explain-fixture', exact: true }).count(), 0)

    const scopedProfile = { name: 'Discovery test profile', description: '', instructions: 'Use the selected skill.',
      workspace: workspace.id, skillIds: [existing.id], mcpServers: [] }
    await json(host, '/profiles', { body: scopedProfile, status: 400 })
    await browser.close()
    browser = undefined
    await host.stop()
    host = await temporary.start()
    assert.deepEqual(await json(host, '/skills/discovery'), {
      includePiHome: false, userPaths: [extraUserPath], workspacePaths: ['.agents/skills', 'custom-skills'],
    })
    const after = await json(host, route)
    const selected = after.find(item => item.name === 'custom-workspace-fixture')
    assert.ok(selected)
    await json(host, '/profiles', { body: { ...scopedProfile, skillIds: [selected.id] }, status: 201 })
  } finally { await browser?.close(); await temporary.close() }
})
