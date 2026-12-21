import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { Gauge } from 'lucide-react'
import type { SessionStats } from '../../../packages/protocol/index.ts'
import { useI18n } from './i18n/index.ts'
import type { MessageKey, MessageParams } from './i18n/index.ts'

function count(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function optionalMetric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

export function ChatSessionStats({ stats }: { stats?: SessionStats }) {
  const { t, formatNumber } = useI18n()
  const [open, setOpen] = useState(false)
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const turns = count(stats?.turns)
  const steps = count(stats?.steps)
  const modelDurationMs = optionalMetric(stats?.modelDurationMs)
  const toolDurationMs = optionalMetric(stats?.toolDurationMs)
  const ttftMs = optionalMetric(stats?.ttftMs)
  const tps = optionalMetric(stats?.tps)
  const hasStats = Boolean(stats) && (turns > 0 || steps > 0 ||
    modelDurationMs !== undefined || toolDurationMs !== undefined || ttftMs !== undefined || tps !== undefined)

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
  }, [open, turns, steps, modelDurationMs, toolDurationMs, ttftMs, tps])

  function durationText(ms: number | undefined) {
    if (ms === undefined) return t('common.na')
    if (ms === 0) return t('chat.sessionStatsSeconds', { seconds: 0 })
    if (ms < 1000) return t('chat.sessionStatsUnderSecond')
    const totalSeconds = Math.floor(ms / 1000)
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor(totalSeconds / 60) % 60
    const seconds = totalSeconds % 60
    const values: MessageParams = { hours, minutes, seconds }
    const key: MessageKey = hours > 0 ? 'chat.sessionStatsHours'
      : minutes > 0 ? 'chat.sessionStatsMinutes' : 'chat.sessionStatsSeconds'
    return t(key, values)
  }

  if (!hasStats || !stats) return null

  const countsText = t('chat.sessionStatsCounts', { turns, steps })
  const tpsValue = tps === undefined ? undefined : formatNumber(tps, { maximumFractionDigits: tps >= 10 ? 0 : 1 })
  const tpsText = tpsValue === undefined ? t('common.na') : t('chat.sessionStatsTps', { tps: tpsValue })
  const entryText = tpsText && tps !== undefined ? `${countsText} · ${tpsText}` : countsText
  const ttftText = ttftMs === undefined
    ? t('common.na')
    : t('chat.sessionStatsTtftValue', { seconds: formatNumber(ttftMs / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })
  const metrics: readonly (readonly [MessageKey, string])[] = [
    ['chat.sessionStatsModelTime', durationText(modelDurationMs)],
    ['chat.sessionStatsToolTime', durationText(toolDurationMs)],
    ['chat.sessionStatsTtft', ttftText],
    ['chat.sessionStatsOutputSpeed', tpsText],
  ]
  return <>
    <button ref={trigger} className="btn btn-ghost btn-sm chat-session-stats-trigger" type="button"
      popoverTarget={id} aria-expanded={open} aria-controls={id}
      aria-label={t('chat.sessionStatsEntryAria', { text: entryText })}
      title={t('chat.sessionStatsScope')} onClick={() => requestAnimationFrame(position)}>
      <Gauge size={13} aria-hidden="true" />
      <span>{entryText}</span>
    </button>
    <section id={id} ref={panel} popover="auto" className="card card-border card-sm chat-token-popover chat-session-stats-popover"
      aria-label={t('chat.sessionStatsAria')} onToggle={event => {
        const next = event.newState === 'open'
        if (next) requestAnimationFrame(position)
        setOpen(next)
      }}>
      <div className="card-body">
        <div className="chat-token-header">
          <strong>{t('chat.sessionStatsTitle')}</strong>
          <span>{countsText}</span>
        </div>
        <p className="chat-session-stats-scope">{t('chat.sessionStatsScope')}</p>
        <dl className="chat-token-metrics">
          {metrics.map(([label, value]) => <Fragment key={label}>
            <dt>{t(label)}</dt><dd>{value}</dd>
          </Fragment>)}
        </dl>
      </div>
    </section>
  </>
}
