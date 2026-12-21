import {
  AgentDoc, defineDoc, defineEntry, defineExtension, defineTask, defineTool, GenerationTask, hook, hookTask, section,
} from '@earendil-works/pi-durable'
import type { AgentState, ConversationId, HookTask, Tx } from '@earendil-works/pi-durable'
import { arr, obj, opt, str } from '@earendil-works/pi-schema'
import type {
  SessionStageRouting, StageAction, StageModelChoice, StagePlan, StageRole,
} from '../protocol/index.ts'
import { buildRuntimeContextBlock, isRuntimeContextBlock, stripRuntimeContext } from './runtime-context.ts'
import type { RuntimeClock } from './runtime-context.ts'

export const ORCHESTRATOR_EXTENSION = 'stage-orchestration'
export const STAGE_TOOL_NAMES = {
  submitPlan: 'submit_plan',
  requestReplan: 'request_replan',
  submitForVerification: 'submit_for_verification',
  requestFix: 'request_fix',
  approveResult: 'approve_result',
} as const
export const HANDOFF_PREFIX = '<orchestrator_handoff'
const HANDOFF_END = '</orchestrator_handoff>'

const PLAN_READONLY_TOOLS = [
  'read', 'ls', 'find', 'grep', 'list_workspace_files', 'list_skills', 'load_skill', 'list_agents',
  'search_memory', 'read_memory',
]

export type StageRoutingState = {
  enabled?: boolean
  stage?: StageRole
  plan?: StageModelChoice
  execute?: StageModelChoice
  verify?: StageModelChoice
  maxReplans?: number
  replans?: number
  currentPlan?: StagePlan
  currentSummary?: string
  approved?: boolean
}

export const StageRoutingDoc = defineDoc<StageRoutingState>({
  kind: 'app.stage-routing',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  checkpointWhen: () => false,
  initial: () => ({}),
})

export type StageRecord = {
  stage: StageRole
  action: StageAction
  provider: string
  modelId: string
  model: string
  summary: string
  reason?: string
  plan?: StagePlan
  at: number
}
export const StageEntry = defineEntry<StageRecord>('app.stage')

export function isOrchestratorHandoff(text: string) {
  return text.trimStart().startsWith(HANDOFF_PREFIX)
}

export function sessionStageRouting(state: StageRoutingState | undefined): SessionStageRouting | undefined {
  if (!state?.plan || !state.execute) return undefined
  return {
    enabled: Boolean(state.enabled),
    stage: state.stage ?? 'plan',
    plan: { ...state.plan },
    execute: { ...state.execute },
    ...(state.verify ? { verify: { ...state.verify } } : {}),
    maxReplans: state.maxReplans ?? 1,
    replans: state.replans ?? 0,
  }
}

export function planStageModelTools() {
  return [...new Set([...PLAN_READONLY_TOOLS, STAGE_TOOL_NAMES.submitPlan])]
}

export function executeStageModelTools(verifyEnabled: boolean) {
  const remove: string[] = [STAGE_TOOL_NAMES.submitPlan, STAGE_TOOL_NAMES.approveResult, STAGE_TOOL_NAMES.requestFix]
  if (!verifyEnabled) remove.push(STAGE_TOOL_NAMES.submitForVerification)
  return { remove }
}

type TransitionOutcome = { error: string } | { handoff: string }

export function verifyStageModelTools() {
  return [...new Set([...PLAN_READONLY_TOOLS, 'bash', STAGE_TOOL_NAMES.approveResult, STAGE_TOOL_NAMES.requestFix])]
}

export function stageModelTools(stage: StageRole, verifyEnabled: boolean): AgentState['modelTools'] {
  if (stage === 'plan') return planStageModelTools()
  if (stage === 'verify') return verifyStageModelTools()
  return executeStageModelTools(verifyEnabled)
}

export function ensureOrchestratorExtension(state: AgentState, enabled: boolean) {
  if (Array.isArray(state.extensions)) {
    if (enabled) state.extensions = [...new Set([...state.extensions, ORCHESTRATOR_EXTENSION])]
    else state.extensions = state.extensions.filter(name => name !== ORCHESTRATOR_EXTENSION)
    return
  }
  const add = new Set(state.extensions?.add ?? [])
  const remove = new Set(state.extensions?.remove ?? [])
  if (enabled) {
    add.add(ORCHESTRATOR_EXTENSION)
    remove.delete(ORCHESTRATOR_EXTENSION)
  } else {
    add.delete(ORCHESTRATOR_EXTENSION)
    remove.add(ORCHESTRATOR_EXTENSION)
  }
  state.extensions = {
    ...(add.size ? { add: [...add] } : {}),
    ...(remove.size ? { remove: [...remove] } : {}),
  }
  if (!add.size && !remove.size) delete state.extensions
}

export function applyStageAgent(state: AgentState, stage: StageRole, choice: StageModelChoice, verifyEnabled: boolean) {
  state.model = { provider: choice.provider, modelId: choice.modelId }
  state.thinkingLevel = choice.thinkingLevel ?? 'off'
  state.modelTools = stageModelTools(stage, verifyEnabled)
}

function normalizePlan(input: { goal: string; steps: string[]; acceptance: string[]; notes?: string }): StagePlan | undefined {
  const goal = input.goal.trim()
  const steps = input.steps.map(item => item.trim()).filter(Boolean)
  const acceptance = input.acceptance.map(item => item.trim()).filter(Boolean)
  const notes = input.notes?.trim() || undefined
  if (!goal || !steps.length || !acceptance.length) return undefined
  return { goal, steps, acceptance, ...(notes ? { notes } : {}) }
}

function formatPlan(plan: StagePlan) {
  return [
    `Goal: ${plan.goal}`,
    'Steps:',
    ...plan.steps.map((step, index) => `${index + 1}. ${step}`),
    'Acceptance criteria:',
    ...plan.acceptance.map(item => `- ${item}`),
    ...(plan.notes ? ['Notes:', plan.notes] : []),
  ].join('\n')
}

function contentText(content: unknown) {
  if (typeof content === 'string') return stripRuntimeContext(content).trim()
  if (!Array.isArray(content)) return ''
  const text = content.flatMap(part => {
    if (!part || typeof part !== 'object') return []
    const block = part as { type?: string; text?: string }
    return block.type === 'text' && block.text && !isRuntimeContextBlock(block.text) ? [stripRuntimeContext(block.text)] : []
  }).join('\n').trim()
  return text
}

async function latestUserRequest(tx: Tx, conversationId: ConversationId) {
  const page = await tx.scanEntries({ conversationId, order: 'descending' }, 40)
  for (const entry of page.items) {
    for (const message of [...(entry.model ?? [])].reverse()) {
      if (message.role !== 'user') continue
      const text = contentText(message.content)
      if (text && !isOrchestratorHandoff(text)) return text
    }
  }
  return ''
}

function handoffBlock(stage: StageRole, request: string, plan: StagePlan | undefined, extra: string[], clock?: RuntimeClock) {
  return [
    `${HANDOFF_PREFIX} stage="${stage}">`,
    `Original user request:\n${request || '(not captured)'}`,
    plan ? `Plan:\n${formatPlan(plan)}` : '',
    ...extra.filter(Boolean),
    HANDOFF_END,
    buildRuntimeContextBlock(clock),
  ].filter(Boolean).join('\n\n')
}

function modelLabel(models: { getModel(provider: string, modelId: string): { name?: string } | undefined }, choice: StageModelChoice) {
  return models.getModel(choice.provider, choice.modelId)?.name ?? choice.modelId
}

function stageRecord(
  models: { getModel(provider: string, modelId: string): { name?: string } | undefined },
  stage: StageRole, action: StageAction, choice: StageModelChoice, summary: string,
  time: number, extra?: { reason?: string; plan?: StagePlan },
): StageRecord {
  return {
    stage, action,
    provider: choice.provider, modelId: choice.modelId, model: modelLabel(models, choice),
    summary, at: time, ...(extra?.reason ? { reason: extra.reason } : {}), ...(extra?.plan ? { plan: extra.plan } : {}),
  }
}

function error(text: string) {
  return { isError: true, output: [{ type: 'text' as const, text }] }
}

export function createOrchestratorExtension(clock?: RuntimeClock) {
  const ResetStageTask = defineTask<Record<string, never>, { phase: 'start' }, null>({
    name: 'app.stage-reset',
    version: 1,
    initial: () => ({ phase: 'start' }),
    phases: {
      start: async (_work, runtime, context) => {
        await runtime.commit(async tx => {
          const state = await tx.doc(StageRoutingDoc, runtime.conversationId)
          if (!state.enabled || !state.plan || !state.execute) {
            return { status: 'terminal', outcome: { status: 'completed', result: null } }
          }
          const agent = await tx.doc(AgentDoc, runtime.conversationId)
          state.stage = 'plan'
          state.replans = 0
          delete state.currentPlan
          delete state.currentSummary
          delete state.approved
          applyStageAgent(agent, 'plan', state.plan, Boolean(state.verify))
          ensureOrchestratorExtension(agent, true)
          return { status: 'terminal', outcome: { status: 'completed', result: null } }
        }, context)
      },
    },
    abort: (_work, runtime, context) => runtime.commit(async () => ({
      status: 'terminal', outcome: { status: 'aborted' },
    }), context),
  })

  return defineExtension({
    name: ORCHESTRATOR_EXTENSION,
    sections: [section('stage-orchestration', async (input, context) => {
      const state = await input.read.snapshot(StageRoutingDoc, input.conversationId, context)
      if (!state?.enabled) return undefined
      const stage = state.stage ?? 'plan'
      if (stage === 'plan') {
        return [
          'You are the planning stage of a staged-model conversation.',
          'Explore the workspace with read-only tools. Do not edit files or run commands.',
          'Survey the code, dependencies, and constraints, then produce a concise, verifiable plan.',
          `When ready, call ${STAGE_TOOL_NAMES.submitPlan} with the goal, ordered steps, and concrete acceptance criteria.`,
          'If the request is only a question, review, or explanation that needs no changes, answer directly without calling the tool.',
        ].join('\n')
      }
      if (stage === 'verify') {
        const budget = Math.max(0, (state.maxReplans ?? 1) - (state.replans ?? 0))
        return [
          'You are the verification stage of a staged-model conversation.',
          'Independently check the workspace against the plan and acceptance criteria using read-only inspection and verification commands.',
          'Do not edit workspace files.',
          `Call ${STAGE_TOOL_NAMES.approveResult} when the criteria pass and then give the user a concise verified answer.`,
          `If the criteria fail, call ${STAGE_TOOL_NAMES.requestFix} with actionable findings (remaining fix loops: ${budget}).`,
        ].join('\n')
      }
      const verifyEnabled = Boolean(state.verify)
      const budget = Math.max(0, (state.maxReplans ?? 1) - (state.replans ?? 0))
      return [
        'You are the execution stage of a staged-model conversation.',
        'Carry out the plan with the available tools, run checks or tests, and verify the result against the acceptance criteria.',
        `The plan and original request are in the orchestrator handoff above. If the plan is infeasible or blocked, call ${STAGE_TOOL_NAMES.requestReplan} with the reason and concrete evidence (remaining re-plans: ${budget}).`,
        verifyEnabled
          ? `When implementation and self-checks are complete, call ${STAGE_TOOL_NAMES.submitForVerification} with a concise summary instead of ending with prose.`
          : 'When the implementation is complete and verified, answer the user directly and concisely.',
      ].join('\n')
    })],
    tools: [
      defineTool({
        name: STAGE_TOOL_NAMES.submitPlan,
        description: 'Submit the plan for the current task and hand control to the executor model. Include ordered steps and concrete acceptance criteria.',
        parameters: obj({
          goal: str({ minLength: 1, maxLength: 2000, description: 'One-sentence goal of the task.' }),
          steps: arr(str({ minLength: 1, maxLength: 400 }), { minItems: 1, maxItems: 20, description: 'Ordered execution steps.' }),
          acceptance: arr(str({ minLength: 1, maxLength: 400 }), { minItems: 1, maxItems: 20, description: 'Concrete acceptance criteria to verify.' }),
          notes: opt(str({ maxLength: 4000, description: 'Optional findings, file paths, or constraints for the executor.' })),
        }),
        replay: 'safe',
        execute: async (input, api, context) => {
          const plan = normalizePlan(input)
          if (!plan) return error('Provide a goal, at least one step, and at least one acceptance criterion.')
          const outcome = await api.commit(async (tx): Promise<TransitionOutcome> => {
            const state = await tx.doc(StageRoutingDoc, api.conversationId)
            if (!state.enabled || (state.stage ?? 'plan') !== 'plan' || !state.execute) {
              return { error: 'The conversation is not in the planning stage.' }
            }
            const request = await latestUserRequest(tx, api.conversationId)
            state.currentPlan = plan
            state.stage = 'execute'
            delete state.approved
            applyStageAgent(await tx.doc(AgentDoc, api.conversationId), 'execute', state.execute, Boolean(state.verify))
            await tx.appendEntry(StageEntry, api.conversationId, {
              data: stageRecord(api.models, 'execute', 'plan', state.execute, plan.goal, api.now(), { plan }),
            })
            return {
              handoff: handoffBlock('execute', request, plan, ['Plan is ready. Execute it and verify the acceptance criteria.'], clock),
            }
          }, context)
          if ('error' in outcome) return error(outcome.error)
          return {
            output: [{ type: 'text', text: 'Plan recorded. Handing off to the executor stage.' }],
            control: { handoff: outcome.handoff },
          }
        },
      }),
      defineTool({
        name: STAGE_TOOL_NAMES.requestReplan,
        description: 'Escalate from execution back to the planner model when the plan is infeasible, blocked, or needs revision.',
        parameters: obj({
          reason: str({ minLength: 1, maxLength: 1200, description: 'Why the current plan cannot be completed as written.' }),
          evidence: opt(str({ maxLength: 4000, description: 'Concrete errors, test output, or file findings supporting the escalation.' })),
        }),
        replay: 'safe',
        execute: async ({ reason, evidence }, api, context) => {
          const outcome = await api.commit(async (tx): Promise<TransitionOutcome> => {
            const state = await tx.doc(StageRoutingDoc, api.conversationId)
            if (!state.enabled || state.stage !== 'execute' || !state.plan) {
              return { error: 'The conversation is not executing a plan.' }
            }
            const max = state.maxReplans ?? 1
            const used = state.replans ?? 0
            if (used >= max) {
              return { error: `Re-plan budget exhausted (${max}). Continue with the current plan or report the blocker to the user.` }
            }
            state.replans = used + 1
            delete state.approved
            const request = await latestUserRequest(tx, api.conversationId)
            const previousPlan = state.currentPlan
            state.stage = 'plan'
            applyStageAgent(await tx.doc(AgentDoc, api.conversationId), 'plan', state.plan, Boolean(state.verify))
            await tx.appendEntry(StageEntry, api.conversationId, {
              data: stageRecord(api.models, 'plan', 'replan', state.plan, reason.trim(), api.now(),
                { reason: reason.trim(), ...(previousPlan ? { plan: previousPlan } : {}) }),
            })
            return {
              handoff: handoffBlock('plan', request, previousPlan, [
                `Execution escalated back to planning:\n${reason.trim()}`,
                evidence?.trim() ? `Evidence:\n${evidence.trim()}` : '',
              ], clock),
            }
          }, context)
          if ('error' in outcome) return error(outcome.error)
          return {
            output: [{ type: 'text', text: 'Escalated to the planner stage. Revise the plan.' }],
            control: { handoff: outcome.handoff },
          }
        },
      }),
      defineTool({
        name: STAGE_TOOL_NAMES.submitForVerification,
        description: 'Submit the completed implementation to the verification stage model with a concise summary.',
        parameters: obj({
          summary: str({ minLength: 1, maxLength: 4000, description: 'What changed and which checks were run.' }),
        }),
        replay: 'safe',
        execute: async ({ summary }, api, context) => {
          const outcome = await api.commit(async (tx): Promise<TransitionOutcome> => {
            const state = await tx.doc(StageRoutingDoc, api.conversationId)
            if (!state.enabled || state.stage !== 'execute' || !state.verify) {
              return { error: 'Verification is not configured for this conversation.' }
            }
            const text = summary.trim()
            if (!text) return { error: 'Provide a summary of the completed work.' }
            state.currentSummary = text
            state.stage = 'verify'
            delete state.approved
            const request = await latestUserRequest(tx, api.conversationId)
            applyStageAgent(await tx.doc(AgentDoc, api.conversationId), 'verify', state.verify, true)
            await tx.appendEntry(StageEntry, api.conversationId, {
              data: stageRecord(api.models, 'verify', 'verify', state.verify, text, api.now()),
            })
            return {
              handoff: handoffBlock('verify', request, state.currentPlan, [
                `Executor summary:\n${text}`,
                'Verify the workspace against the plan and acceptance criteria without editing files.',
              ], clock),
            }
          }, context)
          if ('error' in outcome) return error(outcome.error)
          return {
            output: [{ type: 'text', text: 'Submitted for verification.' }],
            control: { handoff: outcome.handoff },
          }
        },
      }),
      defineTool({
        name: STAGE_TOOL_NAMES.requestFix,
        description: 'Return a failed verification to the executor model with actionable findings.',
        parameters: obj({
          reason: str({ minLength: 1, maxLength: 1200, description: 'Which acceptance criteria failed.' }),
          evidence: opt(str({ maxLength: 4000, description: 'Concrete findings, errors, or missing files.' })),
        }),
        replay: 'safe',
        execute: async ({ reason, evidence }, api, context) => {
          const outcome = await api.commit(async (tx): Promise<TransitionOutcome> => {
            const state = await tx.doc(StageRoutingDoc, api.conversationId)
            if (!state.enabled || state.stage !== 'verify' || !state.execute) {
              return { error: 'The conversation is not in the verification stage.' }
            }
            const max = state.maxReplans ?? 1
            const used = state.replans ?? 0
            if (used >= max) {
              return { error: `Fix budget exhausted (${max}). Report the verification findings to the user.` }
            }
            state.replans = used + 1
            delete state.approved
            const request = await latestUserRequest(tx, api.conversationId)
            state.stage = 'execute'
            applyStageAgent(await tx.doc(AgentDoc, api.conversationId), 'execute', state.execute, Boolean(state.verify))
            await tx.appendEntry(StageEntry, api.conversationId, {
              data: stageRecord(api.models, 'execute', 'fix', state.execute, reason.trim(), api.now(), { reason: reason.trim() }),
            })
            return {
              handoff: handoffBlock('execute', request, state.currentPlan, [
                `Verification found issues:\n${reason.trim()}`,
                evidence?.trim() ? `Findings:\n${evidence.trim()}` : '',
                'Fix the issues, rerun checks, and submit for verification again.',
              ], clock),
            }
          }, context)
          if ('error' in outcome) return error(outcome.error)
          return {
            output: [{ type: 'text', text: 'Returned to the executor stage with verification findings.' }],
            control: { handoff: outcome.handoff },
          }
        },
      }),
      defineTool({
        name: STAGE_TOOL_NAMES.approveResult,
        description: 'Approve the executor result after verification passes, then give the user the final verified answer.',
        parameters: obj({
          summary: str({ minLength: 1, maxLength: 4000, description: 'What was verified and the outcome.' }),
        }),
        replay: 'safe',
        execute: async ({ summary }, api, context) => {
          const outcome = await api.commit(async (tx): Promise<{ error: string } | { ok: true }> => {
            const state = await tx.doc(StageRoutingDoc, api.conversationId)
            if (!state.enabled || state.stage !== 'verify' || !state.verify) {
              return { error: 'The conversation is not in the verification stage.' }
            }
            state.approved = true
            await tx.appendEntry(StageEntry, api.conversationId, {
              data: stageRecord(api.models, 'verify', 'approve', state.verify, summary.trim(), api.now()),
            })
            return { ok: true }
          }, context)
          if ('error' in outcome) return error(outcome.error)
          return {
            output: [{ type: 'text', text: 'Result approved. Give the user a concise final answer summarizing the verified result.' }],
          }
        },
      }),
    ],
    hooks: [hook(GenerationTask, {
      async afterRun(_run, api, context): Promise<{ tasks: HookTask[] } | undefined> {
        const state = await api.snapshot(StageRoutingDoc, api.conversationId, context)
        if (!state?.enabled || (state.stage ?? 'plan') === 'plan') return undefined
        return { tasks: [hookTask(ResetStageTask, {})] }
      },
    })],
    tasks: [ResetStageTask],
  })
}
