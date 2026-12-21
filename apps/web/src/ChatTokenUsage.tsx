import { useEffect, useId, useRef, useState } from 'react'
import { Database } from 'lucide-react'
import type { ReplyUsage } from '../../../packages/protocol/index.ts'
import { usageCacheHitRate } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { useI18n } from './i18n/index.ts'

const compactTokenFormat = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

function count(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

export function compactTokenCount(value: number) {
  const total = count(value)
  if (total <= 0) return '0'
  return compactTokenFormat.format(total).replace(/K$/, 'k')
}

export function ChatTokenUsage({ usage }: { usage?: ReplyUsage }) {
  const { t, formatNumber } = useI18n()
  const [open, setOpen] = useState(false)
  const [providerName, setProviderName] = useState<string>()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const totalTokens = count(usage?.totalTokens)
  const input = count(usage?.input)
  const output = count(usage?.output)
  const cacheRead = count(usage?.cacheRead)
  const cacheWrite = count(usage?.cacheWrite)
  const hasUsage = Boolean(usage) && (totalTokens > 0 || input > 0 || output > 0 || cacheRead > 0 || cacheWrite > 0)
  const provider = usage?.provider
  const model = usage?.model
  const providerLabel = providerName ?? t('common.loading')
  const hitRate = usageCacheHitRate({ input, cacheRead, cacheWrite })
  const rateText = hitRate === undefined ? t('common.na') : formatNumber(hitRate, { style: 'percent', maximumFractionDigits: 0 })

  useEffect(() => {
    if (!open || !provider) return
    let active = true
    void controls.models().then(({ providers }) => {
      if (active) setProviderName(providers.find(item => item.id === provider)?.name ?? provider)
    }).catch(() => {
      if (active) setProviderName(provider)
    })
    return () => { active = false }
  }, [open, provider])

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
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open, providerLabel, totalTokens])

  if (!hasUsage || !usage) return null

  const totalText = t('chat.tokenValue', { total: formatNumber(totalTokens) })
  return <div className="chat-stats">
    <button ref={trigger} className="btn btn-ghost btn-sm chat-token-trigger" type="button"
      popoverTarget={id} aria-expanded={open} aria-controls={id} onClick={position}>
      <Database size={13} aria-hidden="true" />
      {t('chat.tokenUsageSummary', { total: compactTokenCount(totalTokens), rate: rateText })}
    </button>
    <section id={id} ref={panel} popover="auto" className="card card-border card-sm chat-token-popover"
      aria-label={t('chat.tokenUsageAria')} onToggle={event => {
        const next = event.newState === 'open'
        if (next) position()
        else setProviderName(undefined)
        setOpen(next)
      }}>
      <div className="card-body">
        <div className="chat-token-header">
          <strong>{t('chat.tokenUsageTitle')}</strong>
          <span title={t('chat.totalTokens')}>{totalText}</span>
        </div>
        <dl className="chat-token-metrics">
          <dt>{t('chat.cacheHitRate')}</dt><dd>{rateText}</dd>
          <dt>{t('chat.uncachedInput')}</dt><dd>{t('chat.tokenValue', { total: formatNumber(input) })}</dd>
          <dt>{t('chat.cacheRead')}</dt><dd>{t('chat.tokenValue', { total: formatNumber(cacheRead) })}</dd>
          {cacheWrite > 0 && <>
            <dt>{t('chat.cacheWrite')}</dt><dd>{t('chat.tokenValue', { total: formatNumber(cacheWrite) })}</dd>
          </>}
          <dt>{t('chat.output')}</dt><dd>{t('chat.tokenValue', { total: formatNumber(output) })}</dd>
        </dl>
        {(provider || model) && <dl className="chat-token-meta">
          {provider && <><dt>{t('chat.provider')}</dt><dd title={provider}>{providerLabel}</dd></>}
          {model && <><dt>{t('chat.model')}</dt><dd title={model}>{model}</dd></>}
        </dl>}
      </div>
    </section>
  </div>
}
