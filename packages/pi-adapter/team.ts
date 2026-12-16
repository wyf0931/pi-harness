import { AssistantEntry, UserEntry, defineDoc, defineEntry, defineExtension, defineTask } from '@earendil-works/pi-durable'
import type { ConversationId, ModelRef, TaskId, Tx } from '@earendil-works/pi-durable'
import type { AgentProfile, ChatUpload, CommandRun, TeamMember } from '../protocol/index.ts'
import { runChildConversation } from './delegation.ts'
import type { ChildConversationSetup } from './delegation.ts'
import type { RuntimeClock } from './runtime-context.ts'
import { ChatUploadEntry } from './runs.ts'

export type TeamConfiguration = {
  id: string
  name: string
  workflow: string
  mode: 'sequential' | 'parallel'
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

function handoffText(artifact: Artifact) {
  const text = artifact.text.length > maxArtifact
    ? artifact.text.slice(0, maxArtifact) + '\n[Excerpt. Full deliverable is attached to the parent chat.]'
    : artifact.text
  return `${artifact.role} · ${artifact.label}${artifact.failed ? ' (failed)' : ''}\n${text}`
}

export function teamWorkflow(configureChild: ChildConversationSetup, clock?: RuntimeClock) {
  const task = defineTask<TeamTaskInput, TeamCheckpoint, null>({
    name: 'app.team-workflow',
    version: 1,
    initial: () => ({ phase: 'start' }),
    phases: {
      start: async (work, runtime, context) => {
        const config = (await runtime.snapshot(TeamState, work.conversationId, context))?.team
        if (!config) throw new Error('Team configuration missing')
        await runtime.commit(async tx => {
          const owner = { kind: 'task', taskId: runtime.taskId } as const
          const leader = await tx.createConversation({ ownership: owner })
          await configureChild(tx, work.conversationId, leader.id, config.leader, work.input.model, 'Team leader', 'team')
          const members: ConversationId[] = []
          for (const member of config.members) {
            const child = await tx.createConversation({ ownership: owner })
            await configureChild(tx, work.conversationId, child.id, member.profile, work.input.model, member.role, 'team')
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
            'Return your deliverable directly. Keep it concise.',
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
        const result = await delegate(children.leader, 'leader', `${brief}\n\nMember deliverables:\n${handoffs}\n\nSynthesize the final answer for the user. Acknowledge any failed handoffs.`)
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
