import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import { AgentDoc, LiveDoc } from '@earendil-works/pi-durable'
import type { ConversationId, Cursor, EntryId, EntryRecord, Harness, LiveState, Storage, SubmissionRecord, Tx } from '@earendil-works/pi-durable'
import { STAGE_ROLES } from '../protocol/index.ts'
import type { ReplyUsage, RunOutcome, StageRole, TraceMemberSummary, TracePage, TraceRun, TraceStageUsage, TraceStep } from '../protocol/index.ts'
import { redactOutput, redactStructured, redactToolInput } from './redaction.ts'
import { hasAuxiliaryModels } from './auxiliary-models.ts'
import { artifactFrom } from './artifacts.ts'
import { delegationDetailsOf } from './delegation.ts'
import type { DelegationDetails } from './delegation.ts'
import { GuardrailEventEntry } from './guardrails.ts'
import { ToolApprovalEventEntry } from './tool-approval.ts'
import { ExternalAgentRunEntry, ExternalAgentStepEntry } from './external-agents/bridge.ts'
import { UserQuestionEventEntry } from './user-questions.ts'
import { StageEntry, StageRoutingDoc } from './orchestrator.ts'
import { AuxiliaryModelEntry, submissionOutcome, TraceAdmission } from './runs.ts'
import { TeamArtifactEntry, TeamRunEntry, TeamState } from './team.ts'

const pageSize = 25
const stepLimit = 250
const teamStepLimit = 500
const isoRunId = /^[0-9a-f-]{36}$/i

type Input = Extract<SubmissionRecord, { type: 'input' }>
type RunPageItem = { id: string; aliases?: string[] }

function windowOf<T extends RunPageItem>(runs: T[], requested?: string, before?: string) {
  const offset = before ? runs.findIndex(run => run.id === before) + 1 : 0
  const page = before && offset === 0 ? [] : runs.slice(offset, offset + pageSize)
  const selected = requested ? runs.find(run => run.id === requested || run.aliases?.includes(requested)) : page[0]
  return { page, selected, next: offset + page.length < runs.length ? page.at(-1)?.id : undefined }
}

function availableTokens(totalTokens: number | undefined) {
  return typeof totalTokens === 'number' && Number.isFinite(totalTokens) && totalTokens > 0 ? totalTokens : undefined
}

function timestamp(entry: EntryRecord | undefined) {
  return entry?.model?.[0]?.timestamp
}

function publicLabel(label: string) {
  return label.replace(/\p{Cc}/gu, '').slice(0, 160)
}

function metric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

export function modelUsage(message: Extract<NonNullable<EntryRecord['model']>[number], { role: 'assistant' }>): ReplyUsage {
  const usage: Partial<Record<'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'totalTokens', number>> | undefined = message.usage
  const input = metric(usage?.input)
  const output = metric(usage?.output)
  const cacheRead = metric(usage?.cacheRead)
  const cacheWrite = metric(usage?.cacheWrite)
  const totalTokens = typeof usage?.totalTokens === 'number' && Number.isFinite(usage.totalTokens)
    ? Math.max(0, usage.totalTokens)
    : input + output + cacheRead + cacheWrite
  return {
    provider: publicLabel(message.provider), model: publicLabel(message.model),
    totalTokens, input, output, cacheRead, cacheWrite,
  }
}

const detailLimit = 8000

function limitDetail(text: string) {
  return text.length > detailLimit ? text.slice(0, detailLimit) + '\n…' : text || undefined
}

function structuredDetail(value: object) {
  return limitDetail(redactStructured(value))
}

function recordedOutput(content: readonly { type: string; text?: string }[]) {
  return limitDetail(redactOutput(content.flatMap(part => part.type === 'text' && part.text ? [part.text] : []).join('\n')))
}

function modelOutput(content: Extract<NonNullable<EntryRecord['model']>[number], { role: 'assistant' }>['content']) {
  const text = recordedOutput(content)
  const calls = content.flatMap(part => part.type === 'toolCall' ? [publicLabel(part.name)] : [])
  if (!calls.length) return text
  const summary = 'Tool calls:\n' + calls.map(name => '- ' + name).join('\n')
  return limitDetail(text ? summary + '\n\n' + text : summary)
}

function recordedParams(message: { thinkingLevel?: string; providerThinkingLevel?: string }) {
  const { thinkingLevel, providerThinkingLevel } = message
  if (thinkingLevel === undefined && providerThinkingLevel === undefined) return
  return structuredDetail({ thinkingLevel, providerThinkingLevel })
}

async function entrySteps(
  tx: Tx,
  id: ConversationId,
  entries: readonly EntryRecord[],
  live?: Readonly<LiveState>,
  seat?: string,
  seen: Set<ConversationId> = new Set([id]),
  usedSeats: Set<string> = new Set(seat ? [seat] : []),
) {
  const steps: TraceStep[] = []
  const privateCode = hasAuxiliaryModels(await tx.doc(AgentDoc, id))
  const routing = await tx.doc(StageRoutingDoc, id)
  const routeChoices = ([
    ['plan', routing?.plan], ['execute', routing?.execute], ['verify', routing?.verify],
  ] as const).filter((entry): entry is readonly [StageRole, NonNullable<typeof entry[1]>] => entry[1] !== undefined)
  let currentStage: StageRole | undefined
  const stageOf = (provider?: string, model?: string) => {
    if (!provider || !model) return undefined
    const match = routeChoices.find(([, choice]) => choice.provider === provider && choice.modelId === model)
    if (match) return match[0]
    return routeChoices.length > 0 ? 'plan' : undefined
  }
  const toolCalls = new Map<string, TraceStep>()
  const appendDelegated = async (details: DelegationDetails, fallbackStatus: TraceStep['status']) => {
    const childId = details.conversationId as ConversationId
    if (seen.has(childId)) return
    seen.add(childId)
    const childSeat = publicLabel(details.role && details.role !== details.profileName
      ? `${details.profileName} · ${details.role}`
      : details.profileName)
    const childTask = (await tx.scanTasks({ conversationId: childId, kind: 'pi.generation', order: 'descending' }, 1)).items[0]
    const childEntries = await tx.scanEntries({ conversationId: childId, order: 'ascending' }, teamStepLimit)
    const extRunDatas = childEntries.items.flatMap(entry => ExternalAgentRunEntry.is(entry) && entry.data ? [entry.data] : [])
    const externalRunCompleted = extRunDatas.findLast(item => item.phase === 'completed')
    const externalRunStarted = extRunDatas.find(item => item.phase === 'started')
    const isExternal = Boolean(details.external || externalRunStarted || externalRunCompleted)
    const externalEngineId = details.engineId ?? externalRunCompleted?.engineId ?? externalRunStarted?.engineId
    const childLive = !isExternal && childTask && childTask.state.status !== 'terminal' ? await tx.doc(LiveDoc, childId) : undefined
    const response = childEntries.items.findLast(entry => entry.model?.some(message => message.role === 'assistant' && message.stopReason === 'stop'))
    const startedAt = externalRunStarted?.startedAt
      ?? externalRunCompleted?.startedAt
      ?? timestamp(childEntries.items.find(entry => entry.model?.some(message => message.role === 'user')))
      ?? childTask?.startedAt
    const endedAt = externalRunCompleted?.endedAt ?? childTask?.endedAt
    const durationMs = externalRunCompleted?.durationMs
      ?? (startedAt !== undefined && endedAt !== undefined && endedAt >= startedAt ? endedAt - startedAt : undefined)
    const status: TraceStep['status'] = isExternal
      ? (externalRunCompleted
        ? (externalRunCompleted.status === 'done'
          ? 'succeeded'
          : externalRunCompleted.status === 'aborted'
            ? 'stopped'
            : 'failed')
        : fallbackStatus)
      : childTask?.state.status === 'terminal'
        ? (childTask.state.outcome.status === 'aborted' ? 'stopped' : response ? 'succeeded' : 'failed')
        : childTask?.startedAt !== undefined ? 'running' : fallbackStatus
    let uniqueSeat = childSeat
    if (usedSeats.has(uniqueSeat)) {
      let index = 2
      while (usedSeats.has(publicLabel(`${childSeat} (#${index})`))) index += 1
      uniqueSeat = publicLabel(`${childSeat} (#${index})`)
    }
    usedSeats.add(uniqueSeat)
    steps.push({
      id: `subagent-${childId}`,
      kind: 'member',
      name: uniqueSeat,
      seat: uniqueSeat,
      status,
      at: startedAt,
      durationMs,
      ...(isExternal ? { external: true as const } : {}),
      ...(externalEngineId ? { engineId: externalEngineId } : {}),
    })
    steps.push(...await entrySteps(tx, childId, childEntries.items, childLive, uniqueSeat, seen, usedSeats))
  }
  for (const entry of entries) {
    if (StageEntry.is(entry) && entry.data) {
      const { stage, action, provider, model, modelId, summary, reason, plan, at } = entry.data
      currentStage = stage
      const planText = plan
        ? `Goal: ${plan.goal}\nSteps:\n${plan.steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}\nAcceptance:\n${plan.acceptance.map(item => `- ${item}`).join('\n')}`
        : undefined
      steps.push({
        id: `${id}-${entry.id}-stage`, kind: 'stage', name: action, stage, stageAction: action, status: 'succeeded',
        at, provider: publicLabel(provider), seat,
        params: structuredDetail({ stage, action, provider, model, modelId, ...(reason ? { reason } : {}) }),
        output: limitDetail([summary, reason ? `Reason: ${reason}` : '', planText].filter(Boolean).join('\n\n')),
      })
    }
    if (GuardrailEventEntry.is(entry) && entry.data) {
      const event = entry.data
      steps.push({
        id: `${id}-${entry.id}-guardrail`,
        kind: 'guardrail',
        name: publicLabel(event.ruleId),
        status: event.action === 'block' || event.action === 'tripwire' ? 'failed' : 'succeeded',
        at: event.at,
        seat,
        ruleId: publicLabel(event.ruleId),
        guardrailStage: event.stage,
        guardrailAction: event.action,
        guardrailSeverity: event.severity,
        params: structuredDetail({
          ruleId: event.ruleId,
          stage: event.stage,
          action: event.action,
          severity: event.severity,
          ...(event.toolName ? { toolName: event.toolName } : {}),
        }),
        output: limitDetail(event.detail ? `${event.summary}\n\n${event.detail}` : event.summary),
      })
    }
    if (UserQuestionEventEntry.is(entry) && entry.data) {
      const event = entry.data
      steps.push({
        id: `${id}-${entry.id}-uq-${event.event}`,
        kind: 'tool',
        name: `ask_user (${event.event})`,
        status: event.event === 'asked' ? 'starting'
          : event.event === 'answered' ? 'succeeded'
          : event.event === 'cancelled' ? 'stopped'
          : 'failed',
        at: event.at,
        durationMs: event.durationMs,
        seat,
        params: structuredDetail({
          questionId: event.questionId,
          event: event.event,
          questionCount: event.questionCount,
          ...(event.cancelledReason ? { cancelledReason: event.cancelledReason } : {}),
        }),
      })
    }
    if (ToolApprovalEventEntry.is(entry) && entry.data) {
      const event = entry.data
      steps.push({
        id: `${id}-${entry.id}-approval-${event.event}`,
        kind: 'guardrail',
        name: publicLabel(`tool-approval:${event.toolName}`),
        status: event.event === 'requested' ? 'starting'
          : event.event === 'approved' ? 'succeeded'
          : event.event === 'cancelled' ? 'stopped'
          : 'failed',
        at: event.at,
        durationMs: event.durationMs,
        seat,
        ruleId: 'tool-approval',
        guardrailStage: 'tool_input',
        guardrailAction: event.event === 'denied' || event.event === 'expired' || event.event === 'cancelled' ? 'block' : 'audit',
        guardrailSeverity: event.event === 'denied' || event.event === 'expired' ? 'warn' : 'info',
        params: structuredDetail({
          approvalId: event.approvalId,
          callId: event.callId,
          toolName: event.toolName,
          event: event.event,
          ...(event.decisionNote ? { decisionNote: event.decisionNote } : {}),
        }),
      })
    }
    if (ExternalAgentStepEntry.is(entry) && entry.data) {
      const extStep = entry.data
      if (extStep.kind === 'tool' || extStep.kind === 'file') {
        const existing = toolCalls.get(extStep.callId)
        const mappedStatus: TraceStep['status'] = extStep.status === 'running'
          ? 'running'
          : extStep.status === 'error'
            ? 'failed'
            : 'succeeded'
        if (existing) {
          existing.status = mappedStatus
          if (extStep.durationMs !== undefined) existing.durationMs = extStep.durationMs
          if (extStep.output) existing.output = limitDetail(redactOutput(extStep.output))
        } else {
          const step: TraceStep = {
            id: `${id}-${entry.id}-ext-tool`,
            kind: 'tool',
            name: publicLabel(extStep.name),
            status: mappedStatus,
            external: true,
            at: extStep.at,
            durationMs: extStep.durationMs,
            seat,
            input: extStep.input ? limitDetail(redactOutput(extStep.input)) : extStep.summary ? limitDetail(extStep.summary) : undefined,
            output: extStep.output ? limitDetail(redactOutput(extStep.output)) : undefined,
          }
          toolCalls.set(extStep.callId, step)
          steps.push(step)
        }
      }
      continue
    }
    if (ExternalAgentRunEntry.is(entry) && entry.data) {
      const extRun = entry.data
      if (extRun.phase === 'completed') {
        const totalTokens = availableTokens(extRun.usage?.totalTokens)
        const inputTokens = availableTokens(extRun.usage?.inputTokens)
        const outputTokens = availableTokens(extRun.usage?.outputTokens)
        steps.push({
          id: `${id}-${entry.id}-ext-run`,
          kind: 'model',
          name: publicLabel(extRun.model || extRun.engineName),
          provider: publicLabel(`external:${extRun.engineId}`),
          status: extRun.status === 'done' ? 'succeeded' : extRun.status === 'aborted' ? 'stopped' : 'failed',
          external: true,
          engineId: extRun.engineId,
          at: extRun.startedAt,
          durationMs: extRun.durationMs,
          totalTokens,
          inputTokens,
          outputTokens,
          seat,
          params: structuredDetail({
            engineId: extRun.engineId,
            permissionMode: extRun.permissionMode,
            command: extRun.commandPreview,
            ...(extRun.externalSessionId ? { externalSessionId: extRun.externalSessionId } : {}),
            ...(extRun.exitCode !== undefined && extRun.exitCode !== null ? { exitCode: extRun.exitCode } : {}),
            ...(extRun.usage?.costUsd !== undefined ? { costUsd: extRun.usage.costUsd } : {}),
          }),
          output: limitDetail(redactOutput(extRun.outputPreview || extRun.error || '')),
        })
      }
      continue
    }
    if (AuxiliaryModelEntry.is(entry) && entry.data) {
      const { kind, provider, model, at, durationMs, status, totalTokens, cost, billed } = entry.data
      steps.push({ id: `${id}-${entry.id}-auxiliary`, kind: 'model', name: publicLabel(model), provider: publicLabel(provider),
        at, durationMs, status, totalTokens, seat,
        params: kind === 'image' ? 'Image generation' : 'Decision model',
        output: cost === undefined ? undefined : `${billed ? 'Provider-reported cost' : 'Catalog estimate'} · USD ${cost}` })
    }
    for (const [index, message] of (entry.model ?? []).entries()) {
      const stepId = `${id}-${entry.id}-${index}`
      if (message.role === 'assistant') {
        const usage = modelUsage(message)
        const inferred = stageOf(message.provider, message.model)
        const stage = currentStage ?? inferred
        if (currentStage === undefined && inferred !== undefined) currentStage = inferred
        steps.push({ id: stepId, kind: 'model', name: usage.model, provider: usage.provider,
          status: message.stopReason === 'error' ? 'failed' : message.stopReason === 'aborted' ? 'stopped' : 'succeeded',
          at: message.timestamp, durationMs: message.durationMs,
          totalTokens: availableTokens(usage.totalTokens),
          inputTokens: availableTokens(usage.input),
          outputTokens: availableTokens(usage.output),
          seat, stage, params: recordedParams(message), output: modelOutput(message.content) })
        for (const part of message.content) {
          if (part.type !== 'toolCall') continue
          const step: TraceStep = { id: `${stepId}-tool-${toolCalls.size}`, kind: 'tool', name: publicLabel(part.name), status: 'unknown', seat, stage,
            input: limitDetail(redactToolInput(part.name, part.arguments, privateCode)) }
          toolCalls.set(part.id, step)
          steps.push(step)
        }
      } else if (message.role === 'toolResult') {
        const metadata = {
          at: message.durationMs === undefined ? message.timestamp : message.timestamp - message.durationMs,
          durationMs: message.durationMs,
          status: message.isError ? 'failed' : 'succeeded',
          artifactId: artifactFrom(entry) ? entry.id : undefined,
          output: recordedOutput(message.content),
        } as const
        const slot = toolCalls.get(message.toolCallId)
        if (slot) Object.assign(slot, metadata)
        else steps.push({ id: stepId, kind: 'tool', name: publicLabel(message.toolName), seat, stage: currentStage, ...metadata })
        const delegated = delegationDetailsOf((message as { details?: unknown }).details)
        if (delegated) await appendDelegated(delegated, metadata.status)
        for (const [childIndex, child] of (message.nestedCalls?.calls ?? []).entries()) {
          steps.push({ id: `${stepId}-nested-${childIndex}`, kind: 'tool', name: publicLabel(child.name), seat,
            status: child.status === 'ok' ? 'succeeded' : child.status === 'error' ? 'failed' : 'unknown', durationMs: child.durationMs })
        }
      }
    }
  }
  for (const slot of [...(live?.tools ?? []), ...(live?.nestedTools ?? [])]) {
    if (slot.status === 'done') continue
    const step = toolCalls.get(slot.callId)
    const status = slot.status === 'pending' ? 'starting' : 'running'
    if (step) step.status = status
    else steps.push({ id: `${id}-live-tool-${steps.length}`, kind: 'tool', name: publicLabel(slot.name), status, seat })
    const delegated = delegationDetailsOf((slot as { details?: unknown }).details)
    if (delegated) await appendDelegated(delegated, status)
  }
  const generation = live?.generation
  if (live?.run && generation && !live.tools?.length) {
    const task = await tx.task(live.run.taskId)
    const message = generation.message
    steps.push({ id: `${id}-live-model`, kind: 'model', name: message?.model ? publicLabel(message.model) : 'Model request',
      provider: message?.provider ? publicLabel(message.provider) : undefined, status: generation.retry ? 'starting' : 'running',
      attempt: generation.attempt, at: message?.timestamp ?? task?.startedAt, seat, stage: currentStage })
  }
  return steps
}

function summarizeMembers(steps: TraceStep[], truncatedSeats?: ReadonlySet<string>): TraceMemberSummary[] {
  const headers = steps.filter(step => step.kind === 'member' && step.seat)
  if (!headers.length) return []
  const bySeat = new Map<string, TraceMemberSummary>()
  for (const header of headers) {
    const seat = header.seat!
    if (bySeat.has(seat)) continue
    const scoped = steps.filter(step => step.seat === seat && step.kind !== 'member')
    const modelSteps = scoped.filter(step => step.kind === 'model')
    const toolSteps = scoped.filter(step => step.kind === 'tool')
    const failedSteps = scoped.filter(step => step.status === 'failed').length
    const totalTokens = scoped.reduce((sum, step) => sum + (step.totalTokens ?? 0), 0)
    const inputTokens = scoped.reduce((sum, step) => sum + (step.inputTokens ?? 0), 0)
    const outputTokens = scoped.reduce((sum, step) => sum + (step.outputTokens ?? 0), 0)
    const timed = scoped.map(step => step.at).filter((at): at is number => at !== undefined)
    const startedAt = header.at ?? (timed.length ? Math.min(...timed) : undefined)
    const endedAt = header.durationMs !== undefined && startedAt !== undefined
      ? startedAt + header.durationMs
      : undefined
    bySeat.set(seat, {
      seat,
      kind: seat === 'Team leader' ? 'leader' : 'member',
      status: header.status,
      ...(header.external ? { external: true as const } : {}),
      ...(header.engineId ? { engineId: header.engineId } : {}),
      steps: scoped.length,
      modelSteps: modelSteps.length,
      toolSteps: toolSteps.length,
      failedSteps,
      totalTokens: availableTokens(totalTokens),
      inputTokens: availableTokens(inputTokens),
      outputTokens: availableTokens(outputTokens),
      durationMs: header.durationMs,
      startedAt,
      endedAt,
      ...(truncatedSeats?.has(seat) ? { truncated: true } : {}),
    })
  }
  return [...bySeat.values()]
}

function summarize(run: TraceRun, steps: TraceStep[], truncated: boolean, truncatedSeats?: ReadonlySet<string>): NonNullable<TracePage['selected']> {
  const tokens = steps.reduce((total, step) => total + (step.totalTokens ?? 0), 0)
  const inputTokens = steps.reduce((total, step) => total + (step.inputTokens ?? 0), 0)
  const outputTokens = steps.reduce((total, step) => total + (step.outputTokens ?? 0), 0)
  const grouped = new Map<StageRole, TraceStageUsage>()
  for (const step of steps) {
    if (!step.stage) continue
    let item = grouped.get(step.stage)
    if (!item) {
      item = { stage: step.stage, steps: 0 }
      grouped.set(step.stage, item)
    }
    if (step.kind !== 'model') continue
    item.steps += 1
    item.provider ??= step.provider
    item.model ??= step.name
    if (step.totalTokens !== undefined) item.totalTokens = (item.totalTokens ?? 0) + step.totalTokens
    if (step.inputTokens !== undefined) item.inputTokens = (item.inputTokens ?? 0) + step.inputTokens
    if (step.outputTokens !== undefined) item.outputTokens = (item.outputTokens ?? 0) + step.outputTokens
  }
  const stageUsage = STAGE_ROLES.flatMap(role => {
    const item = grouped.get(role)
    return item ? [item] : []
  })
  const members = summarizeMembers(steps, truncatedSeats)
  const limit = members.length || run.source === 'team' ? teamStepLimit : stepLimit
  return {
    run,
    steps: steps.slice(0, limit),
    ...(members.length ? { members } : {}),
    totalTokens: availableTokens(tokens),
    inputTokens: availableTokens(inputTokens),
    outputTokens: availableTokens(outputTokens),
    ...(stageUsage.length ? { stageUsage } : {}),
    truncated: truncated || steps.length > limit || undefined,
  }
}

function inputKey(input: Input) {
  return input.requestId && isoRunId.test(input.requestId) ? input.requestId : `input-${input.id}`
}

export async function conversationTrace(harness: Harness, storage: Storage, id: ConversationId, requested?: string, before?: string): Promise<TracePage> {
  const inputs: Input[] = []
  let cursor: Cursor | undefined
  do {
    const page = await storage.scanSubmissions({ conversationId: id, order: 'ascending' }, 250, cursor, ctx)
    inputs.push(...page.items.filter((item): item is Input => item.type === 'input'))
    cursor = page.next
  } while (cursor)
  if (!inputs.length) return { runs: [] }

  const projection = await harness.commit(async tx => {
    const live = await tx.doc(LiveDoc, id)
    const groups = new Map<string, Input[]>()
    for (const original of inputs) {
      // Re-read live receipts that may have settled after the SQLite scan.
      const input = original.status === 'queued' || original.status === 'placed' ? await tx.submission(original.id) : original
      if (input?.type !== 'input') continue
      const key = input.status === 'done' ? `answer-${input.answer}`
        : live.run?.inputs.includes(input.id) ? 'live'
          : live.runFailure?.inputs.includes(input.id) ? 'failure' : inputKey(input)
      const group = groups.get(key)
      if (group) group.push(input)
      else groups.set(key, [input])
    }

    const runs = Array.from(groups, ([key, siblings], index) => ({
      number: index + 1,
      id: inputKey(siblings[0]), aliases: siblings.map(inputKey), input: siblings[0], count: siblings.length,
      first: key === 'live' ? live.run?.first ?? siblings[0].entry
        : key === 'failure' ? live.runFailure?.first ?? siblings[0].entry : siblings[0].entry,
      live: key === 'live',
    })).reverse()
    const selection = windowOf(runs, requested, before)
    const list = await Promise.all(selection.page.map(async item => ({ item, outcome: await submissionOutcome(tx, item.input, live) })))
    const selected = selection.selected
    if (!selected) return { list, next: selection.next }
    const summary = list.find(({ item }) => item === selected) ??
      { item: selected, outcome: await submissionOutcome(tx, selected.input, live) }
    const isLive = selected.live || (summary.outcome.answerCommitted === true && summary.outcome.status === 'running')
    const nextEntry = runs.reduce<EntryId | undefined>((next, run) =>
      run.first !== undefined && selected.first !== undefined && run.first > selected.first &&
      (next === undefined || run.first < next) ? run.first : next, undefined)
    const answer = selected.input.answer === undefined ? undefined : await tx.entry(selected.input.answer)
    const last = answer?.model?.some(message => message.role === 'assistant' && message.stopReason === 'toolUse')
      ? (nextEntry === undefined ? undefined : (nextEntry - 1) as EntryId)
      : selected.input.answer ?? (nextEntry === undefined ? undefined : (nextEntry - 1) as EntryId)
    const entries = selected.first === undefined ? undefined : await tx.scanEntries({
      conversationId: id, order: 'ascending', minEntryId: selected.first, maxEntryId: last,
    }, stepLimit)
    const steps = await entrySteps(tx, id, entries?.items ?? [], isLive ? live : undefined)
    return { list, next: selection.next, detail: { summary, steps, truncated: Boolean(entries?.next) } }
  }, ctx)

  async function runOf({ item, outcome }: typeof projection.list[number]): Promise<TraceRun> {
    const admission = item.input.requestId ? await harness.snapshot(TraceAdmission, id, item.input.requestId, ctx) : undefined
    const acceptedAt = admission?.acceptedAt
    return { ...outcome, number: item.number, id: item.id, source: admission?.source ?? 'chat', acceptedAt,
      inputs: item.count > 1 ? item.count : undefined }
  }

  const runs = await Promise.all(projection.list.map(runOf))
  const detail = projection.detail
  const selected = detail
    ? summarize(runs.find(run => run.id === detail.summary.item.id) ?? await runOf(detail.summary), detail.steps, detail.truncated)
    : undefined
  return { runs, selected, next: projection.next }
}

export async function teamTrace(harness: Harness, id: ConversationId, requested?: string, before?: string): Promise<TracePage> {
  return harness.commit(async tx => {
    const config = (await tx.doc(TeamState, id)).team
    const markers: { entry: EntryRecord; data: NonNullable<ReturnType<typeof teamMarker>> }[] = []
    let cursor: Cursor | undefined
    do {
      const page = await tx.scanEntries({ conversationId: id, order: 'ascending' }, 250, cursor)
      for (const entry of page.items) {
        const data = teamMarker(entry)
        if (data) markers.push({ entry, data })
      }
      cursor = page.next
    } while (cursor)
    const work = markers.filter(marker => marker.data.status === 'working')
    const runs = work.map(({ entry, data }, index) => {
      const next = work[index + 1]?.entry.id
      const last = next === undefined ? undefined : (next - 1) as EntryId
      const end = markers.find(marker => marker.data.status !== 'working' &&
        (data.requestId && marker.data.requestId ? data.requestId === marker.data.requestId :
          marker.entry.id > entry.id && (last === undefined || marker.entry.id <= last)))
      return { id: data.requestId && isoRunId.test(data.requestId) ? data.requestId : `team-${entry.id}`, data, end,
        number: index + 1, first: entry.id, last: end?.entry.id ?? last }
    }).reverse()

    const page = windowOf(runs, requested, before)
    async function describe(item: typeof runs[number]) {
      const taskId = item.data.taskId ?? item.end?.entry.byTaskId
      const task = taskId === undefined ? undefined : await tx.task(taskId)
      const outcome = task?.state.status === 'terminal' ? task.state.outcome.status : undefined
      const state = item.end?.data.status
      const status: RunOutcome['status'] = state === 'finished' && (!task || outcome === 'completed') ? 'succeeded'
        : state === 'aborted' || outcome === 'aborted' ? 'stopped' : state === 'failed' || (outcome && outcome !== 'completed') ? 'failed'
          : task ? (task.startedAt === undefined ? 'starting' : 'running') : 'unknown'
      const run: TraceRun = { number: item.number, id: item.id, source: 'team', status, acceptedAt: item.data.at, startedAt: task?.startedAt,
        endedAt: task?.endedAt ?? item.end?.data.at,
        reason: status === 'failed' ? (state === 'failed' ? 'no-answer' : 'runtime-failed') : undefined }
      return run
    }

    const summaries = await Promise.all(page.page.map(describe))
    if (!page.selected) return { runs: summaries, next: page.next }
    const selected = page.selected
    const run = summaries.find(item => item.id === selected.id) ?? await describe(selected)
    const taskId = selected.data.taskId ?? selected.end?.entry.byTaskId
    const parent = await tx.scanEntries({
      conversationId: id, order: 'ascending', minEntryId: selected.first, maxEntryId: selected.last,
    }, stepLimit)
    const handoffs: TraceStep[] = parent.items.flatMap(entry => TeamArtifactEntry.is(entry) ? [{
      id: `handoff-${entry.id}`, kind: 'handoff', name: publicLabel(entry.data.label), seat: publicLabel(entry.data.role),
      status: entry.data.failed ? 'failed' : 'succeeded', artifactId: entry.data.failed ? undefined : entry.id,
      upstream: entry.data.upstream?.map(publicLabel), at: entry.data.at,
    }] : [])

    const children = taskId === undefined ? [] : (await tx.scanConversations({ ownerTaskId: taskId, order: 'ascending' }, 20)).items
    const steps: TraceStep[] = []
    const truncatedSeats = new Set<string>()
    const usedSeats = new Set<string>()
    const seen = new Set<ConversationId>([id])
    let truncated = Boolean(parent.next)
    for (const [index, child] of children.entries()) {
      const role = index === 0 ? 'Team leader' : config?.members[index - 1]?.role
      if (!role) continue
      const seat = publicLabel(role)
      usedSeats.add(seat)
      seen.add(child.id)
      const task = (await tx.scanTasks({ conversationId: child.id, kind: 'pi.generation', order: 'descending' }, 1)).items[0]
      const entries = await tx.scanEntries({ conversationId: child.id, order: 'ascending' }, teamStepLimit)
      const extRunDatas = entries.items.flatMap(entry => ExternalAgentRunEntry.is(entry) && entry.data ? [entry.data] : [])
      const extCompleted = extRunDatas.findLast(item => item.phase === 'completed')
      const extStarted = extRunDatas.find(item => item.phase === 'started')
      const isExternal = Boolean(extStarted || extCompleted)
      const extEngineId = extCompleted?.engineId ?? extStarted?.engineId
      const childLive = !isExternal && task && task.state.status !== 'terminal' ? await tx.doc(LiveDoc, child.id) : undefined
      const handoff = handoffs.find(item => item.seat === seat)
      const response = entries.items.findLast(entry => entry.model?.some(message => message.role === 'assistant' && message.stopReason === 'stop'))
      const startedAt = extStarted?.startedAt
        ?? extCompleted?.startedAt
        ?? timestamp(entries.items.find(entry => entry.model?.some(message => message.role === 'user')))
        ?? task?.startedAt
      const endedAt = extCompleted?.endedAt ?? task?.endedAt
      const durationMs = extCompleted?.durationMs
        ?? (startedAt !== undefined && endedAt !== undefined && endedAt >= startedAt ? endedAt - startedAt : undefined)
      const status = handoff?.status ?? (isExternal
        ? (extCompleted
          ? (extCompleted.status === 'done' ? 'succeeded' : extCompleted.status === 'aborted' ? 'stopped' : 'failed')
          : run.status === 'running' ? 'running' : 'stopped')
        : index === 0 && run.status === 'succeeded' ? 'succeeded'
          : task?.state.status === 'terminal' ? (task.state.outcome.status === 'aborted' ? 'stopped' : response ? 'succeeded' : 'failed')
            : task?.startedAt !== undefined ? 'running' : run.status === 'running' ? 'starting' : 'unknown')
      steps.push({
        id: `member-${child.id}`,
        kind: 'member',
        name: seat,
        seat,
        status,
        at: startedAt,
        durationMs,
        ...(isExternal ? { external: true as const } : {}),
        ...(extEngineId ? { engineId: extEngineId } : {}),
      })
      steps.push(...await entrySteps(tx, child.id, entries.items, childLive, seat, seen, usedSeats))
      if (entries.next) {
        truncated = true
        truncatedSeats.add(seat)
      }
    }
    const ordered = [...steps, ...handoffs].sort((left, right) => (left.at ?? Infinity) - (right.at ?? Infinity))
    return { runs: summaries, next: page.next, selected: summarize(run, ordered, truncated, truncatedSeats) }
  }, ctx)
}

function teamMarker(entry: EntryRecord) {
  return TeamRunEntry.is(entry) ? entry.data : undefined
}

export function exportTrace(sessionId: number, selected: NonNullable<TracePage['selected']>, format: 'json' | 'jsonl'): string {
  const exportedAt = new Date().toISOString()
  const header = {
    schemaVersion: 1,
    type: 'trace.run',
    exportedAt,
    sessionId,
    run: selected.run,
    summary: {
      steps: selected.steps.length,
      guardrailEvents: selected.steps.filter(step => step.kind === 'guardrail').length,
      totalTokens: selected.totalTokens,
      inputTokens: selected.inputTokens,
      outputTokens: selected.outputTokens,
      truncated: selected.truncated ?? false,
    },
  }
  if (format === 'json') {
    return JSON.stringify({ ...header, steps: selected.steps }, null, 2) + '\n'
  }
  const lines = [
    JSON.stringify(header),
    ...selected.steps.map((step, index) => JSON.stringify({
      schemaVersion: 1,
      type: 'trace.step',
      sessionId,
      runId: selected.run.id,
      index: index + 1,
      step,
    })),
  ]
  return lines.join('\n') + '\n'
}
