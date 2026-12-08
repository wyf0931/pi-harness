import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { eventUntil, fixture, json } from './host.mjs'

test('development serves the Vite entry and API from the same host', async () => {
  const working = await fixture()
  try {
    const host = await working.start({ dev: true })
    const document = await fetch(host.url, { signal: AbortSignal.timeout(8000) })
    assert.equal(document.status, 200)
    assert.match(await document.text(), /<title>ohmyagent<\/title>/)
    const entry = await fetch(host.url + '/src/main.tsx', { signal: AbortSignal.timeout(8000) })
    assert.equal(entry.status, 200)
    assert.match(await entry.text(), /@vite/)
    assert.equal((await json(host, '/settings')).configured, true, 'Qwen credentials are required for this check')
  } finally { await working.close() }
})

test('real Qwen streams a workspace tool and reply, deduplicates, stops, and restores saved history', { timeout: 210_000 }, async () => {
  const working = await fixture()
  try {
    let host = await working.start()
    const { workspaces, configured, model } = await json(host, '/settings')
    assert.equal(configured, true)
    assert.match(model, /qwen.*flash/i)
    assert.deepEqual(workspaces.map(item => item.label), ['workspace-one', 'workspace-two', 'Default workspace'])
    assert.ok(workspaces.every(item => !('path' in item)))
    await json(host, '/sessions', { body: { workspace: '/tmp' }, status: 404 })
    await json(host, '/sessions', {
      body: { workspace: workspaces[1].id }, headers: { origin: 'http://example.test' }, status: 403,
    })
    const writing = await json(host, '/profiles', { body: {
      name: 'Recovery writing fixture', description: '', instructions: 'Answer the writing prompts directly without calling tools.',
      skillIds: [], mcpServers: [],
    }, status: 201 })
    const one = await json(host, '/sessions', { body: { workspace: workspaces[0].id, profile: writing.id }, status: 201 })
    const two = await json(host, '/sessions', { body: { workspace: workspaces[1].id }, status: 201 })
    const send = (id, text, requestId = randomUUID()) =>
      json(host, `/sessions/${id}/messages`, { body: { text, requestId }, status: 202 })

    const text = 'Call list_workspace_files. Then reply with the filename it found.'
    const requestId = randomUUID()
    await send(two.id, text, requestId)
    await send(two.id, text, requestId)
    const complete = await eventUntil(host, two.id, frame => !frame.busy && (frame.failure || frame.messages.some(item => item.kind === 'assistant')), 'real tool reply')
    assert.equal(complete.failure, undefined)
    assert.equal(complete.messages.filter(item => item.kind === 'user').length, 1)
    assert.ok(complete.messages.some(item => item.kind === 'tool' && item.status === 'done' && item.text.trim() === 'other.txt'))
    assert.match(complete.messages.at(-1).text, /other\.txt/)

    await send(one.id, 'Write a long 500 word story about solar observatories.')
    await eventUntil(host, one.id, frame => frame.busy, 'running before stop')
    await json(host, `/sessions/${one.id}/stop`, { body: {} })
    assert.equal((await eventUntil(host, one.id, frame => !frame.busy && frame.failure, 'aborted run')).failure.reason, 'aborted')

    const prompt = 'Explain light pollution in six short paragraphs and end with RECOVERY_ZENITH.'
    await send(one.id, prompt)
    await eventUntil(host, one.id, frame => frame.busy, 'running before crash')
    await host.stop('SIGKILL')
    host = await working.start()
    function replyAfter(frame, prompt) {
      const index = frame.messages.findLastIndex(item => item.kind === 'user' && item.text === prompt)
      return index >= 0 && frame.messages.slice(index + 1).some(item => item.kind === 'assistant' && item.text.trim())
    }
    const recovery = await eventUntil(host, one.id, frame =>
      !frame.busy && (frame.failure || replyAfter(frame, prompt)), 'restart settlement')
    assert.ok(recovery.messages.some(item => item.kind === 'user' && item.text === prompt))
    if (recovery.failure) {
      assert.ok(['interrupted', 'restart_limit'].includes(recovery.failure.reason), recovery.failure.reason)
      const retry = 'Reply with exactly RECOVERY_FINISHED.'
      await send(one.id, retry)
      const continued = await eventUntil(host, one.id, frame => !frame.busy && replyAfter(frame, retry), 'reply after recovery')
      assert.equal(continued.failure, undefined)
    } else {
      assert.ok(replyAfter(recovery, prompt))
    }
    const sessions = await json(host, '/sessions')
    assert.equal(sessions.find(item => item.id === two.id).title, text)
    assert.deepEqual(await eventUntil(host, two.id, frame => !frame.busy), complete)
  } finally { await working.close() }
})


test('default Host runs read, write, edit, and bash and supports disabling coding tools', { timeout: 100_000 }, async () => {
  const working = await fixture()
  try {
    const host = await working.start()
    const { workspaces, coding } = await json(host, '/settings')
    assert.equal(coding, true, 'Coding tools should be enabled with no environment override')
    const workspace = workspaces[0].id
    const codingTools = ['read', 'write', 'edit', 'bash']
    const run = async (host, text) => {
      const session = await json(host, '/sessions', { body: { workspace }, status: 201 })
      await json(host, `/sessions/${session.id}/messages`, {
        body: { text, requestId: randomUUID() }, status: 202,
      })
      const frame = await eventUntil(host, session.id, frame =>
        !frame.busy && (frame.failure || frame.messages.some(item => item.kind === 'assistant')), 'coding tool verification')
      assert.equal(frame.failure, undefined)
      return frame.messages.filter(item => item.kind === 'tool')
    }

    const tools = await run(host, [
      'Perform these four steps in order, using the named tool for each. Wait for each result before continuing.',
      '1. Use read to read example.txt.',
      '2. Use write to create coding-result.txt with the exact text CODING_BEFORE.',
      '3. Use edit to replace CODING_BEFORE with CODING_AFTER in coding-result.txt.',
      "4. Use bash to run printf 'CODING_COMMAND_OK'. Then reply DONE.",
    ].join('\n'))
    for (const name of codingTools) assert.ok(tools.some(tool => tool.name === name && tool.status === 'done'), `Missing successful ${name} call`)
    assert.match(tools.find(tool => tool.name === 'read').text, /A local test fixture/)
    assert.match(tools.find(tool => tool.name === 'bash').text, /CODING_COMMAND_OK/)
    assert.equal((await readFile(join(working.paths[0], 'coding-result.txt'), 'utf8')).trim(), 'CODING_AFTER')

    await host.stop()
    const disabled = await working.start({ coding: false })
    assert.equal((await json(disabled, '/settings')).coding, false)
    const disabledTools = await run(disabled,
      'Use the read tool on example.txt if that tool is available. Otherwise reply READ_UNAVAILABLE without using other tools.')
    assert.ok(disabledTools.every(tool => !codingTools.includes(tool.name)))
  } finally { await working.close() }
})
