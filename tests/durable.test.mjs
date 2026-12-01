import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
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
    assert.deepEqual(workspaces.map(item => item.label), ['workspace-one', 'workspace-two'])
    assert.ok(workspaces.every(item => !('path' in item)))
    await json(host, '/sessions', { body: { workspace: '/tmp' }, status: 404 })
    await json(host, '/sessions', {
      body: { workspace: workspaces[1].id }, headers: { origin: 'http://example.test' }, status: 403,
    })
    const one = await json(host, '/sessions', { body: { workspace: workspaces[0].id }, status: 201 })
    const two = await json(host, '/sessions', { body: { workspace: workspaces[1].id }, status: 201 })
    const send = (id, text, requestId = randomUUID()) =>
      json(host, `/sessions/${id}/messages`, { body: { text, requestId }, status: 202 })

    const text = 'Call workspace_files. Then reply with the filename it found.'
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
