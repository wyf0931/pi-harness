import type { RunOutcome } from '../../../packages/protocol/index.ts'
import { getLocale, translate, useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'

const statusInfo: Record<RunOutcome['status'], [MessageKey, string]> = {
  starting: ['run.status.starting', 'badge-ghost'],
  running: ['run.status.running', 'badge-info'],
  succeeded: ['run.status.succeeded', 'badge-success'],
  failed: ['run.status.failed', 'badge-error'],
  stopped: ['run.status.stopped', 'badge-ghost'],
  interrupted: ['run.status.interrupted', 'badge-warning'],
  unknown: ['run.status.unknown', 'badge-ghost'],
}

const reasonKeys: Record<NonNullable<RunOutcome['reason']>, MessageKey> = {
  'workspace-unavailable': 'run.reason.workspace-unavailable',
  'profile-unavailable': 'run.reason.profile-unavailable',
  'dispatch-failed': 'run.reason.dispatch-failed',
  'not-admitted': 'run.reason.not-admitted',
  'model-unavailable': 'run.reason.model-unavailable',
  'model-failed': 'run.reason.model-failed',
  'turn-limit': 'run.reason.turn-limit',
  'context-reset': 'run.reason.context-reset',
  'runtime-failed': 'run.reason.runtime-failed',
  restart: 'run.reason.restart',
  'no-answer': 'run.reason.no-answer',
}

export function RunStatus({ outcome }: { outcome: RunOutcome }) {
  const { t } = useI18n()
  const [labelKey, style] = statusInfo[outcome.status]
  return <span className={'badge badge-soft run-badge ' + style} data-run-status={outcome.status}>{t(labelKey)}</span>
}

export function runNote(outcome: RunOutcome) {
  const locale = getLocale()
  if (outcome.reason) return translate(locale, reasonKeys[outcome.reason])
  if (outcome.status === 'running' && outcome.answerCommitted) return translate(locale, 'run.replySavedFinishing')
}

export function RunTime({ at }: { at: number | undefined }) {
  const { t, formatDateTime } = useI18n()
  if (at === undefined) return <span className="control-muted">{t('common.unavailable')}</span>
  const time = new Date(at)
  return <time dateTime={time.toISOString()}>{formatDateTime(time, { dateStyle: 'medium', timeStyle: 'short' })}</time>
}

export function runDuration(start: number | undefined, end: number | undefined) {
  if (start === undefined || end === undefined || end < start) return
  const milliseconds = end - start
  return milliseconds < 1000 ? `${milliseconds} ms` : `${(milliseconds / 1000).toFixed(1)} s`
}
