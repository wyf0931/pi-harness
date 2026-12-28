import { useEffect, useId, useMemo, useState } from 'react'
import { BarChart3, RotateCcw, X } from 'lucide-react'
import type { UsageBreakdownRow, UsageDimension, UsageRange, UsageReport, UsageTimePoint } from '../../../packages/protocol/index.ts'
import { compactTokenCount } from './ChatTokenUsage.tsx'
import { controls } from './control-api.ts'
import { errorText } from './control-ui.tsx'
import { EmptyState } from './EmptyState.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { SkeletonList } from './Skeleton.tsx'

type ChartMode = 'total' | 'breakdown'

const RANGE_OPTIONS: readonly { id: UsageRange; labelKey: MessageKey }[] = [
  { id: '7d', labelKey: 'usage.range7d' },
  { id: '30d', labelKey: 'usage.range30d' },
  { id: '12m', labelKey: 'usage.range12m' },
]

const DIMENSION_OPTIONS: readonly { id: UsageDimension; labelKey: MessageKey }[] = [
  { id: 'agent', labelKey: 'usage.dimAgent' },
  { id: 'workspace', labelKey: 'usage.dimWorkspace' },
  { id: 'team', labelKey: 'usage.dimTeam' },
  { id: 'model', labelKey: 'usage.dimModel' },
]

function niceMax(raw: number): number {
  if (raw <= 0) return 100
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)))
  const normalized = raw / magnitude
  if (normalized <= 1) return magnitude
  if (normalized <= 2) return 2 * magnitude
  if (normalized <= 5) return 5 * magnitude
  return 10 * magnitude
}

function buildPolyline(points: readonly { x: number; y: number }[]): string {
  return points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
}

function UsageTrendChart({
  series,
  mode,
  formatNumber,
  t,
}: {
  series: readonly UsageTimePoint[]
  mode: ChartMode
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string
  t: (key: MessageKey, params?: Record<string, string | number>) => string
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const gradientId = useId()

  const W = 680
  const H = 220
  const PAD_L = 48
  const PAD_R = 16
  const PAD_T = 16
  const PAD_B = 30
  const plotW = W - PAD_L - PAD_R
  const plotH = H - PAD_T - PAD_B

  const maxVal = useMemo(() => {
    let peak = 0
    for (const point of series) {
      if (mode === 'total') {
        if (point.totalTokens > peak) peak = point.totalTokens
      } else {
        peak = Math.max(peak, point.input, point.cacheRead, point.output)
      }
    }
    return niceMax(peak)
  }, [series, mode])

  const xFor = (i: number) => series.length <= 1 ? PAD_L + plotW / 2 : PAD_L + (i / (series.length - 1)) * plotW
  const yFor = (val: number) => PAD_T + plotH - (Math.max(0, val) / maxVal) * plotH

  const totalPoints = series.map((p, i) => ({ x: xFor(i), y: yFor(p.totalTokens) }))
  const inputPoints = series.map((p, i) => ({ x: xFor(i), y: yFor(p.input) }))
  const cachePoints = series.map((p, i) => ({ x: xFor(i), y: yFor(p.cacheRead) }))
  const outputPoints = series.map((p, i) => ({ x: xFor(i), y: yFor(p.output) }))

  const areaPath = totalPoints.length > 0
    ? `M ${totalPoints[0]!.x.toFixed(1)} ${(PAD_T + plotH).toFixed(1)} `
      + totalPoints.map(p => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
      + ` L ${totalPoints[totalPoints.length - 1]!.x.toFixed(1)} ${(PAD_T + plotH).toFixed(1)} Z`
    : ''

  const yTicks = [0, 0.5, 1].map(frac => ({
    value: Math.round(maxVal * frac),
    y: yFor(maxVal * frac),
  }))

  const xLabelStep = series.length <= 8 ? 1 : series.length <= 14 ? 2 : 5
  const activePoint = activeIndex !== null ? series[activeIndex] : undefined
  const activeX = activeIndex !== null ? xFor(activeIndex) : 0
  const activePct = (activeX / W) * 100
  const tooltipAlign = activePct > 65 ? 'right' : activePct < 35 ? 'left' : 'center'
  const hitWidth = series.length > 1 ? plotW / (series.length - 1) : plotW

  const formatRate = (rate?: number) =>
    rate === undefined ? t('common.na') : formatNumber(rate, { style: 'percent', maximumFractionDigits: 0 })

  return (
    <div
      className="usage-chart-shell"
      onMouseLeave={() => setActiveIndex(null)}
    >
      <svg
        className="usage-chart-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={t('usage.chartAria')}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {yTicks.map(tick => (
          <g key={tick.value}>
            <line
              x1={PAD_L}
              y1={tick.y}
              x2={W - PAD_R}
              y2={tick.y}
              className="usage-chart-grid"
            />
            <text
              x={PAD_L - 8}
              y={tick.y + 4}
              textAnchor="end"
              className="usage-chart-axis"
            >
              {compactTokenCount(tick.value)}
            </text>
          </g>
        ))}

        {mode === 'total' ? (
          <>
            {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
            <polyline
              points={buildPolyline(totalPoints)}
              className="usage-chart-line usage-chart-line-total"
            />
          </>
        ) : (
          <>
            <polyline
              points={buildPolyline(inputPoints)}
              className="usage-chart-line usage-chart-line-input"
            />
            <polyline
              points={buildPolyline(cachePoints)}
              className="usage-chart-line usage-chart-line-cache"
            />
            <polyline
              points={buildPolyline(outputPoints)}
              className="usage-chart-line usage-chart-line-output"
            />
          </>
        )}

        {activeIndex !== null && (
          <line
            x1={activeX}
            y1={PAD_T}
            x2={activeX}
            y2={PAD_T + plotH}
            className="usage-chart-cursor"
          />
        )}

        {series.map((point, i) => {
          const cx = xFor(i)
          const showLabel = i % xLabelStep === 0 || i === series.length - 1
          const isActive = activeIndex === i
          return (
            <g key={point.key}>
              {showLabel && (
                <text
                  x={cx}
                  y={H - 8}
                  textAnchor={i === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle'}
                  className="usage-chart-axis"
                >
                  {point.label}
                </text>
              )}
              {mode === 'total' ? (
                (isActive || point.totalTokens > 0 && series.length <= 12) && (
                  <circle
                    cx={cx}
                    cy={yFor(point.totalTokens)}
                    r={isActive ? 4.5 : 2.8}
                    className="usage-chart-dot usage-chart-dot-total"
                  />
                )
              ) : isActive ? (
                <>
                  <circle cx={cx} cy={yFor(point.input)} r={3.8} className="usage-chart-dot usage-chart-dot-input" />
                  <circle cx={cx} cy={yFor(point.cacheRead)} r={3.8} className="usage-chart-dot usage-chart-dot-cache" />
                  <circle cx={cx} cy={yFor(point.output)} r={3.8} className="usage-chart-dot usage-chart-dot-output" />
                </>
              ) : null}
              <rect
                x={Math.max(PAD_L, cx - hitWidth / 2)}
                y={PAD_T}
                width={hitWidth}
                height={plotH}
                fill="transparent"
                className="usage-chart-hit"
                tabIndex={0}
                role="button"
                aria-label={`${point.key}: ${formatNumber(point.totalTokens)} tokens`}
                onMouseEnter={() => setActiveIndex(i)}
                onFocus={() => setActiveIndex(i)}
                onBlur={() => setActiveIndex(null)}
              />
            </g>
          )
        })}
      </svg>

      {activePoint && (
        <div
          className={`usage-chart-tooltip usage-chart-tooltip-${tooltipAlign}`}
          style={{ left: `${Math.min(Math.max(activePct, 6), 94)}%` }}
          role="status"
          aria-live="polite"
        >
          <div className="usage-chart-tooltip-head">
            <strong>{activePoint.key}</strong>
            <span>{t('usage.tokensShort', { count: compactTokenCount(activePoint.totalTokens) })}</span>
          </div>
          <dl className="usage-chart-tooltip-grid">
            <dt>{t('chat.uncachedInput')}</dt>
            <dd>{formatNumber(activePoint.input)}</dd>
            <dt>{t('chat.cacheRead')}</dt>
            <dd>{formatNumber(activePoint.cacheRead)} ({formatRate(activePoint.cacheHitRate)})</dd>
            {activePoint.cacheWrite > 0 && <>
              <dt>{t('chat.cacheWrite')}</dt>
              <dd>{formatNumber(activePoint.cacheWrite)}</dd>
            </>}
            <dt>{t('chat.output')}</dt>
            <dd>{formatNumber(activePoint.output)}</dd>
            <dt>{t('usage.sessionsLabel')}</dt>
            <dd>{formatNumber(activePoint.sessions)}</dd>
          </dl>
        </div>
      )}
    </div>
  )
}

export function UsageSettingsSection() {
  const { t, formatNumber } = useI18n()
  const [range, setRange] = useState<UsageRange>('7d')
  const [dimension, setDimension] = useState<UsageDimension>('agent')
  const [chartMode, setChartMode] = useState<ChartMode>('total')
  const [filter, setFilter] = useState<{ dimension: UsageDimension; id: string } | null>(null)
  const [report, setReport] = useState<UsageReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const tabId = useId()

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    void controls.usage({
      range,
      ...(filter ? { dimension: filter.dimension, filterId: filter.id } : {}),
    }).then(next => {
      if (active) setReport(next)
    }).catch(cause => {
      if (active) setError(errorText(cause))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [range, filter, refreshTick])

  const formatRate = (rate?: number) =>
    rate === undefined ? t('common.na') : formatNumber(rate, { style: 'percent', maximumFractionDigits: 0 })

  const rows: UsageBreakdownRow[] = report?.breakdown[dimension] ?? []
  const hasAnyData = Boolean(report && report.totals.totalTokens > 0)
  const activeFilter = report?.activeFilter

  function toggleRowFilter(row: UsageBreakdownRow) {
    if (filter && filter.dimension === dimension && filter.id === row.id) {
      setFilter(null)
    } else {
      setFilter({ dimension, id: row.id })
    }
  }

  return (
    <section className="usage-settings" aria-label={t('settings.usage')}>
      <header className="usage-header">
        <div className="usage-header-copy">
          <h2>{t('usage.title')}</h2>
          <p className="control-muted">{t('usage.subtitle')}</p>
        </div>
        <div className="usage-header-actions">
          <div className="usage-segmented" role="group" aria-label={t('usage.rangeAria')}>
            {RANGE_OPTIONS.map(option => (
              <button
                key={option.id}
                type="button"
                className="btn btn-ghost btn-xs usage-segment-btn"
                aria-pressed={range === option.id}
                onClick={() => setRange(option.id)}
              >
                {t(option.labelKey)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-xs icon-button"
            aria-label={t('usage.refresh')}
            title={t('usage.refresh')}
            onClick={() => setRefreshTick(tick => tick + 1)}
          >
            <RotateCcw size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      {activeFilter && (
        <div className="usage-filter-bar">
          <span className="usage-filter-chip">
            <span className="usage-filter-chip-dim">{t(`usage.dim.${activeFilter.dimension}` as MessageKey)}:</span>
            <strong>{activeFilter.label}</strong>
            <button
              type="button"
              className="btn btn-ghost btn-xs icon-button usage-filter-clear"
              aria-label={t('usage.clearFilter')}
              onClick={() => setFilter(null)}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        </div>
      )}

      {error && <p role="alert" className="usage-error">{error}</p>}

      {loading && !report ? (
        <SkeletonList count={4} layout="grid" label={t('common.loading')} />
      ) : report ? (
        <>
          <div className="usage-kpi-grid">
            <div className="usage-kpi-card">
              <span className="usage-kpi-label">{t('chat.totalTokens')}</span>
              <strong className="usage-kpi-value" title={formatNumber(report.totals.totalTokens)}>
                {compactTokenCount(report.totals.totalTokens)}
              </strong>
              <span className="usage-kpi-sub">
                {t('usage.sessionsAndCalls', {
                  sessions: formatNumber(report.totals.sessions),
                  calls: formatNumber(report.totals.calls),
                })}
              </span>
            </div>
            <div className="usage-kpi-card">
              <span className="usage-kpi-label">{t('chat.uncachedInput')}</span>
              <strong className="usage-kpi-value" title={formatNumber(report.totals.input)}>
                {compactTokenCount(report.totals.input)}
              </strong>
              <span className="usage-kpi-sub">
                {t('usage.breakdownMix', {
                  chats: formatNumber(report.totals.chats),
                  teams: formatNumber(report.totals.teamRuns),
                })}
              </span>
            </div>
            <div className="usage-kpi-card">
              <span className="usage-kpi-label">{t('chat.cacheRead')}</span>
              <strong className="usage-kpi-value" title={formatNumber(report.totals.cacheRead)}>
                {compactTokenCount(report.totals.cacheRead)}
              </strong>
              <span className="usage-kpi-sub">
                {t('usage.hitRateSub', { rate: formatRate(report.totals.cacheHitRate) })}
              </span>
            </div>
            <div className="usage-kpi-card">
              <span className="usage-kpi-label">{t('chat.output')}</span>
              <strong className="usage-kpi-value" title={formatNumber(report.totals.output)}>
                {compactTokenCount(report.totals.output)}
              </strong>
              <span className="usage-kpi-sub">
                {report.totals.externalRuns > 0
                  ? t('usage.externalRunsSub', { count: formatNumber(report.totals.externalRuns) })
                  : report.totals.cacheWrite > 0
                    ? t('usage.cacheWriteSub', { count: compactTokenCount(report.totals.cacheWrite) })
                    : t('usage.delegationsSub', { count: formatNumber(report.totals.delegations) })}
              </span>
            </div>
          </div>

          <section className="usage-chart-card" aria-label={t('usage.trendTitle')}>
            <div className="usage-chart-header">
              <div className="usage-chart-title-group">
                <h3>{t('usage.trendTitle')}</h3>
                {chartMode === 'breakdown' && (
                  <div className="usage-legend" aria-hidden="true">
                    <span><i className="usage-legend-dot usage-dot-input" />{t('chat.uncachedInput')}</span>
                    <span><i className="usage-legend-dot usage-dot-cache" />{t('chat.cacheRead')}</span>
                    <span><i className="usage-legend-dot usage-dot-output" />{t('chat.output')}</span>
                  </div>
                )}
              </div>
              <div className="usage-segmented" role="group" aria-label={t('usage.seriesModeAria')}>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs usage-segment-btn"
                  aria-pressed={chartMode === 'total'}
                  onClick={() => setChartMode('total')}
                >
                  {t('usage.seriesTotal')}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs usage-segment-btn"
                  aria-pressed={chartMode === 'breakdown'}
                  onClick={() => setChartMode('breakdown')}
                >
                  {t('usage.seriesBreakdown')}
                </button>
              </div>
            </div>
            {hasAnyData ? (
              <UsageTrendChart
                series={report.series}
                mode={chartMode}
                formatNumber={formatNumber}
                t={t}
              />
            ) : (
              <EmptyState
                icon={<BarChart3 size={20} aria-hidden="true" />}
                title={t('usage.emptyTitle')}
                description={t('usage.emptyDescription')}
              />
            )}
          </section>

          <section className="usage-breakdown-section" aria-label={t('usage.breakdownTitle')}>
            <div className="usage-breakdown-header">
              <h3>{t('usage.breakdownTitle')}</h3>
              <div className="app-tabs usage-dim-tabs" role="tablist" aria-label={t('usage.dimensionAria')}>
                {DIMENSION_OPTIONS.map(option => (
                  <button
                    key={option.id}
                    type="button"
                    role="tab"
                    id={`${tabId}-${option.id}-tab`}
                    aria-selected={dimension === option.id}
                    tabIndex={dimension === option.id ? 0 : -1}
                    onClick={() => setDimension(option.id)}
                  >
                    {t(option.labelKey)}
                  </button>
                ))}
              </div>
            </div>

            {rows.length === 0 ? (
              <p className="control-muted usage-empty-row">{t('usage.noDimensionData')}</p>
            ) : (
              <div className="usage-breakdown-list" role="list">
                <div className="usage-breakdown-cols" aria-hidden="true">
                  <span>{t(`usage.dim.${dimension}` as MessageKey)}</span>
                  <span className="usage-num">{t('chat.totalTokens')}</span>
                  <span className="usage-num">{t('chat.uncachedInput')}</span>
                  <span className="usage-num">{t('chat.cacheRead')}</span>
                  <span className="usage-num">{t('chat.output')}</span>
                  <span className="usage-num">{t('usage.sessionsLabel')}</span>
                </div>
                {rows.map(row => {
                  const selected = Boolean(filter && filter.dimension === dimension && filter.id === row.id)
                  const sharePct = Math.round(row.share * 100)
                  return (
                    <button
                      key={row.id}
                      type="button"
                      role="listitem"
                      className={`usage-breakdown-row${selected ? ' is-selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => toggleRowFilter(row)}
                    >
                      <div className="usage-row-identity">
                        <div className="usage-row-title">
                          <span className="usage-row-name" title={row.sublabel ? `${row.label} (${row.sublabel})` : row.label}>{row.label}</span>
                          {row.sublabel && <span className="usage-row-badge" title={row.sublabel}>{row.sublabel}</span>}
                          {row.deleted && <span className="usage-row-badge usage-row-badge-deleted">{t('usage.deleted')}</span>}
                        </div>
                        <div className="usage-row-share-wrap">
                          <span className="usage-row-share-track" aria-hidden="true">
                            <span className="usage-row-share-fill" style={{ width: `${Math.max(sharePct, row.totalTokens > 0 ? 2 : 0)}%` }} />
                          </span>
                          <span className="usage-row-share-pct">{sharePct}%</span>
                        </div>
                      </div>
                      <span className="usage-num usage-row-strong" data-label={t('chat.totalTokens')} title={formatNumber(row.totalTokens)}>
                        {compactTokenCount(row.totalTokens)}
                      </span>
                      <span className="usage-num" data-label={t('chat.uncachedInput')} title={formatNumber(row.input)}>
                        {compactTokenCount(row.input)}
                      </span>
                      <span className="usage-num" data-label={t('chat.cacheRead')} title={formatNumber(row.cacheRead)}>
                        {compactTokenCount(row.cacheRead)} <small>({formatRate(row.cacheHitRate)})</small>
                      </span>
                      <span className="usage-num" data-label={t('chat.output')} title={formatNumber(row.output)}>
                        {compactTokenCount(row.output)}
                      </span>
                      <span className="usage-num" data-label={t('usage.sessionsLabel')}>
                        {formatNumber(row.sessions)}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        </>
      ) : null}
    </section>
  )
}
