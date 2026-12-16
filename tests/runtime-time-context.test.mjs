import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import {
  appendRuntimeContext,
  buildRuntimeContextBlock,
  formatLocalIsoTimestamp,
  isRuntimeContextBlock,
  replaceQueuedUserText,
  resolveHostTimeZone,
  stripRuntimeContext,
} from '../packages/pi-adapter/runtime-context.ts'
import { manageProfiles } from '../apps/server/profiles.ts'
import { manageTeams } from '../apps/server/teams.ts'
import { configureTestModel, eventUntil, fixture, json } from './host.mjs'

function systemText(messages) {
  return messages
    .filter(message => message.role === 'system' || message.role === 'developer')
    .map(message => typeof message.content === 'string' ? message.content : JSON.stringify(message.content))
    .join('\n')
}

function toolNamesOf(body) {
  return (body.tools ?? []).map(tool => tool?.function?.name).filter(Boolean)
}

async function waitForIdle(pi, conversation) {
  return new Promise((resolve, reject) => {
    let latest
    let stopWatch
    const timer = setTimeout(() => {
      void stopWatch?.()
      reject(new Error(`Timed out waiting for conversation idle: ${JSON.stringify(latest)}`))
    }, 15_000)
    void pi.watch(
      conversation,
      snapshot => {
        latest = snapshot
        if (!snapshot.busy && (snapshot.failure || snapshot.messages.some(m => m.kind === 'assistant'))) {
          clearTimeout(timer)
          void stopWatch?.().then(() => resolve(snapshot), reject)
        }
      },
      () => {
        clearTimeout(timer)
        resolve(latest)
      },
    ).then(stop => {
      stopWatch = stop
    }, reject)
  })
}

test('runtime-context formats timezones, midnight rollover, DST, fallback, and lossless stripping', () => {
  // 1. Asia/Shanghai pre-midnight with sub-second .950ms (must not round into next minute)
  const preMidnight = new Date('2026-12-16T15:59:59.950Z')
  assert.deepEqual(formatLocalIsoTimestamp(preMidnight, 'Asia/Shanghai'), {
    iso: '2026-12-16T23:59:59+08:00',
    weekday: 'Wednesday',
    timeZone: 'Asia/Shanghai',
  })

  // 2. Asia/Shanghai post-midnight rollover
  const postMidnight = new Date('2026-12-16T16:00:01.100Z')
  assert.deepEqual(formatLocalIsoTimestamp(postMidnight, 'Asia/Shanghai'), {
    iso: '2026-12-17T00:00:01+08:00',
    weekday: 'Thursday',
    timeZone: 'Asia/Shanghai',
  })

  // 3. UTC (+00:00)
  assert.deepEqual(formatLocalIsoTimestamp(postMidnight, 'UTC'), {
    iso: '2026-12-16T16:00:01+00:00',
    weekday: 'Wednesday',
    timeZone: 'UTC',
  })

  // 4. Half-hour offset: Asia/Kolkata (+05:30)
  assert.deepEqual(formatLocalIsoTimestamp(postMidnight, 'Asia/Kolkata'), {
    iso: '2026-12-16T21:30:01+05:30',
    weekday: 'Wednesday',
    timeZone: 'Asia/Kolkata',
  })

  // 5. America/New_York winter (-05:00) and summer DST (-04:00)
  assert.deepEqual(formatLocalIsoTimestamp(new Date('2026-12-17T05:00:00.000Z'), 'America/New_York'), {
    iso: '2026-12-17T00:00:00-05:00',
    weekday: 'Thursday',
    timeZone: 'America/New_York',
  })
  assert.deepEqual(formatLocalIsoTimestamp(new Date('2026-07-01T12:00:00.000Z'), 'America/New_York'), {
    iso: '2026-07-01T08:00:00-04:00',
    weekday: 'Wednesday',
    timeZone: 'America/New_York',
  })

  // 6. Invalid timezone falls back cleanly (to host timezone in resolver, or UTC in formatter)
  assert.equal(resolveHostTimeZone({ timeZone: () => 'Invalid/Zone_XYZ' }), resolveHostTimeZone())
  assert.equal(resolveHostTimeZone({ timeZone: () => '   ' }), resolveHostTimeZone())
  assert.deepEqual(formatLocalIsoTimestamp(postMidnight, 'Invalid/Zone_XYZ'), {
    iso: '2026-12-16T16:00:01+00:00',
    weekday: 'Wednesday',
    timeZone: 'UTC',
  })

  // 7. Block format & lossless round-trip across tricky inputs
  const block = buildRuntimeContextBlock({ now: () => postMidnight, timeZone: () => 'Asia/Shanghai' })
  assert.equal(
    block,
    '<runtime_context>\nCurrent local time: 2026-12-17T00:00:01+08:00 (Thursday, Asia/Shanghai)\n</runtime_context>',
  )
  assert.equal(isRuntimeContextBlock(block), true)
  assert.equal(isRuntimeContextBlock(`hello\n\n${block}`), false)

  const cases = [
    'What day is it?',
    '',
    'Line 1\n\nLine 2',
    'User pasted literal\n\n<runtime_context>\nCurrent local time: 2020-01-01T00:00:00+00:00 (Wednesday, UTC)\n</runtime_context>',
  ]
  for (const original of cases) {
    const appended = appendRuntimeContext(original, block)
    assert.equal(stripRuntimeContext(appended), original)
  }

  // 8. Queued edit preserves trailing runtime context
  const queued = appendRuntimeContext('Old queued prompt', block)
  const edited = replaceQueuedUserText(queued, 'Updated queued prompt')
  assert.equal(stripRuntimeContext(edited), 'Updated queued prompt')
  assert.ok(edited.endsWith(block))
  assert.equal(replaceQueuedUserText('Legacy plain text', 'New text'), 'New text')
})

test('Bash-disabled Profile receives per-turn runtime time across midnight, tool loops, uploads, queues, subagents, and teams with stable KV-cache prefixes', { timeout: 45_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pi-runtime-time-'))
  const dataDir = join(dir, 'data')
  const workspacePath = join(dir, 'workspace')
  await mkdir(dataDir)
  await mkdir(workspacePath)
  await writeFile(join(workspacePath, 'notes.txt'), 'Time-sensitive notes.\n')

  let currentNow = new Date('2026-12-16T15:59:55.000Z') // 23:59:55+08:00 Wednesday
  let currentZone = 'Asia/Shanghai'
  const requests = []
  let gateResolver

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    requests.push(body)

    const { model, messages } = body
    const sys = systemText(messages)
    const last = messages.at(-1)
    const lastUser = messages.findLast(m => m.role === 'user')
    const userStr = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content ?? '')

    const frame = (delta, finishReason = null) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-' + randomUUID(),
      object: 'chat.completion.chunk',
      created: 1,
      model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
      usage: { prompt_tokens: 25, completion_tokens: 10, total_tokens: 35 },
    }) + '\n\n'

    response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })

    // Subagent child response
    if (sys.includes('CHILD_TIME_PROFILE')) {
      response.end(frame({ role: 'assistant', content: `Child saw: ${userStr}` }, 'stop') + 'data: [DONE]\n\n')
      return
    }

    // Team member / leader responses
    if (sys.includes('TEAM_MEMBER_PROFILE')) {
      response.end(frame({ role: 'assistant', content: `Member saw: ${userStr}` }, 'stop') + 'data: [DONE]\n\n')
      return
    }
    if (sys.includes('TEAM_LEADER_PROFILE')) {
      response.end(frame({ role: 'assistant', content: `Leader saw: ${userStr}` }, 'stop') + 'data: [DONE]\n\n')
      return
    }

    // Multi-step tool loop within a single turn (advances clock mid-turn to prove user message stays immutable)
    if (userStr.includes('TOOL_LOOP_TEST') && last?.role !== 'tool') {
      currentNow = new Date(currentNow.getTime() + 45_000)
      response.end(frame({
        role: 'assistant',
        tool_calls: [{
          index: 0,
          id: 'call_ws_files_' + randomUUID(),
          type: 'function',
          function: { name: 'list_workspace_files', arguments: '{}' },
        }],
      }, 'tool_calls') + 'data: [DONE]\n\n')
      return
    }

    // Gated run for queue edit test
    if (userStr.includes('HOLD_FOR_QUEUE') && last?.role !== 'tool') {
      await new Promise(resolve => { gateResolver = resolve })
      response.end(frame({ role: 'assistant', content: 'Gate released.' }, 'stop') + 'data: [DONE]\n\n')
      return
    }

    // Delegation parent
    if (userStr.includes('DELEGATE_TIME_TEST') && last?.role !== 'tool') {
      response.end(frame({
        role: 'assistant',
        tool_calls: [{
          index: 0,
          id: 'call_delegate_' + randomUUID(),
          type: 'function',
          function: {
            name: 'delegate_agent',
            arguments: JSON.stringify({ agent: 'ChildTimeProfile', task: 'Report current local time' }),
          },
        }],
      }, 'tool_calls') + 'data: [DONE]\n\n')
      return
    }

    response.end(frame({ role: 'assistant', content: 'Acknowledged.' }, 'stop') + 'data: [DONE]\n\n')
  })

  let pi
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const baseUrl = `http://127.0.0.1:${endpoint.address().port}/v1`

    const store = await openPreferences(join(dataDir, 'preferences.json'))
    const models = await configureModels(store)
    assert.equal(await models.addCustom({
      name: 'Time Fixture',
      api: 'openai-completions',
      baseUrl,
      models: [{ id: 'fixture-time', name: 'Fixture Time', contextWindow: 16384, maxTokens: 512 }],
    }), true)
    const providerId = (await models.settings()).providers.find(p => p.name === 'Time Fixture').id
    const modelChoice = { provider: providerId, modelId: 'fixture-time' }

    const workspace = { id: 'ws-time', label: 'Time Workspace', path: workspacePath }
    const profiles = manageProfiles(store)
    const noBashProfile = await profiles.add({
      name: 'NoBashReader',
      description: 'Read-only profile without bash',
      instructions: 'Answer concisely without shell access.',
      skillIds: [],
      mcpServers: [],
      tools: ['read', 'ls'],
    })
    const delegatorProfile = await profiles.add({
      name: 'DelegatorNoBash',
      description: 'Delegates without bash',
      instructions: 'Delegate subtasks to ChildTimeProfile.',
      skillIds: [],
      mcpServers: [],
      tools: ['delegate_agent'],
    })
    await profiles.add({
      name: 'ChildTimeProfile',
      description: 'Subagent without bash',
      instructions: 'CHILD_TIME_PROFILE: answer directly.',
      skillIds: [],
      mcpServers: [],
      tools: ['read'],
    })
    const teamMemberProfile = await profiles.add({
      name: 'TeamMemberNoBash',
      description: 'Team member without bash',
      instructions: 'TEAM_MEMBER_PROFILE: answer directly.',
      skillIds: [],
      mcpServers: [],
      tools: ['read'],
    })
    const teamLeaderProfile = await profiles.add({
      name: 'TeamLeaderNoBash',
      description: 'Team leader without bash',
      instructions: 'TEAM_LEADER_PROFILE: synthesize directly.',
      skillIds: [],
      mcpServers: [],
      tools: ['read'],
    })
    const teams = manageTeams(store, profiles.find)
    const { team: teamConfig } = await teams.add({
      name: 'TimeTeam',
      mode: 'sequential',
      workflow: 'Check the time and summarize.',
      leaderProfileId: teamLeaderProfile.id,
      members: [{ role: 'Analyst', profileId: teamMemberProfile.id, artifact: 'Summary', handoff: '' }],
    })

    // Open Pi with coding=false AND Bash-disabled profile, plus injectable deterministic clock
    pi = await openPi(
      join(dataDir, 'sessions.sqlite'),
      () => [workspace],
      false,
      models,
      store,
      async () => [],
      () => workspace.id,
      { clock: { now: () => currentNow, timeZone: () => currentZone } },
    )

    // 1. Pre-midnight turn + post-midnight turn on Bash-disabled profile
    const created = await pi.create(workspace, noBashProfile, modelChoice)
    const conv = await pi.find(created.id)
    assert.ok(conv)

    await pi.send(conv, 'What date is it?', randomUUID())
    await waitForIdle(pi, conv)

    const turn1Req = requests.at(-1)
    const turn1Tools = toolNamesOf(turn1Req)
    assert.equal(turn1Tools.includes('bash'), false)
    assert.equal(turn1Tools.includes('get_current_time'), false)
    const turn1Sys = systemText(turn1Req.messages)
    assert.equal(turn1Sys.includes('2026-12-16'), false, 'System prompt must stay static and free of date/time')
    assert.equal(turn1Sys.includes('Asia/Shanghai'), false)
    const turn1User = turn1Req.messages.findLast(m => m.role === 'user')
    assert.equal(
      turn1User.content,
      'What date is it?\n\n<runtime_context>\nCurrent local time: 2026-12-16T23:59:55+08:00 (Wednesday, Asia/Shanghai)\n</runtime_context>',
    )

    // Advance past midnight -> Turn 2
    currentNow = new Date('2026-12-16T16:00:05.000Z') // 2026-12-17T00:00:05+08:00 Thursday
    await pi.send(conv, 'And now after midnight?', randomUUID())
    await waitForIdle(pi, conv)

    const turn2Req = requests.at(-1)
    assert.equal(systemText(turn2Req.messages), turn1Sys, 'System prompt must remain byte-identical across midnight')
    const turn2UserMessages = turn2Req.messages.filter(m => m.role === 'user')
    assert.equal(turn2UserMessages.length, 2)
    assert.equal(turn2UserMessages[0].content, turn1User.content, 'Historical turn prefix must stay immutable for KV cache')
    assert.equal(
      turn2UserMessages[1].content,
      'And now after midnight?\n\n<runtime_context>\nCurrent local time: 2026-12-17T00:00:05+08:00 (Thursday, Asia/Shanghai)\n</runtime_context>',
    )

    // Projected UI history and session title must be completely clean (no <runtime_context>)
    const hist = await pi.history(conv, 1_000_000)
    const projectedUsers = hist.messages.filter(m => m.kind === 'user').map(m => m.text)
    assert.deepEqual(projectedUsers, ['What date is it?', 'And now after midnight?'])
    const listedSession = (await pi.list()).find(s => s.id === created.id)
    assert.equal(listedSession?.title, 'What date is it?')

    // 2. Multi-step tool loop within a single turn: advancing clock mid-turn must NOT mutate the turn's prompt
    const beforeLoopReqCount = requests.length
    currentNow = new Date('2026-12-17T01:00:00.000Z')
    await pi.send(conv, 'TOOL_LOOP_TEST', randomUUID())
    await waitForIdle(pi, conv)
    const loopReqs = requests.slice(beforeLoopReqCount)
    assert.equal(loopReqs.length, 2)
    assert.equal(systemText(loopReqs[0].messages), systemText(loopReqs[1].messages))
    assert.equal(
      loopReqs[0].messages.findLast(m => m.role === 'user').content,
      loopReqs[1].messages.findLast(m => m.role === 'user').content,
      'User message must stay byte-identical across tool steps within a turn',
    )

    // 3. Timezone rule (America/New_York) + uploaded file isolation
    currentZone = 'America/New_York'
    currentNow = new Date('2026-12-17T05:05:00.000Z') // 00:05:00-05:00 Thursday
    await pi.send(
      conv,
      'Summarize upload',
      randomUUID(),
      'chat',
      undefined,
      undefined,
      [{ name: 'note.txt', data: Buffer.from('Meeting agenda').toString('base64') }],
    )
    await waitForIdle(pi, conv)
    const uploadReq = requests.at(-1)
    const uploadUser = uploadReq.messages.findLast(m => m.role === 'user')
    const uploadParts = Array.isArray(uploadUser.content) ? uploadUser.content.map(p => p.text ?? '').join('\n') : String(uploadUser.content)
    assert.match(uploadParts, /Summarize upload/)
    assert.match(uploadParts, /Meeting agenda/)
    assert.match(uploadParts, /2026-12-17T00:05:00-05:00 \(Thursday, America\/New_York\)/)
    const afterUploadHist = await pi.history(conv, 1_000_000)
    assert.equal(afterUploadHist.messages.filter(m => m.kind === 'user').at(-1)?.text, 'Summarize upload')

    // 4. Queued follow-up projection + edit preserves runtime context
    currentZone = 'Asia/Shanghai'
    currentNow = new Date('2026-12-17T02:00:00.000Z') // 10:00:00+08:00
    await pi.send(conv, 'HOLD_FOR_QUEUE', randomUUID())
    while (!gateResolver) await new Promise(r => setTimeout(r, 10))
    await pi.send(conv, 'Initial queued text', randomUUID(), 'chat', undefined, 'followUp')
    const queuedBefore = await pi.queue(conv)
    assert.equal(queuedBefore.length, 1)
    assert.equal(queuedBefore[0].text, 'Initial queued text')
    assert.equal(await pi.changeQueuedInput(conv, queuedBefore[0].id, { action: 'edit', text: 'Edited queued text' }), true)
    const queuedAfter = await pi.queue(conv)
    assert.equal(queuedAfter[0].text, 'Edited queued text')
    gateResolver()
    gateResolver = undefined
    // Wait until both the gated run and the follow-up run settle
    for (let i = 0; i < 100; i++) {
      const q = await pi.queue(conv)
      const histNow = await pi.history(conv, 1_000_000)
      if (q.length === 0 && histNow.messages.filter(m => m.kind === 'user').some(m => m.text === 'Edited queued text')) break
      await new Promise(r => setTimeout(r, 25))
    }
    const editedReq = requests.find(req =>
      req.messages.some(m => m.role === 'user' && typeof m.content === 'string' && m.content.includes('Edited queued text')))
    assert.ok(editedReq, 'Edited queued message must be delivered to model')
    assert.match(
      editedReq.messages.findLast(m => m.role === 'user').content,
      /^Edited queued text\n\n<runtime_context>\nCurrent local time: 2026-12-17T10:00:00\+08:00 \(Thursday, Asia\/Shanghai\)\n<\/runtime_context>$/,
    )

    // 5. Delegated subagent without bash receives runtime context
    const delegSession = await pi.create(workspace, delegatorProfile, modelChoice)
    const delegConv = await pi.find(delegSession.id)
    assert.ok(delegConv)
    await pi.send(delegConv, 'DELEGATE_TIME_TEST', randomUUID())
    await waitForIdle(pi, delegConv)
    const childReq = requests.find(req => systemText(req.messages).includes('CHILD_TIME_PROFILE'))
    assert.ok(childReq)
    assert.equal(toolNamesOf(childReq).includes('bash'), false)
    assert.match(
      childReq.messages.findLast(m => m.role === 'user').content,
      /2026-12-17T10:00:00\+08:00 \(Thursday, Asia\/Shanghai\)/,
    )

    // 6. Team workflow without bash receives runtime context while parent Team chat projection stays clean
    const resolvedTeam = teams.resolve(teamConfig)
    const teamSession = await pi.create(workspace, resolvedTeam.leader, modelChoice, {
      id: teamConfig.id,
      name: teamConfig.name,
      mode: teamConfig.mode,
      workflow: teamConfig.workflow,
      leader: resolvedTeam.leader,
      members: resolvedTeam.members,
    })
    const teamConv = await pi.find(teamSession.id)
    assert.ok(teamConv)
    await pi.send(teamConv, 'Run team time check', randomUUID())
    await waitForIdle(pi, teamConv)
    const memberReq = requests.find(req => systemText(req.messages).includes('TEAM_MEMBER_PROFILE'))
    const leaderReq = requests.find(req => systemText(req.messages).includes('TEAM_LEADER_PROFILE'))
    assert.ok(memberReq && leaderReq)
    assert.match(memberReq.messages.findLast(m => m.role === 'user').content, /2026-12-17T10:00:00\+08:00/)
    assert.match(leaderReq.messages.findLast(m => m.role === 'user').content, /2026-12-17T10:00:00\+08:00/)
    const teamHist = await pi.history(teamConv, 1_000_000)
    assert.deepEqual(teamHist.messages.filter(m => m.kind === 'user').map(m => m.text), ['Run team time check'])
  } finally {
    await pi?.close()
    await new Promise(resolve => endpoint.close(resolve))
    await rm(dir, { recursive: true, force: true })
  }
})

test('Real model reports accurate local date, weekday, and time zone without Bash', { skip: !process.env.PI_TEST_MODEL, timeout: 60_000 }, async () => {
  const working = await fixture()
  try {
    const host = await working.start({ coding: false })
    await configureTestModel(host)
    const [workspace] = await json(host, '/workspaces')
    const profile = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'RealTimeNoBash',
        description: 'No bash profile for real model time check',
        instructions: 'Answer directly from the provided runtime context without calling tools.',
        skillIds: [],
        mcpServers: [],
        tools: ['read', 'ls'],
      },
    })
    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspace.id, profile: profile.id },
    })
    const timeZone = resolveHostTimeZone()
    const before = formatLocalIsoTimestamp(new Date(), timeZone)
    const prompt = 'Reply in one line containing the current local date (YYYY-MM-DD), English weekday, and IANA time zone.'
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { requestId: randomUUID(), text: prompt },
    })
    const frame = await eventUntil(
      host,
      session.id,
      snapshot => !snapshot.busy && (snapshot.failure || snapshot.messages.some(m => m.kind === 'assistant' && m.final)),
      'real model temporal answer',
    )
    const after = formatLocalIsoTimestamp(new Date(), timeZone)
    assert.equal(frame.failure, undefined)
    assert.equal(frame.messages.filter(m => m.kind === 'tool').length, 0)
    const userMsg = frame.messages.find(m => m.kind === 'user')
    assert.equal(userMsg?.text, prompt)
    assert.equal(userMsg?.text.includes('<runtime_context>'), false)
    const reply = frame.messages.findLast(m => m.kind === 'assistant')?.text ?? ''
    const validDates = new Set([before.iso.slice(0, 10), after.iso.slice(0, 10)])
    const validWeekdays = new Set([before.weekday, after.weekday])
    assert.ok([...validDates].some(date => reply.includes(date)), `Expected reply to include date (${[...validDates].join(' or ')}): ${reply}`)
    assert.ok([...validWeekdays].some(day => reply.includes(day)), `Expected reply to include weekday (${[...validWeekdays].join(' or ')}): ${reply}`)
    assert.ok(reply.includes(timeZone), `Expected reply to include time zone ${timeZone}: ${reply}`)
  } finally {
    await working.close()
  }
})
