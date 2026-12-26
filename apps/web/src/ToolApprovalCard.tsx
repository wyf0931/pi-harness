import { useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, CircleAlert, Clock, ShieldAlert, ShieldCheck, ShieldOff, X } from 'lucide-react'
import type { ToolApprovalDecisionInput, ToolApprovalMessage } from '../../../packages/protocol/index.ts'
import { isImeComposing } from './keyboard.ts'
import { useI18n } from './i18n/index.ts'

const PREVIEW_MAX_LINES = 6
const PREVIEW_MAX_CHARS = 320

function formatDuration(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined
  if (ms < 1000) return `${Math.round(ms)}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`
  const min = Math.floor(sec / 60)
  return `${min}m ${Math.round(sec % 60)}s`
}

function previewSnippet(text: string): { short: string; truncated: boolean } {
  const lines = text.split('\n')
  if (lines.length <= PREVIEW_MAX_LINES && text.length <= PREVIEW_MAX_CHARS) {
    return { short: text, truncated: false }
  }
  const clippedLines = lines.slice(0, PREVIEW_MAX_LINES).join('\n')
  const short = clippedLines.length > PREVIEW_MAX_CHARS
    ? `${clippedLines.slice(0, PREVIEW_MAX_CHARS)}…`
    : `${clippedLines}\n…`
  return { short, truncated: true }
}

export function ToolApprovalCard({
  message,
  onDecide,
}: {
  message: ToolApprovalMessage
  onDecide: (approvalId: string, input: ToolApprovalDecisionInput) => Promise<void>
}) {
  const { t } = useI18n()
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [argsExpanded, setArgsExpanded] = useState(false)
  const [detailsExpanded, setDetailsExpanded] = useState(false)
  const inFlight = useRef(false)

  const decide = async (action: 'approve' | 'deny') => {
    if (inFlight.current || message.status !== 'pending') return
    inFlight.current = true
    setSubmitting(action)
    setError(null)
    try {
      const trimmedNote = note.trim()
      await onDecide(message.approvalId, {
        action,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : t('approval.submitFailed'))
    } finally {
      inFlight.current = false
      setSubmitting(null)
    }
  }

  const statusLabel = message.status === 'pending'
    ? t('approval.statusPending')
    : message.status === 'approved'
      ? t('approval.statusApproved')
      : message.status === 'denied'
        ? t('approval.statusDenied')
        : message.status === 'expired'
          ? t('approval.statusExpired')
          : t('approval.statusCancelled')

  const badgeTone = message.status === 'pending'
    ? 'badge-warning'
    : message.status === 'approved'
      ? 'badge-success'
      : message.status === 'denied'
        ? 'badge-error'
        : 'badge-ghost'

  const durationLabel = message.decidedAt !== undefined
    ? formatDuration(Math.max(0, message.decidedAt - message.createdAt))
    : undefined

  if (message.status !== 'pending') {
    const StatusIcon = message.status === 'approved'
      ? ShieldCheck
      : message.status === 'expired'
        ? Clock
        : ShieldOff
    return (
      <section
        className={`ta-card is-${message.status}`}
        data-tool-approval={message.approvalId}
        data-status={message.status}
        aria-label={message.summary}
      >
        <div className="ta-summary-row">
          <div className="ta-summary-head">
            <StatusIcon size={15} className={`ta-icon is-${message.status}`} aria-hidden="true" />
            <span className="ta-title">{message.summary}</span>
            <span className={`badge badge-sm badge-soft ${badgeTone}`}>{statusLabel}</span>
            {durationLabel && <span className="ta-duration">{durationLabel}</span>}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-xs ta-collapse-btn"
            aria-expanded={detailsExpanded}
            onClick={() => setDetailsExpanded(prev => !prev)}
          >
            <span>{detailsExpanded ? t('approval.hideDetails') : t('approval.showDetails')}</span>
            {detailsExpanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
          </button>
        </div>
        {message.decisionNote && !detailsExpanded && (
          <p className="ta-note">{message.decisionNote}</p>
        )}
        {detailsExpanded && (
          <div className="ta-details">
            <dl className="ta-meta-grid">
              <div className="ta-meta-item">
                <dt>{t('approval.workspace')}</dt>
                <dd>{message.workspace}</dd>
              </div>
              <div className="ta-meta-item">
                <dt>{t('approval.operation')}</dt>
                <dd>{message.action} <span className="ta-tool-code">{message.toolName}</span></dd>
              </div>
              {message.target && (
                <div className="ta-meta-item">
                  <dt>{t('approval.target')}</dt>
                  <dd className="ta-target-value">{message.target}</dd>
                </div>
              )}
            </dl>
            {message.decisionNote && <p className="ta-note">{message.decisionNote}</p>}
            {message.argsPreview && (
              <pre className="ta-args">{message.argsPreview}</pre>
            )}
          </div>
        )}
      </section>
    )
  }

  const remainingMs = Math.max(0, message.expiresAt - Date.now())
  const remainingHours = Math.ceil(remainingMs / (60 * 60 * 1000))
  const remainingMinutes = Math.ceil(remainingMs / (60 * 1000))
  const expiryHint = remainingMs <= 0
    ? t('approval.statusExpired')
    : remainingMs >= 60 * 60 * 1000
      ? t('approval.expiresInHours', { count: String(remainingHours) })
      : remainingMs >= 60 * 1000
        ? t('approval.expiresInMinutes', { count: String(remainingMinutes) })
        : t('approval.expiresSoon')

  const { short: shortArgs, truncated: argsTruncated } = previewSnippet(message.argsPreview)

  return (
    <section
      className="ta-card is-pending"
      data-tool-approval={message.approvalId}
      data-status={message.status}
      aria-label={t('approval.cardTitle')}
    >
      <div className="ta-header">
        <div className="ta-header-main">
          <ShieldAlert size={16} className="ta-icon is-pending" aria-hidden="true" />
          <span className="ta-title">{t('approval.cardTitle')}</span>
          <span className="ta-tool-chip">{message.toolName}</span>
        </div>
        <span className={`badge badge-sm badge-soft ${badgeTone}`}>{statusLabel}</span>
      </div>

      <dl className="ta-meta-grid">
        <div className="ta-meta-item">
          <dt>{t('approval.workspace')}</dt>
          <dd>{message.workspace}</dd>
        </div>
        <div className="ta-meta-item">
          <dt>{t('approval.operation')}</dt>
          <dd>{message.action}</dd>
        </div>
        {message.target && (
          <div className="ta-meta-item ta-meta-full">
            <dt>{t('approval.target')}</dt>
            <dd className="ta-target-value">{message.target}</dd>
          </div>
        )}
      </dl>

      {message.argsPreview && (
        <div className="ta-args-wrap">
          <div className="ta-args-head">
            <span className="ta-args-label">{t('approval.arguments')}</span>
            {argsTruncated && (
              <button
                type="button"
                className="btn btn-ghost btn-xs ta-collapse-btn"
                aria-expanded={argsExpanded}
                onClick={() => setArgsExpanded(prev => !prev)}
              >
                <span>{argsExpanded ? t('approval.showLess') : t('approval.showMore')}</span>
                {argsExpanded ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
              </button>
            )}
          </div>
          <pre className="ta-args">{argsExpanded ? message.argsPreview : shortArgs}</pre>
        </div>
      )}

      <div className="ta-note-row">
        <input
          type="text"
          className="ta-input"
          value={note}
          disabled={submitting !== null}
          placeholder={t('approval.notePlaceholder')}
          aria-label={t('approval.notePlaceholder')}
          onChange={event => {
            setError(null)
            setNote(event.target.value)
          }}
          onKeyDown={event => {
            if (isImeComposing(event)) return
          }}
        />
      </div>

      {error && (
        <p className="ta-error" role="alert">
          <CircleAlert size={14} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      <div className="ta-footer">
        <span className="ta-expiry">
          <Clock size={12} aria-hidden="true" />
          <span>{expiryHint}</span>
        </span>
        <div className="ta-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={submitting !== null}
            onClick={() => void decide('deny')}
          >
            <X size={14} aria-hidden="true" />
            <span>{submitting === 'deny' ? t('approval.denying') : t('approval.deny')}</span>
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={submitting !== null}
            onClick={() => void decide('approve')}
          >
            <Check size={14} aria-hidden="true" />
            <span>{submitting === 'approve' ? t('approval.allowing') : t('approval.allowOnce')}</span>
          </button>
        </div>
      </div>
    </section>
  )
}
