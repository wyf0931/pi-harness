import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)
const members = [
  { profileId: 'default', role: 'Researcher', artifact: 'Evidence brief', handoff: 'This is a text-only handoff. Use no tools and return exactly TEAM_NOTE_COBALT.' },
  { profileId: 'default', role: 'Reviewer', artifact: 'Review note',
    handoff: 'Use no tools. If you received an upstream handoff, repeat its exact token. Otherwise return exactly NO_UPSTREAM.' },
]

function configureDefault(host) {
  return json(host, '/profiles/default', { body: {
    instructions: 'This is a self-contained text collaboration test. Use no tools. Follow the requested answer format precisely.',
    description: '', inheritSkills: false, inheritMcp: false, skillIds: [], mcpServers: [],
  } })
}

test('Chrome creates a team, and sequential Qwen work delivers a real upstream handoff', { timeout: 140_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    let host = await temporary.start()
    await configureDefault(host)
    const lead = await json(host, '/profiles', { body: {
      name: 'Team coordinator', description: '', instructions: 'Use no tools for the handoff test. Start your final answer with the exact token TEAM_LEADER_READY.',
      skillIds: [], mcpServers: [],
    }, status: 201 })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const wait = { timeout: 65_000 }
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Teams', exact: true }).click()
    const newTeam = page.getByRole('button', { name: 'New team', exact: true })
    assert.equal(await newTeam.textContent(), 'New')
    await newTeam.click()
    const dialog = page.getByRole('dialog', { name: 'New team' })
    await page.setViewportSize({ width: 390, height: 700 })
    const formBounds = await dialog.boundingBox()
    const createBounds = await dialog.getByRole('button', { name: 'Create', exact: true }).boundingBox()
    assert.ok(createBounds.y + createBounds.height <= formBounds.y + formBounds.height)
    assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true)
    await page.setViewportSize({ width: 1280, height: 800 })
    await dialog.getByLabel('Team name').fill('Evidence team')
    await chooseOption(dialog.getByRole('combobox', { name: 'Leader profile' }), lead.name)
    await dialog.getByLabel('Workflow instructions').fill('Collect a compact result and verify the handoff.')
    await dialog.getByRole('button', { name: 'Add member' }).click()
    for (const [i, member] of members.entries()) {
      const node = dialog.getByRole('button', { name: `Edit member ${i + 1}`, exact: true })
      if (await node.getAttribute('aria-expanded') === 'false') await node.click()
      const group = dialog.getByRole('group', { name: `Member ${i + 1}`, exact: true })
      await group.getByLabel('Member name', { exact: true }).fill(member.role)
      await group.getByLabel('Deliverable').fill(member.artifact)
      await group.getByLabel('Handoff instructions').fill(member.handoff)
    }
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await page.getByRole('heading', { name: 'Evidence team', exact: true }).waitFor(wait)
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    const selector = page.getByRole('combobox', { name: 'Agent' })
    await selector.click()
    const listbox = page.getByRole('listbox', { name: 'Agent' })
    const groups = await listbox.locator('h3').evaluateAll(nodes => nodes.map(node => node.textContent?.trim()))
    assert.deepEqual(groups, ['Agents', 'Teams'])
    await listbox.getByRole('option', { name: 'Evidence team', exact: true }).click()
    assert.deepEqual(await json(host, '/sessions'), [])
    await page.getByRole('textbox', { name: 'Message' }).fill('Run the evidence workflow and report the final result.')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.locator('.assistant-message').getByText(/TEAM_LEADER_READY/).waitFor(wait)
    const review = page.locator('.team-artifact').filter({ hasText: 'Review note' })
    await review.locator('summary').click()
    await review.getByText('Handoff from Evidence brief', { exact: true }).waitFor(wait)
    await review.getByText(/TEAM_NOTE_COBALT/).waitFor(wait)
    const sessions = await json(host, '/sessions')
    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].team.name, 'Evidence team')
    await browser.close()
    browser = undefined
    await host.stop()
    host = await temporary.start()
    const restored = await eventUntil(host, sessions[0].id, frame => !frame.busy)
    assert.deepEqual(restored.messages.filter(message => message.kind === 'team-artifact').map(message => message.label),
      ['Evidence brief', 'Review note'])
  } finally { await browser?.close(); await temporary.close() }
})

test('Chrome builds a team in the pipeline and tree layouts', { timeout: 45_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    const lead = await json(host, '/profiles', { status: 201, body: {
      name: 'Coordinator', description: '', instructions: 'Summarize the team deliverables.', skillIds: [], mcpServers: [],
    } })
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Teams', exact: true }).click()
    await page.getByRole('button', { name: 'New team' }).click()
    const dialog = page.getByRole('dialog', { name: 'New team' })
    const mode = dialog.getByLabel('Collaboration mode')
    const leader = dialog.getByRole('combobox', { name: 'Leader profile' })
    const pipeline = dialog.getByRole('region', { name: 'Sequential pipeline' })
    const tree = dialog.getByRole('region', { name: 'Parallel tree' })
    const nodes = dialog.getByRole('button', { name: /^Edit member / })
    const add = dialog.getByRole('button', { name: 'Add member', exact: true })
    const workflow = dialog.getByLabel('Workflow instructions')
    assert.equal((await dialog.boundingBox()).width, 880)
    assert.equal(await pipeline.getByRole('button', { name: /^Edit member / }).count(), 1)
    assert.ok((await workflow.boundingBox()).y < (await pipeline.boundingBox()).y)
    await workflow.fill('Researcher gathers evidence, Editor prepares the brief, and Reviewer checks it.')
    await chooseOption(leader, lead.id)
    await chooseOption(mode, 'parallel')
    assert.equal(await tree.getByRole('button', { name: /^Edit member / }).count(), 2)
    assert.ok((await leader.boundingBox()).y < (await nodes.first().boundingBox()).y)
    assert.equal(await leader.getAttribute('data-value'), lead.id)

    const removeSecond = dialog.getByRole('button', { name: 'Remove member 2' })
    await workflow.hover()
    assert.equal(await removeSecond.evaluate(button => getComputedStyle(button).opacity), '0')
    await nodes.nth(1).hover()
    assert.equal(await removeSecond.evaluate(button => getComputedStyle(button).opacity), '1')
    const secondNode = await nodes.nth(1).boundingBox()
    const removeBounds = await removeSecond.boundingBox()
    assert.ok(removeBounds.x > secondNode.x + secondNode.width / 2)
    assert.ok(removeBounds.y > secondNode.y + secondNode.height / 2)
    await workflow.hover()
    await nodes.nth(1).focus()
    await page.keyboard.press('Tab')
    assert.equal(await removeSecond.evaluate(button => button === document.activeElement && getComputedStyle(button).opacity === '1'), true)

    await add.click()
    await dialog.getByRole('button', { name: 'Remove member 3' }).click()
    await chooseOption(mode, 'sequential')
    const first = await nodes.nth(0).boundingBox()
    const second = await nodes.nth(1).boundingBox()
    assert.equal(first.y, second.y)
    assert.ok(first.x < second.x)

    await dialog.getByLabel('Team name').fill('Visual team')
    const create = dialog.getByRole('button', { name: 'Create', exact: true })
    await create.click()
    await dialog.getByRole('alert').getByText('Enter a name and deliverable for member 1.').waitFor()
    const firstEditor = dialog.getByRole('group', { name: 'Member 1', exact: true })
    const deliverable = await firstEditor.getByLabel('Deliverable').boundingBox()
    const handoff = await firstEditor.getByLabel('Handoff instructions').boundingBox()
    assert.equal(deliverable.x, handoff.x)
    assert.equal(deliverable.width, handoff.width)
    assert.ok(deliverable.y + deliverable.height < handoff.y)
    assert.equal(await firstEditor.getByRole('button', { name: /^Remove member / }).count(), 0)
    async function fillMember(index, value) {
      const node = nodes.nth(index)
      if (await node.getAttribute('aria-expanded') === 'false') await node.click()
      const editor = dialog.getByRole('group', { name: `Member ${index + 1}`, exact: true })
      await chooseOption(editor.getByRole('combobox'), value.profileId)
      await editor.getByLabel('Member name', { exact: true }).fill(value.role)
      await editor.getByLabel('Deliverable').fill(value.artifact)
      await editor.getByLabel('Handoff instructions').fill(value.handoff)
      await editor.getByRole('button', { name: 'Done' }).click()
    }
    await fillMember(0, members[0])
    await fillMember(1, members[1])
    await dialog.getByRole('button', { name: 'Add member after member 1', exact: true }).click()
    const inserted = { profileId: lead.id, role: 'Editor', artifact: 'Edited brief', handoff: 'Preserve the evidence.' }
    await fillMember(1, inserted)
    assert.deepEqual(await nodes.locator('strong').allTextContents(), ['Researcher', 'Editor', 'Reviewer'])
    assert.match(await nodes.nth(1).textContent(), /Coordinator.*Edited brief.*Preserve the evidence/)

    await chooseOption(mode, 'parallel')
    await page.setViewportSize({ width: 320, height: 700 })
    assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true)
    assert.equal(await tree.evaluate(element => element.scrollWidth > element.clientWidth), true)
    await add.click()
    assert.equal(await nodes.count(), 4)
    assert.equal(await add.count(), 1)
    for (let i = 4; i < 8; i++) await add.click()
    assert.equal(await nodes.count(), 8)
    assert.equal(await add.count(), 0)
    for (let i = 8; i > 3; i--) await dialog.getByRole('button', { name: `Remove member ${i}` }).click()
    await chooseOption(mode, 'sequential')
    await create.click()
    await page.getByRole('heading', { name: 'Visual team' }).waitFor()
    const [team] = await json(host, '/teams')
    assert.equal(team.mode, 'sequential')
    assert.equal(team.leaderProfileId, lead.id)
    assert.equal(team.workflow, 'Researcher gathers evidence, Editor prepares the brief, and Reviewer checks it.')
    assert.deepEqual(team.members, [members[0], inserted, members[1]])

    await page.getByRole('button', { name: 'New team' }).click()
    await chooseOption(mode, 'parallel')
    await nodes.nth(1).click()
    await dialog.getByRole('button', { name: 'Remove member 2' }).click()
    await nodes.first().click()
    assert.equal(await dialog.getByRole('button', { name: /^Remove member / }).count(), 0)
    await chooseOption(mode, 'sequential')
    await chooseOption(mode, 'parallel')
    assert.equal(await nodes.count(), 1)
    await dialog.getByLabel('Team name').fill('Parallel visual team')
    await fillMember(0, members[0])
    await create.click()
    await page.getByRole('heading', { name: 'Parallel visual team' }).waitFor()
    const [, parallelTeam] = await json(host, '/teams')
    assert.equal(parallelTeam.mode, 'parallel')
    assert.deepEqual(parallelTeam.members, [members[0]])

    const phone = await browser.newPage({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true })
    await phone.goto(host.url + '/?page=teams')
    await phone.getByRole('button', { name: 'New team' }).tap()
    const mobileDialog = phone.getByRole('dialog', { name: 'New team' })
    await chooseOption(mobileDialog.getByLabel('Collaboration mode'), 'parallel')
    const remove = mobileDialog.getByRole('button', { name: 'Remove member 1', exact: true })
    assert.equal(await remove.evaluate(button => getComputedStyle(button).opacity), '1')
    await remove.tap()
    assert.equal(await mobileDialog.getByRole('button', { name: /^Edit member / }).count(), 1)
  } finally { await browser?.close(); await temporary.close() }
})

test('Parallel members work independently and the leader gets both deliverables', { timeout: 120_000 }, async () => {
  const temporary = await fixture()
  try {
    let host = await temporary.start()
    await configureDefault(host)
    const { workspaces } = await json(host, '/settings')
    const lead = await json(host, '/profiles', { status: 201, body: {
      name: 'Parallel coordinator', description: '', instructions: 'Use only the supplied deliverables. Use no tools. Answer in one short sentence.',
      skillIds: [], mcpServers: [],
    } })
    const team = await json(host, '/teams', { body: {
      name: 'Independent team', workflow: '', mode: 'parallel', leaderProfileId: lead.id, members,
    }, status: 201 })
    const session = await json(host, '/sessions', { body: { workspace: workspaces[0].id, team: team.id }, status: 201 })
    const body = { text: 'Run the team and summarize both member outputs.', requestId: randomUUID() }
    await json(host, `/sessions/${session.id}/messages`, { body, status: 202 })
    await json(host, `/sessions/${session.id}/messages`, { body, status: 202 })
    await eventUntil(host, session.id, frame => frame.busy, 'team run started')
    await host.stop('SIGKILL')
    host = await temporary.start()
    const finished = await eventUntil(host, session.id, frame =>
      !frame.busy && (frame.failure || frame.messages.some(message => message.kind === 'assistant')))
    assert.equal(finished.failure, undefined, JSON.stringify(finished.messages))
    const artifacts = finished.messages.filter(message => message.kind === 'team-artifact')
    assert.equal(artifacts.length, 2)
    assert.ok(artifacts.every(artifact => artifact.upstream.length === 0))
    assert.match(artifacts.find(message => message.label === 'Evidence brief').text, /TEAM_NOTE_COBALT/)
    assert.match(artifacts.find(message => message.label === 'Review note').text, /NO_UPSTREAM/)
    assert.equal(finished.messages.filter(message => message.kind === 'user').length, 1)
  } finally { await temporary.close() }
})
