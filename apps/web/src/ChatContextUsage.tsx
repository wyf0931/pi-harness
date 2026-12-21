import { useEffect, useId, useRef, useState } from 'react'
import type { ContextUsage, ModelChoice } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { useI18n } from './i18n/index.ts'

const compactFormat = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

function count(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function positiveWindow(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

export function compactContextCount(value: number) {
  const total = count(value)
  if (total <= 0) return '0'
  return compactFormat.format(total)
}

export function ChatContextUsage({ contextUsage, choice, catalogRevision }: {
  contextUsage?: ContextUsage
  choice?: ModelChoice
  catalogRevision?: object
}) {
  const { t, formatNumber } = useI18n()
  const [open, setOpen] = useState(false)
  const [catalog, setCatalog] = useState<{ key: string; contextWindow?: number }>()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const total = count(contextUsage?.totalTokens)
  const hasUsage = Boolean(contextUsage) && total > 0
  const activeChoice = contextUsage?.model ?? choice
  const choiceKey = activeChoice ? `${activeChoice.provider}/${activeChoice.modelId}` : ''

  useEffect(() => {
    if (!hasUsage || !choiceKey) {
      setCatalog(undefined)
      return
    }
    let active = true
    void controls.models().then(({ providers }) => {
      if (!active) return
      const model = providers.find(provider => provider.id === activeChoice?.provider)?.models.find(item => item.id === activeChoice?.modelId)
      setCatalog({ key: choiceKey, contextWindow: model?.contextWindow })
    }).catch(() => {
      if (active) setCatalog(undefined)
    })
    return () => { active = false }
  }, [hasUsage, choiceKey, catalogRevision])

  function position() {
    const triggerBox = trigger.current
    const panelBox = panel.current
    if (!triggerBox || !panelBox) return
    const { top, left } = triggerBox.getBoundingClientRect()
    const width = panelBox.getBoundingClientRect().width
    panelBox.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`
    panelBox.style.bottom = `${window.innerHeight - top + 8}px`
    panelBox.style.maxHeight = `${Math.max(0, top - 16)}px`
  }

  const contextWindow = catalog?.key === choiceKey
    ? positiveWindow(catalog.contextWindow)
    : positiveWindow(contextUsage?.contextWindow)
  const ratio = contextWindow !== undefined ? total / contextWindow : undefined
  const percent = ratio === undefined ? undefined : Math.max(0, Math.round(ratio * 100))
  const percentText = percent === undefined ? t('common.na') : percent > 999 ? '>999%' : `${percent}%`
  const clampedPercent = percent === undefined ? 0 : Math.min(100, percent)

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(position)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open, contextWindow, total, percentText])

  if (!contextUsage || !hasUsage) return null

  const systemPrompt = count(contextUsage.systemPrompt)
  const toolTokens = count(contextUsage.tools)
  const messageTokens = count(contextUsage.messages)
  const rangeTitle = `${formatNumber(total)} / ${contextWindow === undefined ? t('common.na') : formatNumber(contextWindow)}`
  const rangeText = `~${compactContextCount(total)} / ${contextWindow === undefined ? t('common.na') : compactContextCount(contextWindow)}`
  const entryLabel = t('chat.contextUsageEntryAria', { percent: percentText })
  return <>
    <button ref={trigger} className="btn btn-ghost btn-sm chat-context-trigger" type="button"
      popoverTarget={id} aria-expanded={open} aria-controls={id} aria-label={entryLabel}
      title={t('chat.contextUsageAria')} onClick={() => requestAnimationFrame(position)}>
      <svg className="chat-context-ring" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
        <circle cx="7" cy="7" r="5" fill="none" stroke="var(--line)" strokeWidth="1.8" />
        {clampedPercent > 0 && <circle cx="7" cy="7" r="5" fill="none" stroke="var(--accent)" strokeWidth="1.8"
          strokeLinecap="round" pathLength="100" strokeDasharray={`${clampedPercent} ${100 - clampedPercent}`}
          transform="rotate(-90 7 7)" />}
      </svg>
      <span>{percentText}</span>
    </button>
    <section id={id} ref={panel} popover="auto" className="card card-border card-sm chat-token-popover chat-context-popover"
      aria-label={t('chat.contextUsageAria')} onToggle={event => {
        const next = event.newState === 'open'
        if (next) requestAnimationFrame(position)
        setOpen(next)
      }}>
      <div className="card-body">
        <div className="chat-context-header">
          <strong>{t('chat.contextUsageTitle', { percent: percentText })}</strong>
          <span title={rangeTitle}>{rangeText}</span>
        </div>
        {ratio !== undefined && <div className="chat-context-progress" role="progressbar"
          aria-label={t('chat.contextUsageProgressAria')} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={clampedPercent} aria-valuetext={percentText}>
          <span style={{ width: `${clampedPercent}%` }} />
        </div>}
        <dl className="chat-context-breakdown">
          <dt data-part="system">{t('chat.contextSystemPrompt')}</dt>
          <dd title={formatNumber(systemPrompt)}>{`~${compactContextCount(systemPrompt)}`}</dd>
          <dt data-part="tools">{t('chat.contextTools')}</dt>
          <dd title={formatNumber(toolTokens)}>{`~${compactContextCount(toolTokens)}`}</dd>
          <dt data-part="messages">{t('chat.contextMessages')}</dt>
          <dd title={formatNumber(messageTokens)}>{`~${compactContextCount(messageTokens)}`}</dd>
        </dl>
      </div>
    </section>
  </>
}
