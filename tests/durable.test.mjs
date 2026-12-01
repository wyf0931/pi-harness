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
    assert.match(await document.text(), /<title>Pi Harness<\/title>/)
    const entry = await fetch(host.url + '/src/main.tsx', { signal: AbortSignal.timeout(8000) })
    assert.equal(entry.status, 200)
    assert.match(await entry.text(), /@vite/)
    assert.equal((await json(host, '/settings')).demo, true)
  } finally {
    await working.close()
  }
})

test('workspace isolation, streaming tools, idempotency, stop, and process recovery', async () => {
  const working = await fixture()
  try {
    let host = await working.start()
    const { workspaces, demo } = await json(host, '/settings')
    assert.equal(demo, true)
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

    const text = 'Inspect the second workspace'
    const requestId = randomUUID()
    await send(two.id, text, requestId)
    const running = await eventUntil(host, two.id, frame => frame.busy && frame.partial.length > 0)
    assert.ok(running.messages.some(item => item.kind === 'tool' && item.status === 'done' && item.text === 'other.txt'))
    await send(two.id, text, requestId)
    const complete = await eventUntil(host, two.id, frame =>
      !frame.busy && frame.messages.some(item => item.kind === 'assistant'))
    assert.equal(complete.messages.filter(item => item.kind === 'user').length, 1)
    assert.match(complete.messages.at(-1).text, /inspection is complete/)

    await send(one.id, 'Start a run that will be stopped')
    await eventUntil(host, one.id, frame => frame.busy && frame.partial.length > 0)
    await json(host, `/sessions/${one.id}/stop`, { body: {} })
    assert.equal((await eventUntil(host, one.id, frame => !frame.busy && frame.failure)).failure.reason, 'aborted')

    await send(one.id, 'Resume after a host restart')
    await eventUntil(host, one.id, frame => frame.busy && frame.partial.length > 0)
    await host.stop('SIGKILL')
    host = await working.start()
    const resumed = await eventUntil(host, one.id, frame =>
      !frame.busy && frame.messages.some(item => item.kind === 'assistant'))
    assert.match(resumed.messages.at(-1).text, /inspection is complete/)
    assert.ok(resumed.messages.some(item => item.kind === 'tool' && item.text === 'example.txt'))
    const sessions = await json(host, '/sessions')
    assert.equal(sessions.find(item => item.id === two.id).title, text)
    const restored = await eventUntil(host, two.id, frame => !frame.busy)
    assert.deepEqual(restored, complete)
  } finally {
    await working.close()
  }
})
