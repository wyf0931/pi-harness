import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function sseFrame(model, delta, finish_reason = null) {
  return 'data: ' + JSON.stringify({
    id: 'fixture', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n'
}

async function createSampleResources(piAgentDir) {
  const extDir = join(piAgentDir, 'extensions')
  const skillDir = join(piAgentDir, 'skills', 'sample-skill')
  await mkdir(extDir, { recursive: true })
  await mkdir(skillDir, { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: sample-skill\ndescription: A sample skill for visibility testing.\n---\n# Sample skill\n')
  await writeFile(join(extDir, 'sample-ext.ts'), `
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function sampleExt(pi: ExtensionAPI) {
  pi.registerTool({
    name: "ping_ext",
    description: "Simple ping extension tool",
    parameters: Type.Object({ message: Type.String() }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: "PONG:" + (params as { message: string }).message }] };
    },
  });
}
`)
}

test('Hiding skills and extensions filters default catalog APIs, persists across restart, and never disables active profiles', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const isolatedAgentDir = await mkdtemp(join(tmpdir(), 'pi-vis-agent-'))
  await createSampleResources(isolatedAgentDir)

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const userIndex = messages.findLastIndex(message => message.role === 'user')
    const toolResults = messages.slice(userIndex).filter(message => message.role === 'tool')
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    if (toolResults.length === 0) {
      response.end(
        sseFrame(model, { role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + randomUUID(), type: 'function',
          function: { name: 'ping_ext', arguments: JSON.stringify({ message: 'still-works' }) } }] })
        + sseFrame(model, {}, 'tool_calls') + 'data: [DONE]\n\n',
      )
      return
    }
    response.end(sseFrame(model, { role: 'assistant', content: `ECHO:${toolResults.at(-1)?.content}` }) + sseFrame(model, {}, 'stop') + 'data: [DONE]\n\n')
  })

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    let host = await working.start({ providerEnv: { PI_CODING_AGENT_DIR: isolatedAgentDir } })
    const ws1 = (await json(host, '/workspaces'))[0].id

    const skills = await json(host, `/skills?workspace=${ws1}`)
    const skill = skills.find(item => item.name === 'sample-skill')
    assert.ok(skill)

    const extensions = await json(host, `/extensions?workspace=${ws1}`)
    const ext = extensions.find(item => item.name === 'sample-ext')
    assert.ok(ext)

    // Create a profile that explicitly uses sample-ext BEFORE hiding it
    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Visibility fixture', api: 'openai-completions', baseUrl: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    } })
    const provider = catalog.providers.find(item => item.name === 'Visibility fixture').id
    const model = { provider, modelId: 'fixture' }
    const profile = await json(host, '/profiles', { status: 201, body: {
      name: 'Active User', description: 'Uses sample-ext', instructions: 'Use ping_ext.',
      skillIds: [skill.id], extensionIds: [ext.id], mcpServers: [],
    } })

    // Hide both skill and extension
    await json(host, '/skills/visibility', { body: { id: skill.id, hidden: true } })
    await json(host, '/extensions/visibility', { body: { id: ext.id, hidden: true } })

    // Default catalog endpoints omit hidden items; includeHidden=1 returns them marked hidden=true
    assert.equal((await json(host, `/skills?workspace=${ws1}`)).some(item => item.id === skill.id), false)
    assert.equal((await json(host, `/skills?workspace=${ws1}&includeHidden=1`)).find(item => item.id === skill.id)?.hidden, true)
    assert.equal((await json(host, `/extensions?workspace=${ws1}`)).some(item => item.id === ext.id), false)
    assert.equal((await json(host, `/extensions?workspace=${ws1}&includeHidden=1`)).find(item => item.id === ext.id)?.hidden, true)

    // Restart Host: hidden state persists
    await host.stop()
    host = await working.start({ providerEnv: { PI_CODING_AGENT_DIR: isolatedAgentDir } })
    assert.equal((await json(host, `/skills?workspace=${ws1}`)).some(item => item.id === skill.id), false)
    assert.equal((await json(host, `/extensions?workspace=${ws1}`)).some(item => item.id === ext.id), false)

    // Hiding only affects visibility, NOT runtime capability: profile still runs ping_ext cleanly
    const session = await json(host, '/sessions', { status: 201, body: { workspace: ws1, model, profile: profile.id } })
    const prompt = 'RUN_HIDDEN_EXT'
    await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { text: prompt, requestId: randomUUID() } })
    const settled = await eventUntil(host, session.id, frame => {
      const index = frame.messages.findIndex(message => message.text === prompt)
      return !frame.busy && index >= 0 && (frame.failure || frame.messages.slice(index).some(message => message.final))
    }, 'hidden extension tool settled')
    assert.ok(settled.messages.some(m => m.kind === 'assistant' && m.text.includes('PONG:still-works')))
  } finally {
    await working.close()
    await rm(isolatedAgentDir, { recursive: true, force: true })
    endpoint.close()
    endpoint.closeAllConnections()
  }
})

test('Chrome Plugins hide/show toggles filter Skills, Extensions, and Profile pickers', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const isolatedAgentDir = await mkdtemp(join(tmpdir(), 'pi-vis-chrome-'))
  await createSampleResources(isolatedAgentDir)
  let browser
  try {
    const host = await working.start({ providerEnv: { PI_CODING_AGENT_DIR: isolatedAgentDir } })
    const ws1 = (await json(host, '/workspaces'))[0].id
    const ext = (await json(host, `/extensions?workspace=${ws1}`)).find(item => item.name === 'sample-ext')
    assert.ok(ext)
    await json(host, '/profiles', { status: 201, body: {
      name: 'Existing Agent', description: 'Already selected sample-ext', instructions: 'Keep working.',
      skillIds: [], extensionIds: [ext.id], mcpServers: [],
    } })

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
    page.setDefaultTimeout(8000)

    // 1. Hide a skill in Plugins → Skills
    await page.goto(`${host.url}/?page=plugins&tab=skills`)
    await page.getByRole('heading', { name: 'Available skills' }).waitFor()
    const skillsToggle = page.getByRole('switch', { name: 'Show hidden skills' })
    assert.equal(await skillsToggle.isChecked(), false)
    const hideSkill = page.getByRole('button', { name: 'Hide sample-skill' })
    const hideSkillReq = page.waitForResponse(r => r.url().endsWith('/api/skills/visibility') && r.ok())
    await hideSkill.click()
    await hideSkillReq
    assert.equal(await page.getByRole('heading', { name: 'sample-skill' }).count(), 0)
    await page.getByText('Show hidden (1)').waitFor()

    // 2. Hide an extension in Plugins → Extensions
    await page.getByRole('tab', { name: 'Extensions' }).click()
    await page.getByRole('heading', { name: 'Available extensions' }).waitFor()
    const extToggle = page.getByRole('switch', { name: 'Show hidden extensions' })
    assert.equal(await extToggle.isChecked(), false)
    const hideExtReq = page.waitForResponse(r => r.url().endsWith('/api/extensions/visibility') && r.ok())
    await page.getByRole('button', { name: 'Hide sample-ext' }).click()
    await hideExtReq
    assert.equal(await page.getByRole('heading', { name: 'sample-ext' }).count(), 0)
    await page.getByText('Show hidden (1)').waitFor()

    // 3. New profile picker omits hidden skill & hidden extension
    await page.getByRole('button', { name: 'Profiles', exact: true }).click()
    await page.getByRole('button', { name: 'New profile' }).click()
    const newDialog = page.getByRole('dialog', { name: 'New profile' })
    await newDialog.getByRole('tab', { name: 'Skills' }).click()
    assert.equal(await newDialog.getByRole('checkbox', { name: 'sample-skill' }).count(), 0)
    await newDialog.getByRole('tab', { name: 'Extensions' }).click()
    assert.equal(await newDialog.getByRole('checkbox', { name: 'sample-ext' }).count(), 0)
    await newDialog.getByRole('button', { name: 'Cancel' }).click()

    // 4. Existing profile that already selected hidden sample-ext still sees it checked with Hidden label
    await page.getByRole('button', { name: 'Edit profile: Existing Agent' }).click()
    const editDialog = page.getByRole('dialog', { name: 'Edit profile: Existing Agent' })
    await editDialog.getByRole('tab', { name: 'Extensions' }).click()
    assert.equal(await editDialog.getByRole('checkbox', { name: 'sample-ext' }).isChecked(), true)
    await editDialog.getByText(/sample-ext/).waitFor()
    await editDialog.getByRole('button', { name: 'Cancel' }).click()

    // 5. Turn on Show hidden in Plugins → Extensions and restore sample-ext
    await page.goto(`${host.url}/?page=plugins&tab=extensions`)
    await page.getByRole('switch', { name: 'Show hidden extensions' }).click()
    await page.getByRole('heading', { name: 'sample-ext' }).waitFor()
    const showExtReq = page.waitForResponse(r => r.url().endsWith('/api/extensions/visibility') && r.ok())
    await page.getByRole('button', { name: 'Show sample-ext' }).click()
    await showExtReq
    await page.getByRole('switch', { name: 'Show hidden extensions' }).click()
    await page.getByRole('heading', { name: 'sample-ext' }).waitFor()
  } finally {
    await browser?.close()
    await working.close()
    await rm(isolatedAgentDir, { recursive: true, force: true })
  }
})
