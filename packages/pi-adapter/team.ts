import { AssistantEntry, UserEntry, defineDoc, defineEntry, defineExtension, defineTask } from '@earendil-works/pi-durable'
import type { ConversationId, ModelRef, TaskId, Tx } from '@earendil-works/pi-durable'
import type { AgentProfile, ChatUpload, CommandRun, StageModelChoice, TeamMember, TeamMode } from '../protocol/index.ts'
import { runChildConversation } from './delegation.ts'
import type { ChildConversationSetup } from './delegation.ts'
import type { RuntimeClock } from './runtime-context.ts'
import { ChatUploadEntry } from './runs.ts'

export type TeamConfiguration = {
  id: string
  name: string
  workflow: string
  mode: TeamMode
  leader: AgentProfile
  members: (TeamMember & { profile: AgentProfile })[]
}
type Artifact = { label: string; role: string; text: string; failed: boolean; upstream?: string[]; at?: number }
export const TeamArtifactEntry = defineEntry<Artifact>('app.team-artifact')
export const TeamRunEntry = defineEntry<{
  status: 'working' | 'finished' | 'failed' | 'aborted'; requestId?: string; taskId?: TaskId; at?: number
}>('app.team-run')

export const TeamState = defineDoc<{
  team?: TeamConfiguration
  requests: string[]
  active?: { requestId: string; recorded: number[] }
}>({
  kind: 'app.team', scope: 'conversation', version: 1, history: 'latest',
  fork: 'initial', checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 20, initial: () => ({ requests: [] }),
})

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
  return members.map(member => [
    `- **${member.role}** — agent profile: \`${member.profile.name}\` (id: \`${member.profile.id}\`)`,
    `  - Deliverable: ${member.artifact}`,
    member.handoff ? `  - Handoff / focus: ${member.handoff}` : '',
  ].filter(Boolean).join('\n')).join('\n')
}

export function teamWorkflow(
  configureChild: ChildConversationSetup,
  clock?: RuntimeClock,
  resolveProfileModel?: (profile: AgentProfile) => Promise<StageModelChoice | null>,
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
          const leader = await tx.createConversation({ ownership: owner })
          if (config.mode === 'orchestrator') {
            await configureChild(tx, work.conversationId, leader.id, config.leader, work.input.model, 'Team leader', 'team', {
              allowAskUser: true,
              allowSubagents: true,
              allowAgentAdmin: false,
              teamLeader: true,
              allowedProfiles: config.members.map(member => member.profile.id),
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
            await configureChild(tx, work.conversationId, child.id, member.profile, work.input.model, member.role, 'team', {
              allowAskUser: false,
              allowSubagents: false,
              allowAgentAdmin: false,
              resolvedModel: memberResolvedModels[index],
            })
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

        async function memberResult(member: TeamConfiguration['members'][number], index: number, previous: Artifact[]) {
          const handoffs = previous.map(handoffText).join('\n\n')
          const answer = await delegate(children.members[index], String(index), [
            brief, `Your role: ${member.role}`, `Deliverable: ${member.artifact}`,
            member.handoff && `Handoff requirements: ${member.handoff}`,
            handoffs && `Upstream handoffs:\n${handoffs}`,
            'Prefer saving large deliverables to workspace files and returning a concise summary (key decisions, file paths, open risks, and verification status).',
          ].filter(Boolean).join('\n\n'))
          const result = answer?.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('').trim()
          const artifact: Artifact = { label: member.artifact, role: member.role, upstream: previous.map(item => item.label),
            text: result || 'This member did not return a deliverable.', failed: !result }
          await runtime.commit(async tx => {
            const state = await tx.doc(TeamState, work.conversationId)
            if (state.active?.requestId !== work.input.requestId || state.active.recorded.includes(index)) return
            state.active.recorded.push(index)
            await tx.appendEntry(TeamArtifactEntry, work.conversationId, { data: { ...artifact, at: Date.now() } })
          }, context)
          return artifact
        }

        let result: Awaited<ReturnType<typeof delegate>>
        if (config.mode === 'orchestrator') {
          const orchestratorBrief = [
            brief,
            `Authorized team roster (you may only delegate to these profiles via delegate_agent):\n${buildOrchestratorRoster(config.members)}`,
            [
              'Hub-and-Spoke Orchestration Rules:',
              '- You are the single coordinator (Chief of Staff). Route all work through yourself; workers do not message each other directly.',
              '- Start by checking existing workspace files (especially `HANDBOOK.md` and `PROGRESS.md` if present) so UAT or follow-up turns resume incrementally without re-running completed stages.',
              '- Pass concise Context Packs to `delegate_agent` (goal, constraints, acceptance criteria, exact file path pointers, and expected output contract) — do not paste full upstream documents.',
              '- Call independent workers in parallel when safe; run dependent stages sequentially and verify key outputs with an independent QA/review worker before claiming done.',
              '- When real business ambiguity remains after research and workspace inspection, use `ask_user` (at most 6 structured questions with options and recommended defaults) before downstream design or build.',
              '- Keep `HANDBOOK.md` (stable facts, architecture, artifact index) and `PROGRESS.md` (single-writer status, verified deliverables, assumptions, UAT feedback, next steps) accurate as the team progresses.',
              '- Synthesize the final answer with deliverable paths, verified evidence, and honest unverified conditions.',
            ].join('\n'),
          ].join('\n\n')
          result = await delegate(children.leader, 'leader', orchestratorBrief)
        } else {
          let artifacts: Artifact[]
          if (config.mode === 'parallel') {
            artifacts = await Promise.all(config.members.map((member, index) => memberResult(member, index, [])))
          } else {
            artifacts = []
            for (const [index, member] of config.members.entries()) {
              artifacts.push(await memberResult(member, index, artifacts))
            }
          }

          const handoffs = artifacts.map(handoffText).join('\n\n')
          result = await delegate(children.leader, 'leader', `${brief}\n\nMember deliverables:\n${handoffs}\n\nSynthesize the final answer for the user. Acknowledge any failed handoffs and reference workspace artifact paths when present.`)
        }
        await runtime.commit(async tx => {
          const state = await tx.doc(TeamState, work.conversationId)
          delete state.active
          const final = result?.content.filter(block => block.type === 'text')
          if (result && final?.length) await tx.appendEntry(AssistantEntry, work.conversationId, { model: [{ ...result, content: final }] })
          await tx.appendEntry(TeamRunEntry, work.conversationId, {
            data: { status: final?.length ? 'finished' : 'failed', requestId: work.input.requestId, at: Date.now() },
          })
          return { status: 'terminal', outcome: { status: 'completed', result: null } }
        }, context)
      },
    },
    abort: (work, runtime, context) => runtime.commit(async tx => {
      const state = await tx.doc(TeamState, work.conversationId)
      if (state.active?.requestId === work.input.requestId) {
        delete state.active
        await tx.appendEntry(TeamRunEntry, work.conversationId, {
          data: { status: 'aborted', requestId: work.input.requestId, at: Date.now() },
        })
      }
      return { status: 'terminal', outcome: { status: 'aborted' } }
    }, context),
  })

  return {
    extension: defineExtension({ name: 'team-workflow', tasks: [task] }),
    async submit(tx: Tx, id: ConversationId, state: Awaited<ReturnType<typeof teamState>>, input: TeamTaskInput,
      text = input.prompt, files: ChatUpload[] = [], command?: CommandRun) {
      if (state.requests.includes(input.requestId)) return 'accepted'
      if (state.active) return 'busy'
      state.requests.push(input.requestId)
      state.active = { requestId: input.requestId, recorded: [] }
      const model = [{ role: 'user' as const, content: text, timestamp: Date.now() }]
      if (files.length) await tx.appendEntry(ChatUploadEntry, id, { data: { files, ...(command ? { command } : {}) }, model })
      else await tx.appendEntry(UserEntry, id, { model })
      const taskId = await tx.createTask(task, input, { ownership: { kind: 'conversation' }, conversationId: id })
      await tx.appendEntry(TeamRunEntry, id, { data: { status: 'working', taskId, requestId: input.requestId, at: Date.now() } })
      return 'accepted'
    },
  }
}

export function teamState(tx: Tx, id: ConversationId) {
  return tx.doc(TeamState, id)
}
