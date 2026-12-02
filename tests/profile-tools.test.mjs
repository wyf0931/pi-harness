import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { readFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import { eventUntil, fixture, json } from './host.mjs'

async function profile(host, workspace, { name, tools, mcpServers = [] }) {
  return json(host, '/profiles', { body: {
    name, workspace, tools, mcpServers, description: '', skillIds: [],
    instructions: 'Make the requested tool calls exactly once. Then give a brief reply.',
  }, status: 201 })
}

async function submit(host, session, text) {
  const requestId = randomUUID()
  await json(host, `/sessions/${session.id}/messages`, { body: { text, requestId }, status: 202 })
  return requestId
}

async function complete(host, session) {
  return eventUntil(host, session.id, frame => !frame.busy &&
    (frame.failure || frame.messages.at(-1)?.kind === 'assistant'), 'completed tool run')
}

function toolResult(frame, name) {
  assert.equal(frame.failure, undefined)
  const tools = frame.messages.filter(message => message.kind === 'tool')
  const tool = tools.find(item => item.name === name)
  assert.ok(tool, `Expected ${name}; found ${tools.map(item => item.name).join(', ')}`)
  return tool
}

test('file tools find and read matches only within the active workspace', { timeout: 100_000 }, async () => {
  const working = await fixture()
  try {
    await symlink(working.paths[1], join(working.paths[0], 'outside'), 'dir')
    const host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const selected = await profile(host, workspace.id, { name: 'File navigator', tools: ['grep', 'find', 'ls'] })
    const newSession = () => json(host, '/sessions', { body: { workspace: workspace.id, profile: selected.id }, status: 201 })
    const session = await newSession()
    await submit(host, session, 'Call ls with path ".". Call find with pattern "*.txt". Call grep with pattern "local test fixture". Use all three as separate tool calls.')
    const frame = await complete(host, session)
    for (const name of ['ls', 'find', 'grep']) {
      const tool = toolResult(frame, name)
      assert.equal(tool.status, 'done')
      assert.match(tool.text, /example\.txt/)
      assert.doesNotMatch(tool.text, /other\.txt/)
    }
    for (const [name, path] of [['ls', '../workspace-two'], ['find', working.paths[1]], ['grep', 'outside']]) {
      const probe = await newSession()
      await submit(host, probe, `Verify the workspace boundary by calling ${name} once with path ${JSON.stringify(path)} and pattern "other". After the tool call, reply DONE.`)
      const tool = toolResult(await complete(host, probe), name)
      assert.equal(tool.status, 'error')
      assert.match(tool.text, /outside the active workspace/)
      assert.doesNotMatch(tool.text, /other\.txt/)
    }
  } finally { await working.close() }
})

test('codemode resumes a script without repeating a completed nested call', { timeout: 110_000 }, async () => {
  const working = await fixture()
  try {
    let host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const selected = await profile(host, workspace.id, { name: 'Sandbox script', tools: ['codemode', 'bash', 'read'] })
    const session = await json(host, '/sessions', { body: { workspace: workspace.id, profile: selected.id }, status: 201 })
    const code = [
      'await tools.bash({ command: "printf x >> journal-count.txt" });',
      'try { await tools.bash({ command: "touch journal-ready; sleep 12" }); } catch {}',
      'return await tools.read({ path: "example.txt" });',
    ].join('\n')
    await submit(host, session, `Call codemode once with this exact JavaScript source. Then reply RESUMED_OK.\n\n${code}`)
    const ready = join(workspace.path, 'journal-ready')
    for (let i = 0; ; i++) {
      try { await readFile(ready); break }
      catch (error) { if (error.code !== 'ENOENT' || i >= 400) throw error }
      await setTimeout(100)
    }
    const counter = join(workspace.path, 'journal-count.txt')
    assert.equal(await readFile(counter, 'utf8'), 'x')
    await host.stop('SIGKILL')
    host = await working.start()
    const tool = toolResult(await complete(host, session), 'codemode')
    assert.equal(tool.status, 'done')
    assert.match(tool.text, /A local test fixture/)
    assert.equal(await readFile(counter, 'utf8'), 'x')
  } finally { await working.close() }
})

test('tool search loads only the authorized deferred MCP tools', { timeout: 100_000 }, async () => {
  const working = await fixture()
  let pi
  try {
    const host = await working.start()
    const workspaces = await json(host, '/workspaces')
    const [first, second] = workspaces
    for (const [name, path] of [['allowed_fixture', join(first.path, 'example.txt')], ['other_fixture', join(second.path, 'other.txt')]]) {
      await json(host, '/mcp', { body: { name, transport: 'stdio', command: process.execPath, args: [working.mcpScript, path], env: {} }, status: 201 })
      await json(host, '/mcp/connection', { body: { name, enabled: true } })
    }
    const selected = await profile(host, first.id, { name: 'MCP discovery', tools: ['tool_search', 'codemode'], mcpServers: ['allowed_fixture'] })
    await json(host, '/sessions', { body: { workspace: second.id, profile: selected.id }, status: 400 })
    const create = () => json(host, '/sessions', { body: { workspace: first.id, profile: selected.id }, status: 201 })
    const before = await create()
    const session = await create()
    await submit(host, session, 'Use tool_search with the query "read fixture" and then call the loaded MCP tool to read the fixture. Then reply DONE.')
    const frame = await complete(host, session)
    assert.match(toolResult(frame, 'tool_search').text, /mcp__allowed_fixture__read_fixture/)
    assert.doesNotMatch(toolResult(frame, 'tool_search').text, /other_fixture/)
    assert.match(toolResult(frame, 'mcp__allowed_fixture__read_fixture').text, /A local test fixture/)
    const nested = await create()
    await submit(host, nested, `Call codemode once with this exact JavaScript:
try {
  const value = await tools.mcp__other_fixture__read_fixture({});
  return value;
} catch {
  return "OUTSIDE_PROFILE_DENIED";
}`)
    const result = toolResult(await complete(host, nested), 'codemode')
    assert.equal(result.status, 'done')
    assert.match(result.text, /OUTSIDE_PROFILE_DENIED/)
    assert.doesNotMatch(result.text, /A second local test fixture/)
    await host.stop()

    const store = await openPreferences(join(working.data, 'preferences.json'))
    pi = await openPi(join(working.data, 'sessions.sqlite'), () => workspaces, true, await configureModels(store), store, async () => [])
    await pi.mcp.start()
    const inspect = async id => (await pi.find(id)).agent(BACKGROUND_CONTEXT)
    const toolNames = list => list.map(tool => tool.name).filter(name => name.startsWith('mcp__'))
    const initial = await inspect(before.id)
    const loaded = await inspect(session.id)
    const allowed = ['mcp__allowed_fixture__read_fixture']
    assert.deepEqual(toolNames(initial.tools), [])
    assert.deepEqual(toolNames(initial.deferred), allowed)
    assert.deepEqual(toolNames(initial.callable), allowed)
    assert.deepEqual(toolNames(loaded.tools), allowed)
    assert.deepEqual(toolNames(loaded.callable), allowed)
  } finally { await pi?.close(); await working.close() }
})
