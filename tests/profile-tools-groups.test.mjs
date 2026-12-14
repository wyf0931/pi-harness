import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { groupProfileTools, profileToolLabel } from '../apps/web/src/profile-tools.ts'
import { DEFAULT_PROFILE_TOOLS, PROFILE_TOOLS } from '../packages/protocol/index.ts'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('groupProfileTools covers every built-in tool without omissions or duplicates and handles uncategorized tools', () => {
  const groups = groupProfileTools(PROFILE_TOOLS)
  assert.deepEqual(groups.map(group => group.label), ['Read', 'Write', 'Script', 'Discovery', 'Models'])
  assert.deepEqual(groups.map(group => group.tools), [
    ['read', 'grep', 'find', 'ls'],
    ['write', 'edit'],
    ['bash', 'codemode'],
    ['search_tools'],
    ['generate_image', 'classify_text'],
  ])

  const flattened = groups.flatMap(group => group.tools)
  assert.equal(flattened.length, PROFILE_TOOLS.length)
  assert.equal(new Set(flattened).size, PROFILE_TOOLS.length)
  assert.deepEqual([...flattened].sort(), [...PROFILE_TOOLS].sort())

  // Uncategorized tools fall back into a trailing Other group without duplicating known tools.
  const withExtras = groupProfileTools(['read', 'read', 'custom_admin', 'bash', 'custom_admin', 'audit_log'])
  assert.deepEqual(withExtras.map(group => group.label), ['Read', 'Script', 'Other'])
  assert.deepEqual(withExtras.map(group => group.tools), [
    ['read'],
    ['bash'],
    ['custom_admin', 'audit_log'],
  ])

  assert.equal(profileToolLabel('generate_image'), 'Image generation')
  assert.equal(profileToolLabel('classify_text'), 'Decision model')
  assert.equal(profileToolLabel('search_tools'), 'search_tools')
})

test('Chrome New/Edit profile Tools tab groups all tools clearly and persists cross-group selections', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Profiles', exact: true }).click()
    await page.getByRole('button', { name: 'New profile' }).click()

    const dialog = page.getByRole('dialog', { name: 'New profile' })
    await dialog.getByLabel('Name', { exact: true }).fill('Grouped tools check')
    await dialog.getByLabel('Agent instructions').fill('Use only the selected tools.')
    await dialog.getByRole('tab', { name: 'Tools', exact: true }).click()

    const panel = dialog.getByRole('tabpanel', { name: 'Tools' })
    const expectedGroups = [
      { name: 'Read', tools: ['read', 'grep', 'find', 'ls'] },
      { name: 'Write', tools: ['write', 'edit'] },
      { name: 'Script', tools: ['bash', 'codemode'] },
      { name: 'Discovery', tools: ['search_tools'] },
      { name: 'Models', tools: ['generate_image', 'classify_text'] },
    ]

    const renderedGroups = await panel.locator('.profile-tool-group').count()
    assert.equal(renderedGroups, expectedGroups.length)

    const seenValues = []
    for (const expected of expectedGroups) {
      const group = panel.getByRole('group', { name: expected.name, exact: true })
      await group.waitFor()
      const values = await group.locator('input[type="checkbox"][name="tool"]').evaluateAll(
        nodes => nodes.map(node => node.value),
      )
      assert.deepEqual(values, expected.tools)
      seenValues.push(...values)
    }

    assert.equal(seenValues.length, PROFILE_TOOLS.length)
    assert.equal(new Set(seenValues).size, PROFILE_TOOLS.length)

    // Default checked state remains identical to DEFAULT_PROFILE_TOOLS.
    for (const tool of PROFILE_TOOLS) {
      const box = panel.getByRole('checkbox', { name: profileToolLabel(tool), exact: true })
      assert.equal(await box.isChecked(), DEFAULT_PROFILE_TOOLS.includes(tool), `default state for ${tool}`)
    }

    // Check responsive narrow viewport has zero horizontal overflow.
    await page.setViewportSize({ width: 390, height: 700 })
    assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true)
    assert.equal(await panel.evaluate(element => element.scrollWidth <= element.clientWidth), true)
    await page.setViewportSize({ width: 1280, height: 800 })

    // Select and deselect tools across every group.
    await panel.getByRole('checkbox', { name: 'grep', exact: true }).uncheck()
    await panel.getByRole('checkbox', { name: 'write', exact: true }).uncheck()
    await panel.getByRole('checkbox', { name: 'bash', exact: true }).uncheck()
    await panel.getByRole('checkbox', { name: 'codemode', exact: true }).check()
    await panel.getByRole('checkbox', { name: 'search_tools', exact: true }).check()
    await panel.getByRole('checkbox', { name: 'Image generation', exact: true }).check()
    await panel.getByRole('checkbox', { name: 'Decision model', exact: true }).check()

    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })

    const expectedAfterCreate = ['read', 'edit', 'find', 'ls', 'codemode', 'search_tools', 'generate_image', 'classify_text']
    const saved = (await json(host, '/profiles')).find(item => item.name === 'Grouped tools check')
    assert.ok(saved)
    assert.deepEqual(saved.tools, expectedAfterCreate)

    // Reopen the profile and confirm every tool checkbox across all groups matches.
    await page.getByRole('button', { name: 'Edit profile: Grouped tools check' }).click()
    const edit = page.getByRole('dialog', { name: 'Edit profile: Grouped tools check' })
    await edit.getByRole('tab', { name: 'Tools', exact: true }).click()
    const editPanel = edit.getByRole('tabpanel', { name: 'Tools' })
    for (const tool of PROFILE_TOOLS) {
      const box = editPanel.getByRole('checkbox', { name: profileToolLabel(tool), exact: true })
      assert.equal(await box.isChecked(), expectedAfterCreate.includes(tool), `reopened state for ${tool}`)
    }

    // Toggle across groups again, save, reload, and verify persistence.
    await editPanel.getByRole('checkbox', { name: 'write', exact: true }).check()
    await editPanel.getByRole('checkbox', { name: 'Decision model', exact: true }).uncheck()
    await edit.getByRole('button', { name: 'Save', exact: true }).click()
    await edit.waitFor({ state: 'hidden' })

    const expectedAfterEdit = ['read', 'write', 'edit', 'find', 'ls', 'codemode', 'search_tools', 'generate_image']
    await page.reload()
    await page.getByRole('button', { name: 'Profiles', exact: true }).click()
    await page.getByRole('button', { name: 'Edit profile: Grouped tools check' }).click()
    const reopened = page.getByRole('dialog', { name: 'Edit profile: Grouped tools check' })
    await reopened.getByRole('tab', { name: 'Tools', exact: true }).click()
    const reopenedPanel = reopened.getByRole('tabpanel', { name: 'Tools' })
    for (const tool of PROFILE_TOOLS) {
      const box = reopenedPanel.getByRole('checkbox', { name: profileToolLabel(tool), exact: true })
      assert.equal(await box.isChecked(), expectedAfterEdit.includes(tool), `reloaded state for ${tool}`)
    }
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
