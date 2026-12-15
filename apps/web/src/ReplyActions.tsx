import { useEffect, useId, useRef, useState } from 'react'
import { Check, Copy, FlaskConical, ThumbsDown, ThumbsUp } from 'lucide-react'
import type { AssistantMessage, ReplyVote } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText } from './control-ui.tsx'
import { SaveToEvalDialog } from './SaveToEvalDialog.tsx'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

const tokenCount = new Intl.NumberFormat()
const compactTokens = new Intl.NumberFormat('en-US', { notation: 'compact' })

export function ReplyActions({ sessionId, message }: { sessionId: number; message: AssistantMessage }) {
  const [vote, setVote] = useState<ReplyVote | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const { copy, status: copyStatus } = useClipboardFeedback()
  const copied = copyStatus === 'copied'
  const [feedbackError, setFeedbackError] = useState('')
  const [usageOpen, setUsageOpen] = useState(false)
  const [savingEval, setSavingEval] = useState(false)
  const usageId = useId()
  const usageTrigger = useRef<HTMLButtonElement>(null)
  const usagePanel = useRef<HTMLDivElement>(null)
  const { id, text, usage, createdAt } = message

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
    window.addEventListener('resize', positionUsage)
    window.addEventListener('scroll', positionUsage, true)
    return () => {
      window.removeEventListener('resize', positionUsage)
      window.removeEventListener('scroll', positionUsage, true)
    }
  }, [usageOpen])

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
    <div className="reply-actions" role="group" aria-label="Reply actions">
      <button className="btn btn-ghost icon-button" type="button" aria-label={copied ? 'Reply copied' : 'Copy reply'}
        title={copied ? 'Reply copied' : 'Copy reply'} onClick={() => void copy(text)}>
        {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      </button>
      {([{ value: 'up', label: 'Like reply', Icon: ThumbsUp }, { value: 'down', label: 'Dislike reply', Icon: ThumbsDown }] as const)
        .map(({ value, label, Icon }) => <button key={value} className={`btn btn-ghost icon-button${vote === value ? ' btn-active' : ''}`}
          type="button" aria-label={label} title={label} aria-pressed={vote === value}
          aria-disabled={loading || saving} onClick={() => void rate(value)}>
          <Icon size={15} fill={vote === value ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>)}
      <button className="btn btn-ghost icon-button" type="button" aria-label="Save to eval dataset"
        title="Save to eval dataset" onClick={() => setSavingEval(true)}>
        <FlaskConical size={15} aria-hidden="true" />
      </button>
      {usage && <button ref={usageTrigger} className="btn btn-ghost btn-sm reply-usage-trigger" type="button"
        popoverTarget={usageId} aria-expanded={usageOpen} aria-controls={usageId} onClick={positionUsage}>
        {compactTokens.format(usage.totalTokens).replace(/K$/, 'k')} tokens
      </button>}
      <time dateTime={new Date(createdAt).toISOString()}>{new Date(createdAt).toLocaleString()}</time>
    </div>
    {usage && <div id={usageId} ref={usagePanel} popover="auto" className="card card-border card-sm reply-usage"
      role="region" aria-label="Reply usage" onToggle={event => {
        const open = event.newState === 'open'
        if (open) positionUsage()
        setUsageOpen(open)
      }}>
      <dl className="card-body">
        <dt>Total tokens</dt><dd>{tokenCount.format(usage.totalTokens)}</dd>
        <dt>Provider</dt><dd title={usage.provider}>{usage.provider}</dd>
        <dt>Model</dt><dd title={usage.model}>{usage.model}</dd>
        <dt>Uncached input</dt><dd>{tokenCount.format(usage.input)}</dd>
        <dt>Output</dt><dd>{tokenCount.format(usage.output)}</dd>
      </dl>
    </div>}
    <span className="sr-only" role="status">{copied ? 'Reply copied' : ''}</span>
    {copyStatus === 'failed' && <p role="alert">Could not copy the reply.</p>}
    {feedbackError && <p role="alert">{feedbackError}</p>}
    {savingEval && <SaveToEvalDialog sessionId={sessionId} messageId={id} close={() => setSavingEval(false)} />}
  </>
}
