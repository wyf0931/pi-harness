import { defineDocFamily, defineEntry } from '@earendil-works/pi-durable'
import type { ConversationId, LiveState, SubmissionRecord, Tx } from '@earendil-works/pi-durable'
import type { BusyInputMode, ChatUpload, CommandRun, RunOutcome, TraceRun } from '../protocol/index.ts'

export const BusyInputEntry = defineEntry<{ mode: BusyInputMode }>('app.busy-input')
export const ChatUploadEntry = defineEntry<{ files: ChatUpload[]; command?: CommandRun; mode?: BusyInputMode }>('app.chat-upload')

export const AutomationSession = defineDocFamily<{ sessionId: ConversationId }, ConversationId>({
  kind: 'app.automation-session', scope: 'session', family: true, version: 1,
  checkpointWhen: () => false, initial: sessionId => ({ sessionId }),
})

type Admission = { acceptedAt: number; source: Exclude<TraceRun['source'], 'team'> }
export const TraceAdmission = defineDocFamily<Admission, Admission>({
  kind: 'app.trace-admission', scope: 'conversation', family: true, version: 1, history: 'latest', fork: 'initial',
  checkpointWhen: () => false, initial: seed => seed,
})

export function failureOutcome(reason: string): RunOutcome {
  switch (reason) {
    case 'aborted': return { status: 'stopped' }
    case 'interrupted':
    case 'restart_limit': return { status: 'interrupted', reason: 'restart' }
    case 'no_model': return { status: 'failed', reason: 'model-unavailable' }
    case 'model_error': return { status: 'failed', reason: 'model-failed' }
    case 'turn_limit': return { status: 'failed', reason: 'turn-limit' }
    case 'reset': return { status: 'failed', reason: 'context-reset' }
    case 'nothing_to_answer': return { status: 'failed', reason: 'no-answer' }
    default: return { status: 'failed', reason: 'runtime-failed' }
  }
}

export async function submissionOutcome(tx: Tx, submission: SubmissionRecord, live: Readonly<LiveState>): Promise<RunOutcome> {
  const matches = live.run?.inputs.includes(submission.id)
  if (submission.status === 'queued') return { status: 'starting' }
  const placed = submission.entry === undefined ? undefined : await tx.entry(submission.entry)
  const placedAt = placed?.model?.find(message => message.role === 'user')?.timestamp
  if (submission.status === 'unanswered') {
    const taskId = live.runFailure?.inputs.includes(submission.id) ? live.runFailure.taskId : undefined
    const task = taskId === undefined ? undefined : await tx.task(taskId)
    return { ...failureOutcome(submission.reason), startedAt: placedAt, endedAt: task?.endedAt }
  }
  const answer = submission.answer === undefined ? undefined : await tx.entry(submission.answer)
  const taskId = answer?.byTaskId ?? (matches ? live.run?.taskId : undefined)
  const task = taskId === undefined ? undefined : await tx.task(taskId)
  if (submission.status === 'placed') {
    return { status: matches && task?.startedAt !== undefined ? 'running' : matches ? 'starting' : 'unknown',
      startedAt: task?.startedAt === undefined ? undefined : placedAt ?? task.startedAt }
  }
  const finishing = Boolean(live.run?.afterRun && live.run.taskId === taskId)
  if (finishing || (task && task.state.status !== 'terminal')) {
    return { status: 'running', startedAt: placedAt ?? task?.startedAt, answerCommitted: true }
  }
  if (task?.state.status === 'terminal' && task.state.outcome.status !== 'completed') {
    const status = task.state.outcome.status === 'aborted' ? 'stopped' : 'failed'
    return { status, startedAt: placedAt ?? task.startedAt, endedAt: task.endedAt, answerCommitted: true,
      reason: status === 'failed' ? 'runtime-failed' : undefined }
  }
  return { status: 'succeeded', startedAt: placedAt ?? task?.startedAt, endedAt: task?.endedAt }
}

export const CommandEntry = defineEntry<CommandRun>('app.command')
export const CommandReceipt = defineDocFamily<{ accepted: boolean }, null>({
  kind: 'app.command-receipt', scope: 'conversation', family: true, version: 1,
  history: 'latest', fork: 'initial', checkpointWhen: () => false, initial: () => ({ accepted: false }),
})

export const GeneratedImageEntry = defineEntry<{
  title: string; data: string; mime: string; size: number; at: number
}>('app.generated-image')

export const AuxiliaryModelEntry = defineEntry<{
  kind: 'image' | 'classifier'; provider: string; model: string; at: number; durationMs: number
  status: 'succeeded' | 'failed' | 'stopped'; totalTokens?: number; cost?: number; billed?: boolean
}>('app.auxiliary-model')
