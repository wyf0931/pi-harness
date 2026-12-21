import { useEffect, useState } from 'react'
import { Check, Copy, FlaskConical, ThumbsDown, ThumbsUp } from 'lucide-react'
import type { AssistantMessage, ReplyVote } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { SaveToEvalDialog } from './SaveToEvalDialog.tsx'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

export function ReplyActions({ sessionId, message }: { sessionId: number; message: AssistantMessage }) {
  const { locale, t, formatDateTime } = useI18n()
  const [vote, setVote] = useState<ReplyVote | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const { copy, status: copyStatus } = useClipboardFeedback()
  const copied = copyStatus === 'copied'
  const [feedbackError, setFeedbackError] = useState('')
  const [savingEval, setSavingEval] = useState(false)
  const { id, text, createdAt } = message

  useEffect(() => {
    let active = true
    void api.feedback(sessionId, id).then(({ feedback }) => {
      if (active) setVote(feedback?.vote ?? null)
    }).catch(cause => {
      if (active) setFeedbackError(errorText(cause))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [sessionId, id])

  async function rate(next: ReplyVote) {
    if (loading || saving) return
    setSaving(true)
    setFeedbackError('')
    try {
      const { feedback } = await api.feedback(sessionId, id, { vote: vote === next ? null : next })
      setVote(feedback?.vote ?? null)
    } catch (cause) { setFeedbackError(errorText(cause)) }
    finally { setSaving(false) }
  }

  return <>
    <div className="reply-actions" role="group" aria-label={t('chat.replyActionsAria')}>
      <button className="btn btn-ghost icon-button" type="button" aria-label={copied ? t('chat.replyCopied') : t('chat.copyReply')}
        title={copied ? t('chat.replyCopied') : t('chat.copyReply')} onClick={() => void copy(text)}>
        {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      </button>
      {([{ value: 'up', label: t('chat.likeReply'), Icon: ThumbsUp }, { value: 'down', label: t('chat.dislikeReply'), Icon: ThumbsDown }] as const)
        .map(({ value, label, Icon }) => <button key={value} className={`btn btn-ghost icon-button${vote === value ? ' btn-active' : ''}`}
          type="button" aria-label={label} title={label} aria-pressed={vote === value}
          aria-disabled={loading || saving} onClick={() => void rate(value)}>
          <Icon size={15} fill={vote === value ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>)}
      <button className="btn btn-ghost icon-button" type="button" aria-label={t('chat.saveToEval')}
        title={t('chat.saveToEval')} onClick={() => setSavingEval(true)}>
        <FlaskConical size={15} aria-hidden="true" />
      </button>
      <time dateTime={new Date(createdAt).toISOString()} data-locale={locale}>
        {formatDateTime(createdAt, { dateStyle: 'medium', timeStyle: 'short' })}
      </time>
    </div>
    <span className="sr-only" role="status">{copied ? t('chat.replyCopied') : ''}</span>
    {copyStatus === 'failed' && <p role="alert">{t('chat.copyReplyFailed')}</p>}
    {feedbackError && <p role="alert">{feedbackError}</p>}
    {savingEval && <SaveToEvalDialog sessionId={sessionId} messageId={id} close={() => setSavingEval(false)} />}
  </>
}
