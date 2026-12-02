import { useEffect, useId, useRef, useState } from 'react'
import { Check, Copy, ThumbsDown, ThumbsUp } from 'lucide-react'
import type { AssistantMessage, ReplyVote } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText } from './control-ui.tsx'

const tokenCount = new Intl.NumberFormat()
const compactTokens = new Intl.NumberFormat(undefined, { notation: 'compact' })

export function ReplyActions({ sessionId, message }: { sessionId: number; message: AssistantMessage }) {
  const [vote, setVote] = useState<ReplyVote | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')
  const [feedbackError, setFeedbackError] = useState('')
  const [usageOpen, setUsageOpen] = useState(false)
  const usageId = useId()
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

  useEffect(() => {
    if (usageOpen) usagePanel.current?.scrollIntoView({ block: 'nearest' })
  }, [usageOpen])

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setCopyError('')
    } catch { setCopyError('Could not copy the reply.') }
  }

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
        title={copied ? 'Reply copied' : 'Copy reply'} onClick={() => void copy()}>
        {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      </button>
      {([{ value: 'up', label: 'Like reply', Icon: ThumbsUp }, { value: 'down', label: 'Dislike reply', Icon: ThumbsDown }] as const)
        .map(({ value, label, Icon }) => <button key={value} className={`btn btn-ghost icon-button${vote === value ? ' btn-active' : ''}`}
          type="button" aria-label={label} title={label} aria-pressed={vote === value}
          aria-disabled={loading || saving} onClick={() => void rate(value)}><Icon size={15} aria-hidden="true" /></button>)}
      {usage && <button className="btn btn-ghost btn-sm" type="button" aria-expanded={usageOpen} aria-controls={usageId}
        onClick={() => setUsageOpen(open => !open)}>Usage {compactTokens.format(usage.totalTokens)} tok</button>}
      <time dateTime={new Date(createdAt).toISOString()}>{new Date(createdAt).toLocaleString()}</time>
    </div>
    {usage && <div id={usageId} ref={usagePanel} hidden={!usageOpen} className="card card-border card-sm reply-usage" role="region" aria-label="Reply usage">
      <dl className="card-body">
        <dt>Total tokens</dt><dd>{tokenCount.format(usage.totalTokens)}</dd>
        <dt>Provider</dt><dd>{usage.provider}</dd>
        <dt>Model</dt><dd>{usage.model}</dd>
        <dt>Uncached input</dt><dd>{tokenCount.format(usage.input)}</dd>
        <dt>Output</dt><dd>{tokenCount.format(usage.output)}</dd>
      </dl>
    </div>}
    {copyError && <p role="alert">{copyError}</p>}
    {feedbackError && <p role="alert">{feedbackError}</p>}
  </>
}
