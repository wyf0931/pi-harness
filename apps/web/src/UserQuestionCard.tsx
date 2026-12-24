import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { Check, ChevronDown, ChevronUp, CircleAlert, HelpCircle, X } from 'lucide-react'
import type {
  UserQuestionAnswer,
  UserQuestionItem,
  UserQuestionMessage,
  UserQuestionReplyInput,
} from '../../../packages/protocol/index.ts'
import { isImeComposing } from './keyboard.ts'
import { useI18n } from './i18n/index.ts'

type DraftState = Record<string, {
  optionId?: string
  optionIds?: string[]
  customText?: string
  useCustom?: boolean
  text?: string
  confirmed?: boolean
  reason?: string
}>

function draftStorageKey(sessionId: number, questionId: string) {
  return `oma.hitl.draft.${sessionId}.${questionId}`
}

function buildInitialDraft(questions: readonly UserQuestionItem[]): DraftState {
  const draft: DraftState = {}
  for (const q of questions) {
    if (q.type === 'single_select') {
      draft[q.id] = typeof q.defaultValue === 'string'
        ? { optionId: q.defaultValue, useCustom: false, customText: '' }
        : { useCustom: false, customText: '' }
    } else if (q.type === 'multi_select') {
      draft[q.id] = Array.isArray(q.defaultValue)
        ? { optionIds: [...q.defaultValue], useCustom: false, customText: '' }
        : { optionIds: [], useCustom: false, customText: '' }
    } else if (q.type === 'text') {
      draft[q.id] = { text: typeof q.defaultValue === 'string' ? q.defaultValue : '' }
    } else if (q.type === 'confirm') {
      draft[q.id] = {
        confirmed: typeof q.defaultValue === 'boolean' ? q.defaultValue : undefined,
        reason: '',
      }
    }
  }
  return draft
}

function loadDraft(sessionId: number, questionId: string, questions: readonly UserQuestionItem[]): DraftState {
  const base = buildInitialDraft(questions)
  try {
    const raw = window.localStorage.getItem(draftStorageKey(sessionId, questionId))
    if (!raw) return base
    const parsed = JSON.parse(raw) as DraftState
    if (!parsed || typeof parsed !== 'object') return base
    return { ...base, ...parsed }
  } catch {
    return base
  }
}

function saveDraft(sessionId: number, questionId: string, draft: DraftState) {
  try {
    window.localStorage.setItem(draftStorageKey(sessionId, questionId), JSON.stringify(draft))
  } catch {
    // Ignore storage quota errors.
  }
}

function clearDraft(sessionId: number, questionId: string) {
  try {
    window.localStorage.removeItem(draftStorageKey(sessionId, questionId))
  } catch {
    // Ignore storage errors.
  }
}

function formatDuration(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined
  if (ms < 1000) return `${Math.round(ms)}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`
  const min = Math.floor(sec / 60)
  return `${min}m ${Math.round(sec % 60)}s`
}

function SingleSelectField({
  question,
  value,
  onChange,
  disabled,
}: {
  question: UserQuestionItem
  value: DraftState[string]
  onChange: (next: DraftState[string]) => void
  disabled: boolean
}) {
  const { t } = useI18n()
  const groupId = useId()
  const options = question.options ?? []
  const allowCustom = question.allowCustom !== false

  const handleRadioKeyDown = (event: KeyboardEvent<HTMLElement>, index: number) => {
    if (isImeComposing(event)) return
    const total = options.length + (allowCustom ? 1 : 0)
    let nextIndex = -1
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') nextIndex = (index + 1) % total
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') nextIndex = (index - 1 + total) % total
    if (nextIndex === -1) return
    event.preventDefault()
    if (nextIndex < options.length) {
      const opt = options[nextIndex]
      onChange({ ...value, optionId: opt.id, useCustom: false })
    } else {
      onChange({ ...value, optionId: undefined, useCustom: true })
    }
    const container = event.currentTarget.closest('[role="radiogroup"]')
    const target = container?.querySelectorAll<HTMLElement>('[role="radio"]')[nextIndex]
    target?.focus()
  }

  return (
    <div className="uq-options" role="radiogroup" aria-labelledby={groupId}>
      <span id={groupId} className="sr-only">{question.question}</span>
      {options.map((opt, index) => {
        const selected = !value?.useCustom && value?.optionId === opt.id
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            className={`uq-option${selected ? ' is-selected' : ''}`}
            onClick={() => onChange({ ...value, optionId: opt.id, useCustom: false })}
            onKeyDown={event => handleRadioKeyDown(event, index)}
          >
            <span className="uq-option-indicator" aria-hidden="true">
              {selected ? <span className="uq-radio-dot" /> : null}
            </span>
            <span className="uq-option-body">
              <span className="uq-option-title">
                <span>{opt.label}</span>
                {opt.recommended && (
                  <span className="badge badge-sm badge-primary badge-soft uq-recommended">{t('hitl.recommended')}</span>
                )}
              </span>
              {opt.description && <span className="uq-option-desc">{opt.description}</span>}
            </span>
          </button>
        )
      })}
      {allowCustom && (
        <div className={`uq-option uq-option-custom${value?.useCustom ? ' is-selected' : ''}`}>
          <button
            type="button"
            role="radio"
            aria-checked={Boolean(value?.useCustom)}
            disabled={disabled}
            className="uq-custom-trigger"
            onClick={() => onChange({ ...value, optionId: undefined, useCustom: true })}
            onKeyDown={event => handleRadioKeyDown(event, options.length)}
          >
            <span className="uq-option-indicator" aria-hidden="true">
              {value?.useCustom ? <span className="uq-radio-dot" /> : null}
            </span>
            <span className="uq-option-title">{t('hitl.otherOption')}</span>
          </button>
          {value?.useCustom && (
            <input
              type="text"
              className="uq-input"
              disabled={disabled}
              value={value?.customText ?? ''}
              placeholder={question.customPlaceholder ?? t('hitl.otherPlaceholder')}
              onChange={event => onChange({ ...value, optionId: undefined, useCustom: true, customText: event.target.value })}
              onKeyDown={event => {
                if (isImeComposing(event)) return
              }}
            />
          )}
        </div>
      )}
    </div>
  )
}

function MultiSelectField({
  question,
  value,
  onChange,
  disabled,
}: {
  question: UserQuestionItem
  value: DraftState[string]
  onChange: (next: DraftState[string]) => void
  disabled: boolean
}) {
  const { t } = useI18n()
  const options = question.options ?? []
  const selectedIds = new Set(value?.optionIds ?? [])
  const allowCustom = question.allowCustom !== false
  const max = question.maxSelections

  const toggle = (id: string) => {
    const next = new Set(selectedIds)
    if (next.has(id)) next.delete(id)
    else {
      const currentCount = next.size + (value?.useCustom && value?.customText?.trim() ? 1 : 0)
      if (max !== undefined && currentCount >= max) return
      next.add(id)
    }
    onChange({ ...value, optionIds: [...next] })
  }

  return (
    <div className="uq-options" role="group" aria-label={question.question}>
      {options.map(opt => {
        const checked = selectedIds.has(opt.id)
        const atLimit = !checked && max !== undefined && (selectedIds.size + (value?.useCustom && value?.customText?.trim() ? 1 : 0)) >= max
        return (
          <label
            key={opt.id}
            className={`uq-option${checked ? ' is-selected' : ''}${atLimit ? ' is-disabled' : ''}`}
          >
            <input
              type="checkbox"
              className="checkbox checkbox-xs uq-checkbox"
              checked={checked}
              disabled={disabled || atLimit}
              onChange={() => toggle(opt.id)}
            />
            <span className="uq-option-body">
              <span className="uq-option-title">
                <span>{opt.label}</span>
                {opt.recommended && (
                  <span className="badge badge-sm badge-primary badge-soft uq-recommended">{t('hitl.recommended')}</span>
                )}
              </span>
              {opt.description && <span className="uq-option-desc">{opt.description}</span>}
            </span>
          </label>
        )
      })}
      {allowCustom && (() => {
        const customAtLimit = !value?.useCustom && max !== undefined && selectedIds.size >= max
        return (
        <div className={`uq-option uq-option-custom${value?.useCustom ? ' is-selected' : ''}${customAtLimit ? ' is-disabled' : ''}`}>
          <label className="uq-custom-trigger">
            <input
              type="checkbox"
              className="checkbox checkbox-xs uq-checkbox"
              checked={Boolean(value?.useCustom)}
              disabled={disabled || customAtLimit}
              onChange={event => onChange({ ...value, useCustom: event.target.checked })}
            />
            <span className="uq-option-title">{t('hitl.otherOption')}</span>
          </label>
          {value?.useCustom && (
            <input
              type="text"
              className="uq-input"
              disabled={disabled}
              value={value?.customText ?? ''}
              placeholder={question.customPlaceholder ?? t('hitl.otherPlaceholder')}
              onChange={event => onChange({ ...value, useCustom: true, customText: event.target.value })}
              onKeyDown={event => {
                if (isImeComposing(event)) return
              }}
            />
          )}
        </div>
        )
      })()}
    </div>
  )
}

function TextField({
  question,
  value,
  onChange,
  disabled,
}: {
  question: UserQuestionItem
  value: DraftState[string]
  onChange: (next: DraftState[string]) => void
  disabled: boolean
}) {
  const { t } = useI18n()
  return (
    <div className="uq-text-field">
      {question.multiline ? (
        <textarea
          className="uq-textarea"
          rows={3}
          disabled={disabled}
          value={value?.text ?? ''}
          placeholder={question.placeholder ?? t('hitl.textPlaceholder')}
          onChange={event => onChange({ ...value, text: event.target.value })}
          onKeyDown={event => {
            if (isImeComposing(event)) return
          }}
        />
      ) : (
        <input
          type="text"
          className="uq-input"
          disabled={disabled}
          value={value?.text ?? ''}
          placeholder={question.placeholder ?? t('hitl.textPlaceholder')}
          onChange={event => onChange({ ...value, text: event.target.value })}
          onKeyDown={event => {
            if (isImeComposing(event)) return
          }}
        />
      )}
      {Boolean(question.examples?.length) && (
        <div className="uq-examples" aria-label={t('hitl.examples')}>
          <span className="uq-examples-label">{t('hitl.examples')}:</span>
          {question.examples?.map(example => (
            <button
              key={example}
              type="button"
              className="uq-example-chip"
              disabled={disabled}
              onClick={() => onChange({ ...value, text: example })}
            >
              {example}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function ConfirmField({
  question,
  value,
  onChange,
  disabled,
}: {
  question: UserQuestionItem
  value: DraftState[string]
  onChange: (next: DraftState[string]) => void
  disabled: boolean
}) {
  const { t } = useI18n()
  const confirmLabel = question.confirmLabel ?? t('hitl.confirmYes')
  const rejectLabel = question.rejectLabel ?? t('hitl.confirmNo')
  return (
    <div className="uq-confirm-field">
      <div
        className="uq-confirm-actions"
        role="radiogroup"
        aria-label={question.question}
        onKeyDown={event => {
          if (disabled || isImeComposing(event)) return
          if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
            event.preventDefault()
            const next = value?.confirmed === true ? false : true
            onChange({ ...value, confirmed: next })
            const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')
            buttons[next ? 0 : 1]?.focus()
          }
        }}
      >
        <button
          type="button"
          role="radio"
          aria-checked={value?.confirmed === true}
          disabled={disabled}
          className={`btn btn-sm${value?.confirmed === true ? ' btn-primary' : ' btn-ghost uq-confirm-choice'}`}
          onClick={() => onChange({ ...value, confirmed: true })}
        >
          <Check size={14} aria-hidden="true" />
          <span>{confirmLabel}</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={value?.confirmed === false}
          disabled={disabled}
          className={`btn btn-sm${value?.confirmed === false ? ' btn-error btn-soft' : ' btn-ghost uq-confirm-choice'}`}
          onClick={() => onChange({ ...value, confirmed: false })}
        >
          <X size={14} aria-hidden="true" />
          <span>{rejectLabel}</span>
        </button>
      </div>
      {question.allowReason !== false && (
        <input
          type="text"
          className="uq-input"
          disabled={disabled}
          value={value?.reason ?? ''}
          placeholder={t('hitl.reasonPlaceholder')}
          onChange={event => onChange({ ...value, reason: event.target.value })}
          onKeyDown={event => {
            if (isImeComposing(event)) return
          }}
        />
      )}
    </div>
  )
}

function formatAnswerText(
  question: UserQuestionItem,
  answer: UserQuestionAnswer | undefined,
  t: (key: 'hitl.confirmYes' | 'hitl.confirmNo' | 'hitl.skipped') => string,
): string {
  if (!answer) return t('hitl.skipped')
  if (answer.kind === 'single_select') {
    if (answer.customText && answer.label) return `${answer.label} (${answer.customText})`
    return answer.customText ?? answer.label ?? answer.optionId ?? t('hitl.skipped')
  }
  if (answer.kind === 'multi_select') {
    const parts = [...answer.labels]
    if (answer.customText) parts.push(answer.customText)
    return parts.length ? parts.join(', ') : t('hitl.skipped')
  }
  if (answer.kind === 'text') return answer.text || t('hitl.skipped')
  const base = answer.confirmed ? (question.confirmLabel ?? t('hitl.confirmYes')) : (question.rejectLabel ?? t('hitl.confirmNo'))
  return answer.reason ? `${base} — ${answer.reason}` : base
}

export function UserQuestionCard({
  sessionId,
  message,
  onReply,
}: {
  sessionId: number
  message: UserQuestionMessage
  onReply: (questionId: string, input: UserQuestionReplyInput) => Promise<void>
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<DraftState>(() => loadDraft(sessionId, message.questionId, message.questions))
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const inFlight = useRef(false)

  useEffect(() => {
    if (message.status !== 'pending') return
    setDraft(loadDraft(sessionId, message.questionId, message.questions))
  }, [sessionId, message.questionId, message.status])

  const updateQuestionDraft = (questionId: string, next: DraftState[string]) => {
    setError(null)
    setDraft(prev => {
      const updated = { ...prev, [questionId]: next }
      saveDraft(sessionId, message.questionId, updated)
      return updated
    })
  }

  const buildAnswers = (): { ok: true; answers: Record<string, UserQuestionAnswer> } | { ok: false; error: string } => {
    const answers: Record<string, UserQuestionAnswer> = {}
    for (const q of message.questions) {
      const d = draft[q.id] ?? {}
      const required = q.required !== false
      if (q.type === 'single_select') {
        const customText = d.useCustom ? d.customText?.trim() : undefined
        const opt = !d.useCustom && d.optionId ? q.options?.find(item => item.id === d.optionId) : undefined
        if (!opt && !customText) {
          if (required) return { ok: false, error: t('hitl.validationSelect', { question: q.header ?? q.question }) }
          continue
        }
        answers[q.id] = {
          kind: 'single_select',
          ...(opt ? { optionId: opt.id, label: opt.label } : {}),
          ...(customText ? { customText } : {}),
        }
      } else if (q.type === 'multi_select') {
        const customText = d.useCustom ? d.customText?.trim() : undefined
        const validOpts = (d.optionIds ?? [])
          .map(id => q.options?.find(item => item.id === id))
          .filter((item): item is NonNullable<typeof item> => Boolean(item))
        const total = validOpts.length + (customText ? 1 : 0)
        const min = q.minSelections ?? (required ? 1 : 0)
        if (total < min) {
          return { ok: false, error: t('hitl.validationMin', { count: String(min), question: q.header ?? q.question }) }
        }
        if (q.maxSelections !== undefined && total > q.maxSelections) {
          return { ok: false, error: t('hitl.validationMax', { count: String(q.maxSelections), question: q.header ?? q.question }) }
        }
        if (total === 0) continue
        answers[q.id] = {
          kind: 'multi_select',
          optionIds: validOpts.map(item => item.id),
          labels: validOpts.map(item => item.label),
          ...(customText ? { customText } : {}),
        }
      } else if (q.type === 'text') {
        const text = (d.text ?? '').trim()
        if (!text) {
          if (required) return { ok: false, error: t('hitl.validationText', { question: q.header ?? q.question }) }
          continue
        }
        answers[q.id] = { kind: 'text', text }
      } else if (q.type === 'confirm') {
        if (d.confirmed === undefined) {
          if (required) return { ok: false, error: t('hitl.validationConfirm', { question: q.header ?? q.question }) }
          continue
        }
        const reason = d.reason?.trim() || undefined
        answers[q.id] = {
          kind: 'confirm',
          confirmed: d.confirmed,
          ...(reason ? { reason } : {}),
        }
      }
    }
    return { ok: true, answers }
  }

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (inFlight.current || message.status !== 'pending') return
    const built = buildAnswers()
    if (!built.ok) {
      setError(built.error)
      return
    }
    inFlight.current = true
    setSubmitting(true)
    setError(null)
    try {
      await onReply(message.questionId, { action: 'submit', answers: built.answers })
      clearDraft(sessionId, message.questionId)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('hitl.submitFailed'))
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  const cancel = async () => {
    if (inFlight.current || message.status !== 'pending') return
    inFlight.current = true
    setSubmitting(true)
    setError(null)
    try {
      await onReply(message.questionId, { action: 'cancel' })
      clearDraft(sessionId, message.questionId)
      setConfirmCancel(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('hitl.submitFailed'))
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  const statusLabel = message.status === 'pending'
    ? t('hitl.statusPending')
    : message.status === 'answered'
      ? t('hitl.statusAnswered')
      : message.status === 'expired'
        ? t('hitl.statusExpired')
        : message.cancelledReason === 'stopped'
          ? t('hitl.statusStopped')
          : t('hitl.statusCancelled')

  const badgeTone = message.status === 'pending'
    ? 'badge-info'
    : message.status === 'answered'
      ? 'badge-success'
      : 'badge-ghost'

  const durationLabel = formatDuration(message.durationMs)

  if (message.status !== 'pending') {
    return (
      <section
        className={`uq-card is-${message.status}`}
        data-user-question={message.questionId}
        data-status={message.status}
        aria-label={message.title ?? t('hitl.cardTitle')}
      >
        <div className="uq-summary-row">
          <div className="uq-summary-head">
            <HelpCircle size={15} className="uq-icon" aria-hidden="true" />
            <span className="uq-title">{message.title ?? (message.questions.length === 1 ? message.questions[0].header ?? message.questions[0].question : t('hitl.cardTitle'))}</span>
            <span className={`badge badge-sm badge-soft ${badgeTone}`}>{statusLabel}</span>
            {durationLabel && <span className="uq-duration">{durationLabel}</span>}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-xs uq-collapse-btn"
            aria-expanded={expanded}
            onClick={() => setExpanded(prev => !prev)}
          >
            <span>{expanded ? t('hitl.hideDetails') : t('hitl.showDetails')}</span>
            {expanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
          </button>
        </div>
        {message.status === 'answered' && message.answers && (
          <dl className="uq-answer-list">
            {message.questions.map(q => (
              <div key={q.id} className="uq-answer-item">
                <dt>{q.header ?? q.question}</dt>
                <dd>{formatAnswerText(q, message.answers?.[q.id], t)}</dd>
              </div>
            ))}
          </dl>
        )}
        {expanded && (
          <div className="uq-details">
            {message.description && <p className="uq-desc">{message.description}</p>}
            {message.questions.map(q => (
              <div key={q.id} className="uq-detail-question">
                <p className="uq-question-text">{q.question}</p>
                {q.description && <p className="uq-question-desc">{q.description}</p>}
              </div>
            ))}
            {message.note && <p className="uq-note">{message.note}</p>}
          </div>
        )}
      </section>
    )
  }

  return (
    <form
      className="uq-card is-pending"
      data-user-question={message.questionId}
      data-status={message.status}
      aria-label={message.title ?? t('hitl.cardTitle')}
      onSubmit={event => void submit(event)}
      onKeyDown={event => {
        if (event.key === 'Enter' && message.questions.length > 1 && event.target instanceof HTMLInputElement && event.target.type === 'text') {
          if (!isImeComposing(event)) event.preventDefault()
          return
        }
        if (event.key === 'Escape') {
          if (isImeComposing(event)) return
          if (confirmCancel) {
            event.stopPropagation()
            setConfirmCancel(false)
          }
        }
      }}
    >
      <div className="uq-header">
        <div className="uq-header-main">
          <HelpCircle size={16} className="uq-icon" aria-hidden="true" />
          <span className="uq-title">{message.title ?? t('hitl.cardTitle')}</span>
        </div>
        <span className={`badge badge-sm badge-soft ${badgeTone}`}>{statusLabel}</span>
      </div>
      {message.description && <p className="uq-desc">{message.description}</p>}

      <div className="uq-questions">
        {message.questions.map(q => (
          <fieldset key={q.id} className="uq-fieldset">
            <legend className="uq-legend">
              {q.header && <span className="uq-header-chip">{q.header}</span>}
              <span className="uq-question-text">{q.question}</span>
              {q.required === false && <span className="uq-optional">{t('common.optional')}</span>}
            </legend>
            {q.description && <p className="uq-question-desc">{q.description}</p>}
            {q.type === 'multi_select' && (q.minSelections || q.maxSelections) && (
              <p className="uq-constraint">
                {q.minSelections && q.maxSelections
                  ? t('hitl.selectRange', { min: String(q.minSelections), max: String(q.maxSelections) })
                  : q.maxSelections
                    ? t('hitl.selectUpTo', { max: String(q.maxSelections) })
                    : t('hitl.selectAtLeast', { min: String(q.minSelections) })}
              </p>
            )}
            {q.type === 'single_select' && (
              <SingleSelectField
                question={q}
                value={draft[q.id]}
                onChange={next => updateQuestionDraft(q.id, next)}
                disabled={submitting}
              />
            )}
            {q.type === 'multi_select' && (
              <MultiSelectField
                question={q}
                value={draft[q.id]}
                onChange={next => updateQuestionDraft(q.id, next)}
                disabled={submitting}
              />
            )}
            {q.type === 'text' && (
              <TextField
                question={q}
                value={draft[q.id]}
                onChange={next => updateQuestionDraft(q.id, next)}
                disabled={submitting}
              />
            )}
            {q.type === 'confirm' && (
              <ConfirmField
                question={q}
                value={draft[q.id]}
                onChange={next => updateQuestionDraft(q.id, next)}
                disabled={submitting}
              />
            )}
          </fieldset>
        ))}
      </div>

      {error && (
        <p className="uq-error" role="alert">
          <CircleAlert size={14} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      <div className="uq-footer">
        {confirmCancel ? (
          <div className="uq-cancel-confirm">
            <span className="uq-cancel-hint">{t('hitl.cancelHint')}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={submitting}
              onClick={() => setConfirmCancel(false)}
            >
              {t('hitl.keepEditing')}
            </button>
            <button
              type="button"
              className="btn btn-error btn-soft btn-sm"
              disabled={submitting}
              onClick={() => void cancel()}
            >
              {t('hitl.confirmSkip')}
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={submitting}
              onClick={() => setConfirmCancel(true)}
            >
              {t('hitl.skip')}
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={submitting}
            >
              {submitting ? t('hitl.submitting') : t('hitl.submit')}
            </button>
          </>
        )}
      </div>
    </form>
  )
}
