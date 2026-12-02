import type { RunOutcome } from '../../../packages/protocol/index.ts'

const statuses: Record<RunOutcome['status'], [string, string]> = {
  starting: ['Starting', 'badge-ghost'],
  running: ['Running', 'badge-info'],
  succeeded: ['Succeeded', 'badge-success'],
  failed: ['Failed', 'badge-error'],
  stopped: ['Stopped', 'badge-ghost'],
  interrupted: ['Interrupted', 'badge-warning'],
  unknown: ['Unknown', 'badge-ghost'],
}

const reasons: Record<NonNullable<RunOutcome['reason']>, string> = {
  'workspace-unavailable': 'The workspace was unavailable.',
  'dispatch-failed': 'The Host could not submit the task.',
  'not-admitted': 'Pi has no recorded submission for this run.',
  'model-unavailable': 'The selected model was unavailable.',
  'model-failed': 'The model request failed.',
  'turn-limit': 'The run reached its tool round limit.',
  'context-reset': 'The conversation context was reset.',
  'runtime-failed': 'The durable task failed.',
  restart: 'The Host interrupted this run.',
  'no-answer': 'The run ended without an answer.',
}

export function RunStatus({ outcome }: { outcome: RunOutcome }) {
  const [label, style] = statuses[outcome.status]
  return <span className={'badge badge-soft run-badge ' + style} data-run-status={outcome.status}>{label}</span>
}

export function runNote(outcome: RunOutcome) {
  if (outcome.reason) return reasons[outcome.reason]
  if (outcome.status === 'running' && outcome.answerCommitted) return 'Reply saved. Finishing run.'
}

export function RunTime({ at }: { at: number | undefined }) {
  if (at === undefined) return <span className="control-muted">Unavailable</span>
  const time = new Date(at)
  return <time dateTime={time.toISOString()}>{time.toLocaleString()}</time>
}

export function runDuration(start: number | undefined, end: number | undefined) {
  if (start === undefined || end === undefined || end < start) return
  const milliseconds = end - start
  return milliseconds < 1000 ? `${milliseconds} ms` : `${(milliseconds / 1000).toFixed(1)} s`
}
