import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('Teams API supports edit and delete, unlocking referenced profile removal (#180)', async () => {
  const temporary = await fixture()
  try {
    const host = await temporary.start()
    const specialist = await json(host, '/profiles', {
      body: { name: 'Spec Analyst', description: '', instructions: 'Analyze.', skillIds: [], mcpServers: [] },
      status: 201,
    })
    const created = await json(host, '/teams', {
      body: {
        name: 'Audit Squad',
        workflow: 'Step by step',
        mode: 'sequential',
        leaderProfileId: specialist.id,
        members: [{ profileId: specialist.id, role: 'Analyst', artifact: 'Brief', handoff: '' }],
      },
      status: 201,
    })

    // Referenced profile cannot be removed while team uses it.
    const blocked = await fetch(host.url + `/api/profiles/${specialist.id}/remove`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    })
    assert.equal(blocked.status, 409)

    // Edit team name, mode, and workflow.
    const updated = await json(host, `/teams/${created.id}`, {
      body: {
        name: 'Audit Squad v2',
        workflow: 'Updated workflow',
        mode: 'parallel',
        leaderProfileId: 'default',
        members: [{ profileId: 'default', role: 'Reviewer', artifact: 'Summary', handoff: 'Be concise.' }],
      },
    })
    assert.equal(updated.id, created.id)
    assert.equal(updated.name, 'Audit Squad v2')
    assert.equal(updated.mode, 'parallel')

    // Now that specialist is no longer referenced, remove team and profile cleanly.
    const removed = await json(host, `/teams/${created.id}/remove`, { body: {} })
    assert.equal(removed.removed, true)
    const teamsAfter = await json(host, '/teams')
    assert.equal(teamsAfter.length, 0)

    const profileRemoved = await json(host, `/profiles/${specialist.id}/remove`, { body: {} })
    assert.equal(profileRemoved.removed, true)
  } finally {
    await temporary.close()
  }
})

test('Chrome verifies BYOK guidance, workspace draft preservation (#178), and Team/Agent launch & CRUD (#180)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start({
      env: {
        PI_CODING_AGENT_DIR: temporary.root + '/empty-pi-agent',
        QWEN_TOKEN_PLAN_TEAM_CN_API_KEY: '',
        SENSENOVA_API_KEY: '',
        OPENAI_API_KEY: '',
        ANTHROPIC_API_KEY: '',
      },
    })
    const specialist = await json(host, '/profiles', {
      body: { name: 'RAG Architect', description: 'Designs RAG systems.', instructions: 'Design.', skillIds: [], mcpServers: [] },
      status: 201,
    })
    const team = await json(host, '/teams', {
      body: {
        name: 'Engineering Squad',
        workflow: 'Build MVP.',
        mode: 'sequential',
        leaderProfileId: 'default',
        members: [{ profileId: specialist.id, role: 'Architect', artifact: 'Design doc', handoff: '' }],
      },
      status: 201,
    })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)

    // #178: Unconfigured BYOK shows explicit guidance + Open Models settings CTA.
    const openModels = page.getByRole('button', { name: 'Open Models settings' })
    await openModels.waitFor({ timeout: 10_000 })
    const composer = page.getByRole('textbox', { name: 'Message' })
    assert.match(await composer.getAttribute('placeholder') ?? '', /Configure a model in Settings/i)

    // Clicking CTA opens Settings -> Models directly.
    await openModels.click()
    const settingsDialog = page.getByRole('dialog', { name: 'Settings' })
    await settingsDialog.waitFor({ timeout: 5_000 })
    await settingsDialog.getByRole('heading', { name: 'Models' }).waitFor({ timeout: 5_000 })
    await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()

    // #178: Draft text and selected Agent persist across workspace switch.
    await composer.fill('Keep my draft across workspaces')
    await chooseOption(page.getByRole('combobox', { name: 'Agent' }), specialist.name)
    const wsCombo = page.getByRole('combobox', { name: 'Workspace' })
    await wsCombo.click()
    const wsOptions = page.locator('[role="option"]')
    const wsCount = await wsOptions.count()
    if (wsCount > 1) {
      await wsOptions.nth(0).click()
      assert.equal(await composer.inputValue(), 'Keep my draft across workspaces')
      assert.match(await page.getByRole('combobox', { name: 'Agent' }).textContent() ?? '', /RAG Architect/)
    } else {
      await page.keyboard.press('Escape')
    }

    // #180: Teams page has Start team chat, Edit, and Delete actions.
    await page.getByRole('button', { name: 'Teams', exact: true }).click()
    await page.getByRole('heading', { name: team.name }).waitFor({ timeout: 5_000 })
    await page.getByRole('button', { name: `Start team chat: ${team.name}` }).click()
    await page.getByRole('combobox', { name: 'Agent' }).waitFor({ timeout: 5_000 })
    assert.match(await page.getByRole('combobox', { name: 'Agent' }).textContent() ?? '', /Engineering Squad/)

    // #180: Edit and Delete team from UI.
    await page.getByRole('button', { name: 'Teams', exact: true }).click()
    await page.getByRole('button', { name: `Edit team: ${team.name}` }).click()
    const editDialog = page.getByRole('dialog', { name: 'Edit team' })
    await editDialog.waitFor({ timeout: 5_000 })
    await editDialog.getByLabel('Team name').fill('Engineering Squad Renamed')
    await editDialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('heading', { name: 'Engineering Squad Renamed' }).waitFor({ timeout: 5_000 })

    await page.getByRole('button', { name: 'Delete: Engineering Squad Renamed' }).click()
    const deleteDialog = page.getByRole('dialog', { name: 'Delete team?' })
    await deleteDialog.waitFor({ timeout: 5_000 })
    await deleteDialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByText('Create a team to run profiles together in a chat.').waitFor({ timeout: 5_000 })
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
