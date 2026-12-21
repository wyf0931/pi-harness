import { useEffect, useId, useRef, useState } from 'react'
import { Check, Copy, FlaskConical, ThumbsDown, ThumbsUp } from 'lucide-react'
import type { AssistantMessage, ReplyVote } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { controls } from './control-api.ts'
import { errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { SaveToEvalDialog } from './SaveToEvalDialog.tsx'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

export function ReplyActions({ sessionId, message }: { sessionId: number; message: AssistantMessage }) {
  const { locale, t, formatNumber, formatReplyTimestamp } = useI18n()
  const [vote, setVote] = useState<ReplyVote | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const { copy, status: copyStatus } = useClipboardFeedback()
  const copied = copyStatus === 'copied'
  const [feedbackError, setFeedbackError] = useState('')
  const [usageOpen, setUsageOpen] = useState(false)
  const [providerName, setProviderName] = useState<string>()
  const [savingEval, setSavingEval] = useState(false)
  const usageId = useId()
  const usageTrigger = useRef<HTMLButtonElement>(null)
  const usagePanel = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(() => new Date())
  const { id, text, usage, createdAt } = message
  const provider = usage?.provider
  const providerLabel = providerName ?? t('common.loading')

  useEffect(() => {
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
  }, [])

  useEffect(() => {
    if (!usageOpen || !provider) return
    let active = true
    void controls.models().then(({ providers }) => {
      if (active) setProviderName(providers.find(item => item.id === provider)?.name ?? provider)
    }).catch(() => {
      if (active) setProviderName(provider)
    })
    return () => { active = false }
  }, [usageOpen, provider])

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

  function positionUsage() {
    const trigger = usageTrigger.current
    const panel = usagePanel.current
    if (!trigger || !panel) return
    const { top, left } = trigger.getBoundingClientRect()
    const width = panel.getBoundingClientRect().width
    panel.style.left = Math.max(8, Math.min(left, window.innerWidth - width - 8)) + 'px'
    panel.style.bottom = window.innerHeight - top + 8 + 'px'
    panel.style.maxHeight = Math.max(0, top - 16) + 'px'
  }

  useEffect(() => {
    if (!usageOpen) return
    positionUsage()
    window.addEventListener('resize', positionUsage)
    window.addEventListener('scroll', positionUsage, true)
    return () => {
      window.removeEventListener('resize', positionUsage)
      window.removeEventListener('scroll', positionUsage, true)
    }
  }, [usageOpen, providerLabel])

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

  const compactTokenText = usage
    ? formatNumber(usage.totalTokens, { notation: 'compact' }).replace(/K$/, 'k')
    : ''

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
      {usage && <button ref={usageTrigger} className="btn btn-ghost btn-sm reply-usage-trigger" type="button"
        popoverTarget={usageId} aria-expanded={usageOpen} aria-controls={usageId} onClick={positionUsage}>
        {t('chat.tokensUsage', { total: compactTokenText })}
      </button>}
      <time dateTime={new Date(createdAt).toISOString()} data-locale={locale}>
        {formatReplyTimestamp(createdAt, now)}
      </time>
    </div>
    {usage && <div id={usageId} ref={usagePanel} popover="auto" className="card card-border card-sm reply-usage"
      role="region" aria-label={t('chat.replyUsageAria')} onToggle={event => {
        const open = event.newState === 'open'
        if (open) positionUsage()
        else setProviderName(undefined)
        setUsageOpen(open)
      }}>
      <dl className="card-body">
        <dt>{t('chat.totalTokens')}</dt><dd>{formatNumber(usage.totalTokens)}</dd>
        <dt>{t('chat.provider')}</dt><dd title={providerName}>{providerLabel}</dd>
        <dt>{t('chat.model')}</dt><dd title={usage.model}>{usage.model}</dd>
        <dt>{t('chat.uncachedInput')}</dt><dd>{formatNumber(usage.input)}</dd>
        <dt>{t('chat.output')}</dt><dd>{formatNumber(usage.output)}</dd>
      </dl>
    </div>}
    <span className="sr-only" role="status">{copied ? t('chat.replyCopied') : ''}</span>
    {copyStatus === 'failed' && <p role="alert">{t('chat.copyReplyFailed')}</p>}
    {feedbackError && <p role="alert">{feedbackError}</p>}
    {savingEval && <SaveToEvalDialog sessionId={sessionId} messageId={id} close={() => setSavingEval(false)} />}
  </>
}
