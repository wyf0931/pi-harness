import { AssistantEntry, UserEntry, defineDoc, defineEntry, defineExtension, defineTask } from '@earendil-works/pi-durable'
import type { ConversationId, ModelRef, TaskId, Tx } from '@earendil-works/pi-durable'
import { parseExternalEngineId } from '../protocol/index.ts'
import type { AgentProfile, ChatUpload, CommandRun, StageModelChoice, TeamBudget, TeamMember, TeamMode } from '../protocol/index.ts'
import { projectSessionUsage } from './project.ts'
import { runChildConversation } from './delegation.ts'
import type { ChildConversationSetup, ExternalDelegationBridge } from './delegation.ts'
import { appendRuntimeContext, buildRuntimeContextBlock } from './runtime-context.ts'
import type { RuntimeClock } from './runtime-context.ts'
import { BusyInputEntry, ChatUploadEntry } from './runs.ts'

export type TeamConfiguration = {
  id: string
  name: string
  workflow: string
  mode: TeamMode
  leader: AgentProfile
  members: (TeamMember & { profile: AgentProfile })[]
  budget?: TeamBudget
}
type Artifact = { label: string; role: string; text: string; failed: boolean; upstream?: string[]; at?: number }
export const TeamArtifactEntry = defineEntry<Artifact>('app.team-artifact')
export const TeamRunEntry = defineEntry<{
  status: 'working' | 'finished' | 'failed' | 'aborted'
  requestId?: string
  taskId?: TaskId
  at?: number
  startedAt?: number
  budgetExceededReason?: string
}>('app.team-run')

export const TeamState = defineDoc<{
  team?: TeamConfiguration
  requests: string[]
  active?: {
    requestId: string
    recorded: number[]
    startedAt?: number
    budgetExceededReason?: string
    delegationTaskIds?: number[]
    leaderConversationId?: ConversationId
    pendingSteers?: string[]
  }
}>({
  kind: 'app.team', scope: 'conversation', version: 1, history: 'latest',
  fork: 'initial', checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 20, initial: () => ({ requests: [] }),
})

export function normalizeTeamBudget(budget?: TeamBudget): TeamBudget | undefined {
  if (!budget) return undefined
  const maxTotalTokens = typeof budget.maxTotalTokens === 'number' && Number.isFinite(budget.maxTotalTokens) && budget.maxTotalTokens > 0
    ? Math.floor(budget.maxTotalTokens)
    : undefined
  const maxDurationMs = typeof budget.maxDurationMs === 'number' && Number.isFinite(budget.maxDurationMs) && budget.maxDurationMs > 0
    ? Math.floor(budget.maxDurationMs)
    : undefined
  const maxDelegations = typeof budget.maxDelegations === 'number' && Number.isFinite(budget.maxDelegations) && budget.maxDelegations > 0
    ? Math.floor(budget.maxDelegations)
    : undefined
  const maxChildTurns = typeof budget.maxChildTurns === 'number' && Number.isFinite(budget.maxChildTurns) && budget.maxChildTurns > 0
    ? Math.floor(budget.maxChildTurns)
    : undefined
  if (maxTotalTokens === undefined && maxDurationMs === undefined && maxDelegations === undefined && maxChildTurns === undefined) return undefined
  return {
    ...(maxTotalTokens !== undefined ? { maxTotalTokens } : {}),
    ...(maxDurationMs !== undefined ? { maxDurationMs } : {}),
    ...(maxDelegations !== undefined ? { maxDelegations } : {}),
    ...(maxChildTurns !== undefined ? { maxChildTurns } : {}),
  }
}

export function formatTeamBudgetDuration(ms: number): string {
  const safe = Math.max(0, Math.round(ms))
  if (safe < 60_000) return `${Math.max(1, Math.round(safe / 1000))}s`
  const minutes = Math.floor(safe / 60_000)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rem = minutes % 60
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`
}

export function evaluateTeamBudget(budget: TeamBudget | undefined, elapsedMs: number, totalTokens: number, delegations = 0): string | undefined {
  const normalized = normalizeTeamBudget(budget)
  if (!normalized) return undefined
  if (normalized.maxDurationMs !== undefined && elapsedMs >= normalized.maxDurationMs) {
    return `Duration budget reached (${formatTeamBudgetDuration(elapsedMs)} / ${formatTeamBudgetDuration(normalized.maxDurationMs)})`
  }
  if (normalized.maxTotalTokens !== undefined && totalTokens >= normalized.maxTotalTokens) {
    return `Total token budget reached (${totalTokens.toLocaleString('en-US')} / ${normalized.maxTotalTokens.toLocaleString('en-US')} tokens)`
  }
  if (normalized.maxDelegations !== undefined && delegations >= normalized.maxDelegations) {
    return `Delegation budget reached (${delegations} / ${normalized.maxDelegations} delegations)`
  }
  return undefined
}

export function summarizeTeamBudget(budget?: TeamBudget): string | undefined {
  const normalized = normalizeTeamBudget(budget)
  if (!normalized) return undefined
  const parts: string[] = []
  if (normalized.maxDurationMs !== undefined) parts.push(`max duration ${formatTeamBudgetDuration(normalized.maxDurationMs)}`)
  if (normalized.maxTotalTokens !== undefined) parts.push(`max total tokens ${normalized.maxTotalTokens.toLocaleString('en-US')}`)
  if (normalized.maxDelegations !== undefined) parts.push(`max ${normalized.maxDelegations} delegations`)
  if (normalized.maxChildTurns !== undefined) parts.push(`max ${normalized.maxChildTurns} turns/worker`)
  return parts.join(', ')
}

export function teamBudgetSoftLandingMessage(reason: string): string {
  return `Team budget exhausted: ${reason}. Stop starting new delegations or iterations. Based on the evidence and artifacts already produced, synthesize the final answer immediately with: (1) completed deliverables and file paths, (2) unmet items and known gaps, (3) honest unverified conditions, and (4) concrete next-step options for the user.`
}

function firstMeaningfulLine(block: string): string | undefined {
  return block
    .replace(/<runtime_context>[\s\S]*?<\/runtime_context>/gi, '')
    .split('\n')
    .map(line => line.trim())
    .find(line => line.length > 0 && !/^(Context from parent|User request|Assigned task|Recent conversation|Configured workflow|Authorized team roster|Live user updates|Hub-and-Spoke)/i.test(line))
}

/**
 * Extract the active user request / assigned task / latest live steer for TeamProgressTree,
 * never showing stale `Recent conversation:` lines from earlier turns (#205).
 */
export function extractTeamTaskSummary(userTexts: readonly string[]): string | undefined {
  for (let i = userTexts.length - 1; i >= 0; i--) {
    const text = userTexts[i]
    const steerMatch = /\[User live update while team is running\]\s*\n+([\s\S]+)/i.exec(text)
    if (steerMatch) {
      const line = firstMeaningfulLine(steerMatch[1])
      if (line) return line
    }
  }
  const initial = userTexts[0]
  if (!initial) return undefined
  const cleaned = initial.replace(/<runtime_context>[\s\S]*?<\/runtime_context>/gi, '')
  const userReqMatch = /(?:^|\n)User request:\s*\n([\s\S]+?)(?:\n\n(?:Configured workflow:|Live user updates|Your role:|Authorized team roster|Hub-and-Spoke)|$)/i.exec(cleaned)
  if (userReqMatch) {
    const line = firstMeaningfulLine(userReqMatch[1])
    if (line) return line
  }
  const assignedMatch = /(?:^|\n)Assigned task:\s*\n([\s\S]+?)(?:\n\nReturn your result|$)/i.exec(cleaned)
  if (assignedMatch) {
    const line = firstMeaningfulLine(assignedMatch[1])
    if (line) return line
  }
  return firstMeaningfulLine(cleaned)
}

type TeamTaskInput = { requestId: string; prompt: string; recent: string; model?: ModelRef }
type TeamCheckpoint = { phase: 'start' } | { phase: 'run'; leader: ConversationId; members: ConversationId[] }
const maxArtifact = 6_000
const pointerHint = 'Full deliverable is attached to the parent chat or saved in the workspace; read referenced file paths instead of relying on excerpts.'

function handoffText(artifact: Artifact) {
  const text = artifact.text.length > maxArtifact
    ? `${artifact.text.slice(0, maxArtifact)}\n[Excerpt: ${artifact.text.length} chars total. ${pointerHint}]`
    : artifact.text
  return `${artifact.role} · ${artifact.label}${artifact.failed ? ' (failed)' : ''}\n${text}`
}

function buildOrchestratorRoster(members: TeamConfiguration['members']) {
  return members.map(member => {
    const extId = parseExternalEngineId(member.profile.id)
    const tag = extId ? ` [External CLI · ${extId}]` : ''
    return [
      `- **${member.role}** — agent: \`${member.profile.name}\` (id: \`${member.profile.id}\`)${tag}`,
      `  - Deliverable: ${member.artifact}`,
      member.handoff ? `  - Handoff / focus: ${member.handoff}` : '',
    ].filter(Boolean).join('\n')
  }).join('\n')
}

export function teamWorkflow(
  configureChild: ChildConversationSetup,
  clock?: RuntimeClock,
  resolveProfileModel?: (profile: AgentProfile) => Promise<StageModelChoice | null>,
  onRunSettled?: (conversationId: ConversationId) => void,
  externalBridge?: ExternalDelegationBridge,
) {
  const task = defineTask<TeamTaskInput, TeamCheckpoint, null>({
    name: 'app.team-workflow',
    version: 1,
    initial: () => ({ phase: 'start' }),
    phases: {
      start: async (work, runtime, context) => {
        const config = (await runtime.snapshot(TeamState, work.conversationId, context))?.team
        if (!config) throw new Error('Team configuration missing')
        const leaderResolvedModel = resolveProfileModel ? await resolveProfileModel(config.leader) : undefined
        const memberResolvedModels = resolveProfileModel
          ? await Promise.all(config.members.map(member => resolveProfileModel(member.profile)))
          : config.members.map(() => undefined)
        await runtime.commit(async tx => {
          const owner = { kind: 'task', taskId: runtime.taskId } as const
          const normalizedBudget = normalizeTeamBudget(config.budget)
          const maxChildTurns = normalizedBudget?.maxChildTurns
          const leader = await tx.createConversation({ ownership: owner })
          const activeState = await tx.doc(TeamState, work.conversationId)
          if (activeState.active?.requestId === work.input.requestId) {
            activeState.active.leaderConversationId = leader.id
          }
          if (config.mode === 'orchestrator') {
            await configureChild(tx, work.conversationId, leader.id, config.leader, work.input.model, 'Team leader', 'team', {
              allowAskUser: true,
              allowSubagents: true,
              allowAgentAdmin: false,
              teamLeader: true,
              allowedProfiles: config.members.map(member => member.profile.id),
              ...(maxChildTurns !== undefined ? { maxChildTurns } : {}),
              resolvedModel: leaderResolvedModel,
            })
            return { status: 'running', checkpoint: { phase: 'run', leader: leader.id, members: [] } }
          }
          await configureChild(tx, work.conversationId, leader.id, config.leader, work.input.model, 'Team leader', 'team', {
            allowAskUser: false,
            allowSubagents: false,
            allowAgentAdmin: false,
            resolvedModel: leaderResolvedModel,
          })
          const members: ConversationId[] = []
          for (const [index, member] of config.members.entries()) {
            const child = await tx.createConversation({ ownership: owner })
            const extEngineId = parseExternalEngineId(member.profile.id)
            if (extEngineId && externalBridge) {
              await externalBridge.configureExternalChild(
                tx,
                work.conversationId,
                child.id,
                extEngineId,
                member.profile.name,
                member.role,
              )
            } else {
              await configureChild(tx, work.conversationId, child.id, member.profile, work.input.model, member.role, 'team', {
                allowAskUser: false,
                allowSubagents: false,
                allowAgentAdmin: false,
                ...(maxChildTurns !== undefined ? { maxChildTurns } : {}),
                resolvedModel: memberResolvedModels[index],
              })
            }
            members.push(child.id)
          }
          return { status: 'running', checkpoint: { phase: 'run', leader: leader.id, members } }
        }, context)
      },
      run: async (work, runtime, context) => {
        const config = (await runtime.snapshot(TeamState, work.conversationId, context))?.team
        if (!config) throw new Error('Team configuration missing')
        const children = work.state.checkpoint
        const brief = [
          work.input.recent && `Recent conversation:\n${work.input.recent}`,
          `User request:\n${work.input.prompt}`,
          config.workflow && `Configured workflow:\n${config.workflow}`,
        ].filter(Boolean).join('\n\n')

        async function delegate(childId: ConversationId, index: string, content: string) {
          const result = await runChildConversation(
            {
              conversation: (id, ctx) => runtime.conversation(id, ctx),
              readAnswer: async (id, answerId, ctx) => {
                const childContext = await runtime.context(id, ctx, { at: answerId })
                const answer = childContext.messages.findLast(message => message.role === 'assistant')
                return answer?.role === 'assistant' ? answer : undefined
              },
              signal: runtime.signal,
            },
            childId,
            `team:${work.input.requestId}:${index}`,
            content,
            context,
            clock,
          )
          return result.answer
        }

        async function readPendingSteers(consume = false): Promise<string[]> {
          if (!consume) {
            const snapshot = await runtime.snapshot(TeamState, work.conversationId, context)
            return snapshot?.active?.requestId === work.input.requestId ? [...(snapshot.active.pendingSteers ?? [])] : []
          }
          let drained: string[] = []
          await runtime.commit(async tx => {
            const state = await tx.doc(TeamState, work.conversationId)
            if (state.active?.requestId !== work.input.requestId) return
            drained = [...(state.active.pendingSteers ?? [])]
            if (drained.length) state.active.pendingSteers = []
          }, context)
          return drained
        }

        function formatLiveUpdates(updates: string[]): string {
          if (!updates.length) return ''
          return `Live user updates received while the team was running (prioritize these over earlier assumptions):\n${updates.map((u, i) => `${i + 1}. ${u}`).join('\n')}`
        }

        async function memberResult(member: TeamConfiguration['members'][number], index: number, previous: Artifact[]) {
          const handoffs = previous.map(handoffText).join('\n\n')
          const liveUpdates = formatLiveUpdates(await readPendingSteers(false))
          const memberPrompt = [
            brief,
            liveUpdates,
            `Your role: ${member.role}`, `Deliverable: ${member.artifact}`,
            member.handoff && `Handoff requirements: ${member.handoff}`,
            handoffs && `Upstream handoffs:\n${handoffs}`,
            'Prefer saving large deliverables to workspace files and returning a concise summary (key decisions, file paths, open risks, and verification status).',
          ].filter(Boolean).join('\n\n')

          const extEngineId = parseExternalEngineId(member.profile.id)
          let result: string | undefined
          let failureText: string | undefined
          if (extEngineId && externalBridge) {
            const extResult = await externalBridge.runExternal({
              parentConversationId: work.conversationId,
              childConversationId: children.members[index],
              engineId: extEngineId,
              role: member.role,
              prompt: appendRuntimeContext(memberPrompt, buildRuntimeContextBlock(clock)),
              taskSummary: `${member.role}: ${member.artifact}`.slice(0, 140),
              context,
            })
            if (extResult.ok && extResult.text) {
              result = extResult.text
            } else {
              failureText = extResult.error || `External CLI "${member.profile.name}" failed (${extResult.status}).`
            }
          } else {
            const answer = await delegate(children.members[index], String(index), memberPrompt)
            result = answer?.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('').trim()
          }
          const artifact: Artifact = { label: member.artifact, role: member.role, upstream: previous.map(item => item.label),
            text: result || failureText || 'This member did not return a deliverable.', failed: !result }
          await runtime.commit(async tx => {
            const state = await tx.doc(TeamState, work.conversationId)
            if (state.active?.requestId !== work.input.requestId || state.active.recorded.includes(index)) return
            state.active.recorded.push(index)
            await tx.appendEntry(TeamArtifactEntry, work.conversationId, { data: { ...artifact, at: Date.now() } })
          }, context)
          return artifact
        }

        async function measureBudgetExceeded(conversationIds: ConversationId[], startedAt: number): Promise<string | undefined> {
          const budget = normalizeTeamBudget(config!.budget)
          if (!budget) return undefined
          const snapshot = await runtime.snapshot(TeamState, work.conversationId, context)
          if (snapshot?.active?.requestId === work.input.requestId && snapshot.active.budgetExceededReason) {
            return snapshot.active.budgetExceededReason
          }
          let totalTokens = 0
          if (budget.maxTotalTokens !== undefined) {
            await runtime.commit(async tx => {
              let sum = 0
              for (const id of conversationIds) {
                const entries = (await tx.scanEntries({ conversationId: id, order: 'ascending' }, 500)).items
                sum += projectSessionUsage(entries, undefined)?.totalTokens ?? 0
              }
              totalTokens = sum
              return undefined
            }, context)
          }
          const elapsedMs = Math.max(0, Date.now() - startedAt)
          const reason = evaluateTeamBudget(budget, elapsedMs, totalTokens)
          if (reason) {
            await runtime.commit(async tx => {
              const state = await tx.doc(TeamState, work.conversationId)
              if (state.active?.requestId === work.input.requestId && !state.active.budgetExceededReason) {
                state.active.budgetExceededReason = reason
              }
            }, context)
          }
          return reason
        }

        const runSnapshot = await runtime.snapshot(TeamState, work.conversationId, context)
        const runStartedAt = runSnapshot?.active?.startedAt ?? Date.now()
        const budgetSummary = summarizeTeamBudget(config.budget)
        let budgetExceededReason: string | undefined

        let result: Awaited<ReturnType<typeof delegate>>
        if (config.mode === 'orchestrator') {
          const earlySteers = formatLiveUpdates(await readPendingSteers(true))
          const orchestratorBrief = [
            brief,
            earlySteers,
            budgetSummary && `Configured team budget (soft-landing guardrail): ${budgetSummary}.`,
            `Authorized team roster (you may only delegate to these profiles via delegate_agent):\n${buildOrchestratorRoster(config.members)}`,
            [
              'Hub-and-Spoke Orchestration Rules:',
              '- You are the single coordinator (Chief of Staff). Route all work through yourself; workers do not message each other directly.',
              '- Start by checking existing workspace files (especially `HANDBOOK.md` and `PROGRESS.md` if present) so UAT or follow-up turns resume incrementally without re-running completed stages.',
              '- Pass concise Context Packs to `delegate_agent` (goal, constraints, acceptance criteria, exact file path pointers, and expected output contract) — do not paste full upstream documents.',
              '- Call independent workers in parallel when safe; run dependent stages sequentially and verify key outputs with an independent QA/review worker before claiming done.',
              '- When real business ambiguity remains after research and workspace inspection, use `ask_user` (at most 6 structured questions with options and recommended defaults) before downstream design or build.',
              '- Agile convergence: distinguish implementation bugs from capability/external-dependency gaps (missing API key, semantic/embedding model, authorized data, or conflicting gate). Escalate immediately via `ask_user` (ship MVP / grant capability / adjust gate) instead of spinning.',
              '- Product value over proxy metrics: keep end-to-end user outcomes and safety guardrails as the primary bar; treat uncalibrated module thresholds as `[Hypothesis]` rather than dogma, and do not spawn extra delegations for ceremonial sign-offs once the user has decided.',
              '- Lean delegations & fail-fast: keep each `delegate_agent` Context Pack focused (<=3 target files, 1 clear deliverable); stop retrying environment/sandbox-blocked tools after the first confirmed failure and record `UNVERIFIED`.',
              '- Stop iterating and escalate to the user if the same core metric fails to meaningfully improve for 2 consecutive rounds (e.g. delta < 0.02).',
              '- If you receive a `[User live update while team is running]` steering message mid-run, immediately reprioritize according to the user\'s latest instruction and drop obsolete remaining steps.',
              '- If `delegate_agent` returns a team budget exhausted notice, immediately stop delegating and synthesize the best current deliverable with unmet items and next-step options.',
              '- Keep `HANDBOOK.md` (stable facts, architecture, artifact index) and `PROGRESS.md` (single-writer status, verified deliverables, assumptions, UAT feedback, next steps) accurate as the team progresses.',
              '- Synthesize the final answer with deliverable paths, verified evidence, and honest unverified conditions.',
            ].join('\n'),
          ].filter(Boolean).join('\n\n')
          result = await delegate(children.leader, 'leader', orchestratorBrief)
          budgetExceededReason = (await runtime.snapshot(TeamState, work.conversationId, context))?.active?.budgetExceededReason
        } else {
          let artifacts: Artifact[]
          if (config.mode === 'parallel') {
            artifacts = await Promise.all(config.members.map((member, index) => memberResult(member, index, [])))
            budgetExceededReason = await measureBudgetExceeded([children.leader, ...children.members], runStartedAt)
          } else {
            artifacts = []
            for (const [index, member] of config.members.entries()) {
              budgetExceededReason = await measureBudgetExceeded([children.leader, ...children.members.slice(0, index)], runStartedAt)
              if (budgetExceededReason) {
                for (let rest = index; rest < config.members.length; rest++) {
                  const skipped = config.members[rest]
                  const artifact: Artifact = {
                    label: skipped.artifact,
                    role: skipped.role,
                    upstream: artifacts.map(item => item.label),
                    text: `Skipped because team budget was reached: ${budgetExceededReason}`,
                    failed: true,
                  }
                  artifacts.push(artifact)
                  await runtime.commit(async tx => {
                    const state = await tx.doc(TeamState, work.conversationId)
                    if (state.active?.requestId !== work.input.requestId || state.active.recorded.includes(rest)) return
                    state.active.recorded.push(rest)
                    await tx.appendEntry(TeamArtifactEntry, work.conversationId, { data: { ...artifact, at: Date.now() } })
                  }, context)
                }
                break
              }
              artifacts.push(await memberResult(member, index, artifacts))
            }
          }

          const handoffs = artifacts.map(handoffText).join('\n\n')
          const liveUpdates = formatLiveUpdates(await readPendingSteers(true))
          const budgetNote = budgetExceededReason ? `\n\n${teamBudgetSoftLandingMessage(budgetExceededReason)}` : ''
          result = await delegate(children.leader, 'leader', [
            brief,
            liveUpdates,
            `Member deliverables:\n${handoffs}${budgetNote}`,
            'Synthesize the final answer for the user. Acknowledge any failed or skipped handoffs and reference workspace artifact paths when present.',
          ].filter(Boolean).join('\n\n'))
        }
        await runtime.commit(async tx => {
          const state = await tx.doc(TeamState, work.conversationId)
          const recordedBudgetReason = budgetExceededReason ?? state.active?.budgetExceededReason
          const startedAt = state.active?.startedAt
          delete state.active
          const final = result?.content.filter(block => block.type === 'text')
          if (result && final?.length) await tx.appendEntry(AssistantEntry, work.conversationId, { model: [{ ...result, content: final }] })
          await tx.appendEntry(TeamRunEntry, work.conversationId, {
            data: {
              status: final?.length ? 'finished' : 'failed',
              requestId: work.input.requestId,
              at: Date.now(),
              ...(startedAt !== undefined ? { startedAt } : {}),
              ...(recordedBudgetReason ? { budgetExceededReason: recordedBudgetReason } : {}),
            },
          })
          return { status: 'terminal', outcome: { status: 'completed', result: null } }
        }, context)
        onRunSettled?.(work.conversationId)
      },
    },
    abort: async (work, runtime, context) => {
      await runtime.commit(async tx => {
        const state = await tx.doc(TeamState, work.conversationId)
        if (state.active?.requestId === work.input.requestId) {
          const startedAt = state.active.startedAt
          delete state.active
          await tx.appendEntry(TeamRunEntry, work.conversationId, {
            data: {
              status: 'aborted',
              requestId: work.input.requestId,
              at: Date.now(),
              ...(startedAt !== undefined ? { startedAt } : {}),
            },
          })
        }
        return { status: 'terminal', outcome: { status: 'aborted' } }
      }, context)
      onRunSettled?.(work.conversationId)
    },
  })

  return {
    extension: defineExtension({ name: 'team-workflow', tasks: [task] }),
    async submit(tx: Tx, id: ConversationId, state: Awaited<ReturnType<typeof teamState>>, input: TeamTaskInput,
      text = input.prompt, files: ChatUpload[] = [], command?: CommandRun) {
      if (state.requests.includes(input.requestId)) return 'accepted'
      if (state.active) return 'busy'
      const startedAt = Date.now()
      state.requests.push(input.requestId)
      state.active = { requestId: input.requestId, recorded: [], startedAt }
      const model = [{ role: 'user' as const, content: text, timestamp: startedAt }]
      if (files.length) await tx.appendEntry(ChatUploadEntry, id, { data: { files, ...(command ? { command } : {}) }, model })
      else await tx.appendEntry(UserEntry, id, { model })
      const taskId = await tx.createTask(task, input, { ownership: { kind: 'conversation' }, conversationId: id })
      await tx.appendEntry(TeamRunEntry, id, { data: { status: 'working', taskId, requestId: input.requestId, at: startedAt } })
      return 'accepted'
    },
    async steer(
      tx: Tx,
      id: ConversationId,
      state: Awaited<ReturnType<typeof teamState>>,
      requestId: string,
      prompt: string,
      text: string,
      files: ChatUpload[] = [],
      command?: CommandRun,
      deliverToLeader?: (tx: Tx, leaderId: ConversationId, steerContent: string) => Promise<boolean>,
    ) {
      if (state.requests.includes(requestId)) return 'accepted' as const
      if (!state.active) return 'idle' as const
      const now = Date.now()
      const steerContent = `[User live update while team is running]\n${prompt}`
      let delivered = false
      // Call admit() before any table write (appendEntry) in this transaction (Pi Durable ReadAfterWrite invariant).
      if (state.team?.mode === 'orchestrator' && state.active.leaderConversationId !== undefined && deliverToLeader) {
        delivered = await deliverToLeader(tx, state.active.leaderConversationId, steerContent)
      }
      state.requests.push(requestId)
      if (!delivered) {
        state.active.pendingSteers = [...(state.active.pendingSteers ?? []), prompt]
      }
      const model = [{ role: 'user' as const, content: text, timestamp: now }]
      if (files.length) {
        await tx.appendEntry(ChatUploadEntry, id, { data: { files, mode: 'steer', ...(command ? { command } : {}) }, model })
      } else {
        await tx.appendEntry(BusyInputEntry, id, { data: { mode: 'steer' }, model })
      }
      return 'accepted' as const
    },
  }
}

export function teamState(tx: Tx, id: ConversationId) {
  return tx.doc(TeamState, id)
}
