import { useEffect, useState } from 'react'
import { Check, Copy, FlaskConical, GitBranch, RefreshCw, ThumbsDown, ThumbsUp } from 'lucide-react'
import type { AssistantMessage, ReplyVote, Session } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { useHarnessLab } from './plugins.tsx'
import { SaveToEvalDialog } from './SaveToEvalDialog.tsx'
import { useToast } from './Toast.tsx'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

export function ReplyActions({
  sessionId,
  message,
  forkDisabledReason,
  onForked,
  onRegenerate,
  variant = 'latest',
}: {
  sessionId: number
  message: AssistantMessage
  forkDisabledReason?: string
  onForked?: (session: Session) => void
  onRegenerate?: () => Promise<void>
  variant?: 'latest' | 'earlier'
}) {
  const { locale, t, formatReplyTimestamp } = useI18n()
  const toast = useToast()
  const developerTools = useHarnessLab()
  const isLatest = variant === 'latest'
  const [vote, setVote] = useState<ReplyVote | null>(null)
  const [loading, setLoading] = useState(isLatest)
  const [saving, setSaving] = useState(false)
  const [forking, setForking] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const { copy, status: copyStatus } = useClipboardFeedback()
  const copied = copyStatus === 'copied'
  const [feedbackError, setFeedbackError] = useState('')
  const [forkError, setForkError] = useState('')
  const [regenerateError, setRegenerateError] = useState('')
  const [savingEval, setSavingEval] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const { id, text, createdAt } = message

  useEffect(() => {
    if (!isLatest) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      if (timer !== undefined) clearTimeout(timer)
      const current = new Date()
      setNow(current)
      const nextMidnight = new Date(current.getFullYear(), current.getMonth(), current.getDate() + 1, 0, 0, 0, 50)
      timer = setTimeout(schedule, Math.max(1000, nextMidnight.getTime() - current.getTime()))
    }
    schedule()
    const resync = () => { if (document.visibilityState !== 'hidden') schedule() }
    document.addEventListener('visibilitychange', resync)
    window.addEventListener('focus', resync)
    return () => {
      if (timer !== undefined) clearTimeout(timer)
      document.removeEventListener('visibilitychange', resync)
      window.removeEventListener('focus', resync)
    }
  }, [isLatest])

  useEffect(() => {
    if (!isLatest) return
    let active = true
    void api.feedback(sessionId, id).then(({ feedback }) => {
      if (active) setVote(feedback?.vote ?? null)
    }).catch(cause => {
      if (active) setFeedbackError(errorText(cause))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [sessionId, id, isLatest])

  async function rate(next: ReplyVote) {
    if (loading || saving) return
    setSaving(true)
    setFeedbackError('')
    try {
      const { feedback } = await api.feedback(sessionId, id, { vote: vote === next ? null : next })
      setVote(feedback?.vote ?? null)
    } catch (cause) {
      const msg = errorText(cause)
      setFeedbackError(msg)
      toast.error(msg)
    }
    finally { setSaving(false) }
  }

  async function fork() {
    if (forking || forkDisabledReason || !onForked) return
    setForking(true)
    setForkError('')
    try {
      const child = await api.forkSession(sessionId, id)
      onForked(child)
    } catch (cause) {
      const msg = errorText(cause)
      setForkError(msg)
      toast.error(msg)
    } finally {
      setForking(false)
    }
  }

  async function regenerate() {
    if (regenerating || !onRegenerate) return
    setRegenerating(true)
    setRegenerateError('')
    try {
      await onRegenerate()
    } catch (cause) {
      const msg = errorText(cause)
      setRegenerateError(msg)
      toast.error(msg)
    } finally {
      setRegenerating(false)
    }
  }

  async function handleCopy() {
    const ok = await copy(text)
    if (ok) toast.success(t('chat.replyCopied'))
    else toast.error(t('chat.copyReplyFailed'))
  }

  const forkLabel = forking ? t('chat.forkingReply') : forkDisabledReason ?? t('chat.forkReply')
  const regenerateLabel = regenerating ? t('chat.regeneratingReply') : t('chat.regenerateReply')

  return <>
    <div
      className={isLatest ? 'reply-actions' : 'reply-actions reply-actions-earlier'}
      role="group"
      aria-label={t('chat.replyActionsAria')}
    >
      <button className="btn btn-ghost icon-button" type="button" aria-label={copied ? t('chat.replyCopied') : t('chat.copyReply')}
        title={copied ? t('chat.replyCopied') : t('chat.copyReply')} onClick={() => void handleCopy()}>
        {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      </button>
      {onForked && <button className="btn btn-ghost icon-button" type="button" aria-label={forkLabel}
        title={forkLabel} aria-busy={forking || undefined} disabled={Boolean(forkDisabledReason) || forking}
        onClick={() => void fork()}>
        {forking ? <span className="loading loading-spinner loading-xs" aria-hidden="true" /> : <GitBranch size={15} aria-hidden="true" />}
      </button>}
      {isLatest && onRegenerate && <button className="btn btn-ghost icon-button" type="button" aria-label={regenerateLabel}
        title={regenerateLabel} aria-busy={regenerating || undefined} disabled={regenerating}
        onClick={() => void regenerate()}>
        {regenerating ? <span className="loading loading-spinner loading-xs" aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}
      </button>}
      {isLatest && ([{ value: 'up', label: t('chat.likeReply'), Icon: ThumbsUp }, { value: 'down', label: t('chat.dislikeReply'), Icon: ThumbsDown }] as const)
        .map(({ value, label, Icon }) => <button key={value} className={`btn btn-ghost icon-button${vote === value ? ' btn-active' : ''}`}
          type="button" aria-label={label} title={label} aria-pressed={vote === value}
          aria-disabled={loading || saving} onClick={() => void rate(value)}>
          <Icon size={15} fill={vote === value ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>)}
      {isLatest && developerTools && <button className="btn btn-ghost icon-button" type="button" aria-label={t('chat.saveToEval')}
        title={t('chat.saveToEval')} onClick={() => setSavingEval(true)}>
        <FlaskConical size={15} aria-hidden="true" />
      </button>}
      {isLatest && <time dateTime={new Date(createdAt).toISOString()} data-locale={locale}>
        {formatReplyTimestamp(createdAt, now)}
      </time>}
    </div>
    <span className="sr-only" role="status">{copied ? t('chat.replyCopied') : ''}</span>
    {copyStatus === 'failed' && <p role="alert">{t('chat.copyReplyFailed')}</p>}
    {feedbackError && <p role="alert">{feedbackError}</p>}
    {forkError && <p role="alert">{forkError}</p>}
    {regenerateError && <p role="alert">{regenerateError}</p>}
    {savingEval && <SaveToEvalDialog sessionId={sessionId} messageId={id} close={() => setSavingEval(false)} />}
  </>
}
