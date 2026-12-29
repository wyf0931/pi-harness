import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, ExternalLink, RefreshCw, RotateCcw, ScrollText } from 'lucide-react'
import type { GovernanceEvent, GovernanceEventKind } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

const EVENT_KINDS: readonly GovernanceEventKind[] = [
  'version_applied',
  'probe_completed',
  'version_rolled_back',
  'briefing',
  'diagnosis',
  'proposal_created',
  'issue_escalated',
]

function statusTone(status: string | undefined): string {
  if (status === 'met') return 'passed'
  if (status === 'regressed' || status === 'missed') return 'failed'
  if (status === 'partial' || status === 'skipped') return 'skipped'
  return 'running'
}

function kindTone(kind: GovernanceEventKind): string {
  if (kind === 'version_applied') return 'passed'
  if (kind === 'version_rolled_back' || kind === 'issue_escalated') return 'failed'
  if (kind === 'probe_completed') return 'completed'
  return 'running'
}

export function EvalGovernanceTab({
  openSession,
  onChanged,
}: {
  openSession?: (id: number, trace?: string) => void
  onChanged?: () => void
}) {
  const { t, formatDateTime } = useI18n()
  const [events, setEvents] = useState<GovernanceEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [targetFilter, setTargetFilter] = useState<string>('all')
  const [rollingBackId, setRollingBackId] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const list = await controls.governanceEvents({ limit: 100 })
      setEvents(list)
      setError('')
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const targets = useMemo(() => {
    const map = new Map<string, string>()
    for (const ev of events) {
      const key = `${ev.target.kind}:${ev.target.id}`
      if (!map.has(key)) map.set(key, `${ev.target.name} (${ev.target.kind})`)
    }
    return [...map.entries()]
  }, [events])

  const visible = useMemo(() => events.filter(ev => {
    if (kindFilter !== 'all' && ev.kind !== kindFilter) return false
    if (targetFilter !== 'all' && `${ev.target.kind}:${ev.target.id}` !== targetFilter) return false
    return true
  }), [events, kindFilter, targetFilter])

  async function handleRollback(eventId: string) {
    setRollingBackId(eventId)
    setError('')
    try {
      await controls.rollbackGovernanceEvent(eventId)
      await refresh()
      onChanged?.()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setRollingBackId('')
    }
  }

  return <div className="eval-tabpanel eval-governance">
    <div className="eval-toolbar">
      <p className="control-muted">{t('evals.gov.intro')}</p>
      <div className="eval-card-actions">
        <Select size="sm" ariaLabel={t('evals.gov.filterKind')} value={kindFilter} onChange={setKindFilter}>
          <option value="all">{t('evals.gov.allKinds')}</option>
          {EVENT_KINDS.map(kind => <option key={kind} value={kind}>{t(`evals.gov.kind.${kind}` as MessageKey)}</option>)}
        </Select>
        {targets.length > 0 && <Select size="sm" ariaLabel={t('evals.gov.filterTarget')} value={targetFilter} onChange={setTargetFilter}>
          <option value="all">{t('evals.gov.allTargets')}</option>
          {targets.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </Select>}
        <button type="button" className="btn btn-sm eval-soft-btn" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={14} aria-hidden="true" /> {t('common.refresh')}
        </button>
      </div>
    </div>

    {error && <p role="alert">{error}</p>}
    {loading && !events.length && <p className="control-muted">{t('evals.gov.loading')}</p>}
    {!loading && visible.length === 0 && !error && <div className="eval-empty">
      <span className="eval-empty-icon" aria-hidden="true"><ScrollText size={20} /></span>
      <h3>{t('evals.gov.emptyTitle')}</h3>
      <p className="control-muted">{t('evals.gov.emptyDesc')}</p>
    </div>}

    {visible.length > 0 && <div className="eval-cases-list">
      {visible.map(ev => {
        const canRollback = ev.kind === 'version_applied' && Boolean(ev.beforeSnapshot) && !ev.rolledBackByEventId
        const sessionToOpen = ev.sourceSessionIds?.[0] ?? ev.actor.sessionId
        return <article key={ev.id} className="control-card eval-case-card">
          <div className="eval-card-head">
            <div className="eval-run-title-line">
              <span className="eval-status-pill" data-status={kindTone(ev.kind)}>
                {t(`evals.gov.kind.${ev.kind}` as MessageKey)}
              </span>
              <strong>{ev.target.name}</strong>
              {ev.target.toVersion !== undefined && <span className="plugin-meta-tag">
                v{ev.target.fromVersion ?? 0} → v{ev.target.toVersion}
              </span>}
              {ev.verification && <span className="eval-status-pill" data-status={statusTone(ev.verification.status)}>
                {t(`evals.gov.verdict.${ev.verification.status}` as MessageKey)}
              </span>}
              {ev.verification?.paretoStatus && <span className="plugin-meta-tag">
                {t(`evals.compare.pareto.${ev.verification.paretoStatus}` as MessageKey)}
              </span>}
              {ev.rolledBackByEventId && <span className="plugin-meta-tag">{t('evals.gov.revertedTag')}</span>}
            </div>
            <div className="eval-card-actions">
              {openSession && sessionToOpen !== undefined && <button type="button" className="btn btn-xs eval-soft-btn"
                onClick={() => openSession(sessionToOpen, 'latest')}>
                <Activity size={12} aria-hidden="true" /> #{sessionToOpen}
              </button>}
              {ev.issueUrl && /^https?:\/\//.test(ev.issueUrl) && <a className="btn btn-xs eval-soft-btn" href={ev.issueUrl} target="_blank" rel="noreferrer">
                <ExternalLink size={12} aria-hidden="true" /> Issue
              </a>}
              {canRollback && <button type="button" className="btn btn-xs eval-soft-btn"
                disabled={rollingBackId === ev.id}
                onClick={() => void handleRollback(ev.id)}>
                <RotateCcw size={12} aria-hidden="true" /> {t('evals.gov.rollbackTo', { version: ev.target.fromVersion ?? 1 })}
              </button>}
            </div>
          </div>

          <p><strong>{ev.title}</strong></p>
          <p className="control-muted">
            {ev.actor.name} ({ev.actor.kind}) · {formatDateTime(ev.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}
          </p>

          {(ev.background || ev.problem) && <div className="eval-chip-row">
            {ev.background && <span><strong>{t('evals.gov.background')}:</strong> {ev.background}</span>}
            {ev.problem && <span><strong>{t('evals.gov.problem')}:</strong> {ev.problem}</span>}
          </div>}

          {(ev.change || ev.expectedImpact) && <div className="eval-chip-row">
            {ev.change && <span><strong>{t('evals.gov.change')}:</strong> {ev.change}</span>}
            {ev.expectedImpact && <span><strong>{t('evals.gov.expected')}:</strong> {ev.expectedImpact}</span>}
          </div>}

          {ev.verification && (ev.verification.beforeSummary || ev.verification.afterSummary || ev.verification.summary) && <div className="eval-chip-row">
            {ev.verification.beforeSummary && <span className="plugin-meta-tag">{t('evals.gov.before')}: {ev.verification.beforeSummary}</span>}
            {ev.verification.afterSummary && <span className="plugin-meta-tag">{t('evals.gov.after')}: {ev.verification.afterSummary}</span>}
            {ev.verification.summary && <span><strong>{t('evals.gov.actual')}:</strong> {ev.verification.summary}</span>}
          </div>}

          {(ev.risksAndSideEffects || ev.nextSteps) && <div className="eval-chip-row">
            {ev.risksAndSideEffects && <span className="control-muted"><strong>{t('evals.gov.risks')}:</strong> {ev.risksAndSideEffects}</span>}
            {ev.nextSteps && <span className="control-muted"><strong>{t('evals.gov.nextSteps')}:</strong> {ev.nextSteps}</span>}
          </div>}

          {(ev.beforeSnapshot || ev.afterSnapshot) && <details className="eval-snapshot-details">
            <summary className="control-muted">{t('evals.gov.viewSnapshot')}</summary>
            <div className="eval-compare-columns">
              <div>
                <span className="eval-section-label">{t('evals.gov.before')}</span>
                <pre className="eval-output-pre">
                  {ev.beforeSnapshot
                    ? (ev.beforeSnapshot.instructions ?? ev.beforeSnapshot.workflow ?? JSON.stringify(ev.beforeSnapshot, null, 2))
                    : t('evals.compare.empty')}
                </pre>
              </div>
              <div>
                <span className="eval-section-label">{t('evals.gov.after')}</span>
                <pre className="eval-output-pre">
                  {ev.afterSnapshot
                    ? (ev.afterSnapshot.instructions ?? ev.afterSnapshot.workflow ?? JSON.stringify(ev.afterSnapshot, null, 2))
                    : t('evals.compare.empty')}
                </pre>
              </div>
            </div>
          </details>}
        </article>
      })}
    </div>}
  </div>
}
