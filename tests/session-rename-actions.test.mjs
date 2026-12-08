import { strict as assert } from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('Session rename API validates input and persists across restarts', async () => {
  const temporary = await fixture()
  try {
    let host = await temporary.start()
    const [workspace] = (await json(host, '/settings')).workspaces
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })

    await json(host, `/sessions/${session.id}/rename`, { status: 400, body: { title: '   ' } })
    await json(host, '/sessions/999999/rename', { status: 404, body: { title: 'Missing' } })

    const renamed = await json(host, `/sessions/${session.id}/rename`, { status: 200, body: { title: 'API renamed chat' } })
    assert.equal(renamed.title, 'API renamed chat')

    await host.stop()
    host = await temporary.start()
    const sessions = await json(host, '/sessions')
    assert.equal(sessions.find(item => item.id === session.id)?.title, 'API renamed chat')
  } finally {
    await temporary.close()
  }
})

test('Chrome topbar title inline edit and sidebar hover-only actions with ... rename/delete menu', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    let host = await temporary.start()
    const [workspace] = (await json(host, '/settings')).workspaces
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id } })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(`${host.url}/?session=${session.id}`)

    // 1. Sidebar active session must NOT show Pin or ... when not hovered
    const sidebarRow = page.locator('.session-record').filter({ has: page.getByRole('button', { name: 'New session', exact: true }) })
    await sidebarRow.getByRole('button', { name: 'New session', exact: true }).click()
    await page.locator('main').hover()
    const pinBtn = sidebarRow.getByRole('button', { name: 'Pin chat: New session' })
    const moreBtn = sidebarRow.getByRole('button', { name: 'Chat actions for New session' })
    assert.equal(await pinBtn.evaluate(el => getComputedStyle(el).opacity), '0')
    assert.equal(await moreBtn.evaluate(el => getComputedStyle(el).opacity), '0')

    await sidebarRow.hover()
    assert.equal(await pinBtn.evaluate(el => getComputedStyle(el).opacity), '1')
    assert.equal(await moreBtn.evaluate(el => getComputedStyle(el).opacity), '1')

    // 2. Topbar inline title edit: hover -> Pencil -> blur cancels -> Check saves
    const titleGroup = page.locator('.topbar-title-group')
    const editBtn = titleGroup.getByRole('button', { name: 'Edit chat title', exact: true })
    await page.locator('.transcript, .composer-area').first().hover()
    assert.equal(await editBtn.evaluate(el => getComputedStyle(el).opacity), '0')
    await titleGroup.hover()
    assert.equal(await editBtn.evaluate(el => getComputedStyle(el).opacity), '1')

    await editBtn.click()
    const titleInput = titleGroup.getByRole('textbox', { name: 'Chat title', exact: true })
    await titleInput.waitFor()
    assert.equal(await titleInput.evaluate(el => el === document.activeElement), true)
    await titleInput.fill('Should discard on blur')
    await page.locator('main').click({ position: { x: 20, y: 200 } })
    await titleInput.waitFor({ state: 'hidden' })
    await titleGroup.getByText('New session', { exact: true }).waitFor()

    await titleGroup.hover()
    await editBtn.click()
    await titleInput.fill('Should discard on escape')
    await titleInput.press('Escape')
    await titleInput.waitFor({ state: 'hidden' })
    await titleGroup.getByText('New session', { exact: true }).waitFor()

    await titleGroup.hover()
    await editBtn.click()
    await titleInput.fill('Topbar renamed chat')
    await titleGroup.getByRole('button', { name: 'Save chat title', exact: true }).click()
    await titleInput.waitFor({ state: 'hidden' })
    await titleGroup.getByText('Topbar renamed chat', { exact: true }).waitFor()
    await page.locator('.session-record').getByRole('button', { name: 'Topbar renamed chat', exact: true }).waitFor()

    // 3. Narrow screen (390px) topbar edit check
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)
    await editBtn.click()
    await titleInput.fill('Narrow renamed chat')
    await titleGroup.getByRole('button', { name: 'Save chat title', exact: true }).click()
    await titleGroup.getByText('Narrow renamed chat', { exact: true }).waitFor()
    await page.setViewportSize({ width: 1280, height: 800 })

    // 4. Sidebar ... dropdown -> Rename and Delete
    const renamedRow = page.locator('.session-record').filter({ has: page.getByRole('button', { name: 'Narrow renamed chat', exact: true }) })
    await renamedRow.hover()
    await renamedRow.getByRole('button', { name: 'Chat actions for Narrow renamed chat' }).click()
    const menu = page.getByRole('list', { name: 'Chat actions for Narrow renamed chat' })
    await menu.waitFor()
    assert.equal(await menu.getByRole('button', { name: 'Delete' }).evaluate(el => el.classList.contains('text-error')), true)
    await menu.getByRole('button', { name: 'Rename' }).click()

    const renameDialog = page.getByRole('dialog', { name: 'Rename chat' })
    await renameDialog.getByLabel('Title').fill('Sidebar renamed chat')
    await renameDialog.getByRole('button', { name: 'Save', exact: true }).click()
    await renameDialog.waitFor({ state: 'hidden' })
    await titleGroup.getByText('Sidebar renamed chat', { exact: true }).waitFor()

    // 5. Persistence across Host restart
    await host.stop()
    host = await temporary.start()
    await page.goto(`${host.url}/?session=${session.id}`)
    await page.locator('.topbar-title').getByText('Sidebar renamed chat', { exact: true }).waitFor()

    const finalRow = page.locator('.session-record').filter({ has: page.getByRole('button', { name: 'Sidebar renamed chat', exact: true }) })
    await finalRow.hover()
    await finalRow.getByRole('button', { name: 'Chat actions for Sidebar renamed chat' }).click()
    await page.getByRole('list', { name: 'Chat actions for Sidebar renamed chat' }).getByRole('button', { name: 'Delete' }).click()
    const deleteDialog = page.getByRole('dialog', { name: 'Delete chat?' })
    await deleteDialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await deleteDialog.waitFor({ state: 'hidden' })
    assert.deepEqual(await json(host, '/sessions'), [])
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
