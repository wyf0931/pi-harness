import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture, json, eventUntil } from './host.mjs'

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
    await dialog.getByRole('combobox', { name: 'Leader profile' }).selectOption({ label: lead.name })
    await dialog.getByLabel('Workflow instructions').fill('Collect a compact result and verify the handoff.')
    await dialog.getByRole('button', { name: 'Add member' }).click()
    for (const [i, member] of members.entries()) {
      const group = dialog.getByRole('group', { name: `Member ${i + 1}`, exact: true })
      await group.getByLabel('Role', { exact: true }).fill(member.role)
      await group.getByLabel('Deliverable').fill(member.artifact)
      await group.getByLabel('Handoff instructions').fill(member.handoff)
    }
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await page.getByRole('heading', { name: 'Evidence team', exact: true }).waitFor(wait)
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    const selector = page.getByRole('combobox', { name: 'Agent profile' })
    const groups = await selector.locator('optgroup').evaluateAll(options => options.map(option => option.label))
    assert.deepEqual(groups, ['Profiles', 'Teams'])
    await selector.selectOption({ label: 'Evidence team' })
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
