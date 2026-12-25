import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Check, GitCompare, Play, RotateCcw, Scale, Sparkles, X } from 'lucide-react'
import type {
  EvalBaseline,
  EvalCompareResult,
  EvalHarnessProposal,
  EvalHarnessReflection,
  EvalPairwiseResult,
  EvalRun,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

function formatPercent(rate: number) {
  return `${Math.round(rate * 100)}%`
}

function formatSignedPercent(delta: number) {
  const pct = Math.round(delta * 100)
  return pct > 0 ? `+${pct}%` : `${pct}%`
}

export function EvalCompareTab({
  runs,
  baselines,
  initialBaseId,
  initialCandidateId,
  refreshRuns,
}: {
  runs: EvalRun[]
  baselines: EvalBaseline[]
  initialBaseId?: string
  initialCandidateId?: string
  refreshRuns: () => Promise<void>
}) {
  const { t, formatNumber } = useI18n()
  const completedRuns = runs.filter(r => r.status === 'completed' || r.status === 'stopped')
  const [baseId, setBaseId] = useState(initialBaseId ?? baselines[0]?.runId ?? completedRuns[1]?.id ?? completedRuns[0]?.id ?? '')
  const [candidateId, setCandidateId] = useState(initialCandidateId ?? completedRuns[0]?.id ?? '')
  const [comparison, setComparison] = useState<EvalCompareResult>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [pairwise, setPairwise] = useState<Record<string, EvalPairwiseResult>>({})
  const [pairwiseBusy, setPairwiseBusy] = useState('')

  const [proposals, setProposals] = useState<EvalHarnessProposal[]>([])
  const [reflections, setReflections] = useState<EvalHarnessReflection[]>([])
  const [proposalBusy, setProposalBusy] = useState('')
  const [proposalError, setProposalError] = useState('')

  const loadProposals = useCallback(async () => {
    try {
      const [p, r] = await Promise.all([controls.evalProposals(), controls.evalReflections()])
      setProposals(p)
      setReflections(r)
    } catch { /* ignore */ }
  }, [])

  useEffect(() => { void loadProposals() }, [loadProposals])

  useEffect(() => {
    if (!baseId || !candidateId || baseId === candidateId) {
      setComparison(undefined)
      return
    }
    let active = true
    setLoading(true)
    setError('')
    void controls.evalCompare(baseId, candidateId)
      .then(result => { if (active) setComparison(result) })
      .catch(cause => { if (active) setError(errorText(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [baseId, candidateId])

  async function runPairwise(caseId: string) {
    if (!baseId || !candidateId) return
    setPairwiseBusy(caseId)
    setError('')
    try {
      const result = await controls.evalPairwise({ baseRunId: baseId, candidateRunId: candidateId, caseId })
      setPairwise(current => ({ ...current, [caseId]: result }))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setPairwiseBusy('')
    }
  }

  async function probeProposal(proposalId: string) {
    setProposalBusy(proposalId)
    setProposalError('')
    try {
      const { probeRun } = await controls.evalProbeProposal(proposalId)
      await Promise.all([loadProposals(), refreshRuns()])
      const found = proposals.find(p => p.id === proposalId)
      if (found) {
        setBaseId(found.baseRunId)
        setCandidateId(probeRun.id)
      }
    } catch (cause) {
      setProposalError(errorText(cause))
    } finally {
      setProposalBusy('')
    }
  }

  async function composeProposal(proposalId: string, mode: 'apply' | 'save_new', force?: boolean) {
    setProposalBusy(proposalId)
    setProposalError('')
    try {
      await controls.evalComposeProposal(proposalId, { mode, ...(force ? { force } : {}) })
      await loadProposals()
    } catch (cause) {
      setProposalError(errorText(cause))
    } finally {
      setProposalBusy('')
    }
  }

  async function rollbackProposal(proposalId: string) {
    setProposalBusy(proposalId)
    setProposalError('')
    try {
      await controls.evalRollbackProposal(proposalId)
      await loadProposals()
    } catch (cause) {
      setProposalError(errorText(cause))
    } finally {
      setProposalBusy('')
    }
  }

  async function dismissProposal(proposalId: string) {
    setProposalBusy(proposalId)
    try {
      await controls.evalDismissProposal(proposalId)
      await loadProposals()
    } finally {
      setProposalBusy('')
    }
  }

  return <div className="eval-tabpanel">
    <div className="eval-toolbar">
      <p className="control-muted">{t('evals.compare.intro')}</p>
    </div>

    {completedRuns.length < 2 ? <div className="eval-empty">
      <span className="eval-empty-icon" aria-hidden="true"><GitCompare size={20} /></span>
      <h3>{t('evals.compare.emptyTitle')}</h3>
      <p className="control-muted">{t('evals.compare.emptyDesc')}</p>
    </div> : <>
      <div className="control-card eval-compare-selectors">
        <div className="eval-inline-fields">
          <div className="control-form-field">
            <span className="control-form-label">{t('evals.compare.baselineRun')}</span>
            <Select size="sm" ariaLabel={t('evals.compare.baselineRun')} value={baseId} onChange={setBaseId}>
              {completedRuns.map(run => {
                const isBase = baselines.some(b => b.runId === run.id)
                return <option key={run.id} value={run.id}>
                  {isBase ? t('evals.compare.baselineTag') : ''}{run.datasetName} v{run.datasetVersion} · {run.harness.targetName} · {run.harness.modelLabel} ({formatPercent(run.summary.passRate)})
                </option>
              })}
            </Select>
          </div>
          <div className="control-form-field">
            <span className="control-form-label">{t('evals.compare.candidateRun')}</span>
            <Select size="sm" ariaLabel={t('evals.compare.candidateRun')} value={candidateId} onChange={setCandidateId}>
              {completedRuns.map(run => <option key={run.id} value={run.id}>
                {run.datasetName} v{run.datasetVersion} · {run.harness.targetName} · {run.harness.modelLabel} ({formatPercent(run.summary.passRate)})
              </option>)}
            </Select>
          </div>
        </div>
      </div>

      {baseId === candidateId && <p className="control-muted">{t('evals.compare.selectDifferent')}</p>}
      {error && <p role="alert">{error}</p>}
      {loading && <p className="control-muted">{t('evals.compare.loading')}</p>}

      {comparison && <>
        {!comparison.comparable && <div className="eval-warning-banner" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <div>
            <strong>{t('evals.compare.notComparable')}</strong>
            <span> — {comparison.incomparableReasons.join(' ')}</span>
          </div>
        </div>}

        <div className="eval-summary-grid">
          <div className="control-card eval-stat-card">
            <span className="control-muted">{t('evals.compare.deltaPassRate')}</span>
            <strong>{formatSignedPercent(comparison.summary.passRateDelta)}</strong>
            <span className="control-muted">
              {formatPercent(comparison.baseRun.summary.passRate)} → {formatPercent(comparison.candidateRun.summary.passRate)}
            </span>
          </div>
          <div className="control-card eval-stat-card">
            <span className="control-muted">{t('evals.compare.caseChanges')}</span>
            <strong>{t('evals.compare.improvedRegressed', { improved: comparison.summary.improved, regressed: comparison.summary.regressed })}</strong>
            <span className="control-muted">{t('evals.compare.unchangedIncomparable', { unchanged: comparison.summary.unchanged, incomparable: comparison.summary.incomparable })}</span>
          </div>
          <div className="control-card eval-stat-card">
            <span className="control-muted">{t('evals.compare.deltaTokens')}</span>
            <strong>{comparison.summary.tokensDelta >= 0 ? `+${formatNumber(comparison.summary.tokensDelta)}` : formatNumber(comparison.summary.tokensDelta)}</strong>
            <span className="control-muted">{t('evals.compare.deltaDuration', { delta: comparison.summary.durationDeltaMs >= 0 ? `+${comparison.summary.durationDeltaMs}ms` : `${comparison.summary.durationDeltaMs}ms` })}</span>
          </div>
        </div>

        {comparison.harnessDiff.length > 0 && <div className="control-card eval-harness-diff">
          <strong>{t('evals.compare.harnessDiff')}</strong>
          {comparison.harnessDiff.map(diff => <div key={diff.field} className="eval-diff-row">
            <span className="plugin-meta-tag">{diff.field}</span>
            <span className="control-muted">{diff.base.slice(0, 120)}</span>
            <span>→</span>
            <span>{diff.candidate.slice(0, 120)}</span>
          </div>)}
        </div>}

        <div className="eval-cases-list">
          {comparison.cases.map(item => {
            const pw = pairwise[item.caseId]
            return <article key={item.caseId} className="control-card eval-case-card">
              <div className="eval-card-head">
                <div className="eval-run-title-line">
                  <span className="eval-status-pill" data-status={
                    item.outcome === 'improved' ? 'passed'
                      : item.outcome === 'regressed' ? 'failed'
                        : item.outcome === 'incomparable' ? 'skipped' : 'completed'
                  }>{t(`evals.compare.outcome.${item.outcome}` as MessageKey)}</span>
                  <strong>{item.caseTitle}</strong>
                </div>
                {item.base && item.candidate && <button type="button" className="btn btn-xs eval-soft-btn"
                  disabled={pairwiseBusy === item.caseId} onClick={() => void runPairwise(item.caseId)}>
                  <Scale size={12} aria-hidden="true" /> {pairwiseBusy === item.caseId ? t('evals.compare.judging') : t('evals.compare.pairwiseJudge')}
                </button>}
              </div>
              {item.incomparableReason && <p className="control-muted">{item.incomparableReason}</p>}
              {pw && <p className="eval-pairwise-note">
                <strong>{t('evals.compare.pairwiseWinner', { winner: pw.winner })}</strong> — {pw.reason}
              </p>}
              <div className="eval-compare-columns">
                <div>
                  <span className="eval-section-label">{t('evals.compare.baselineHeader', { status: item.base?.status ?? t('evals.compare.missing') })}</span>
                  <pre className="eval-output-pre">{item.base?.output || t('evals.compare.noOutput')}</pre>
                </div>
                <div>
                  <span className="eval-section-label">{t('evals.compare.candidateHeader', { status: item.candidate?.status ?? t('evals.compare.missing') })}</span>
                  <pre className="eval-output-pre">{item.candidate?.output || t('evals.compare.noOutput')}</pre>
                </div>
              </div>
            </article>
          })}
        </div>
      </>}
    </>}

    {(proposals.length > 0 || reflections.length > 0) && <section className="eval-detail">
      <div className="eval-detail-title">
        <Sparkles size={16} aria-hidden="true" />
        <h2>{t('evals.compare.proposalsHeading')}</h2>
      </div>
      {proposalError && <p role="alert">{proposalError}</p>}
      <div className="eval-cases-list">
        {proposals.map(proposal => <article key={proposal.id} className="control-card eval-case-card">
          <div className="eval-card-head">
            <div className="eval-run-title-line">
              <strong>{proposal.targetProfileName}</strong>
              <span className="eval-status-pill" data-status={
                proposal.status === 'composed' ? 'passed'
                  : proposal.status === 'probing' ? 'running'
                    : proposal.status === 'rolled_back' || proposal.status === 'dismissed' ? 'stopped' : 'completed'
              }>{t(`evals.compare.proposalStatus.${proposal.status}` as MessageKey)}</span>
              {proposal.paretoVerdict && <span className="eval-status-pill" data-status={
                proposal.paretoVerdict.status === 'pareto_improved' ? 'passed'
                  : proposal.paretoVerdict.status === 'regressed' ? 'failed' : 'skipped'
              }>{t(`evals.compare.pareto.${proposal.paretoVerdict.status}` as MessageKey)}</span>}
              <span className="plugin-meta-tag">{proposal.datasetName}</span>
            </div>
            <div className="eval-card-actions">
              {proposal.status === 'proposed' && <button type="button" className="btn btn-xs eval-soft-btn"
                disabled={proposalBusy === proposal.id} onClick={() => void probeProposal(proposal.id)}>
                <Play size={12} aria-hidden="true" /> {t('evals.compare.runProbe')}
              </button>}
              {proposal.status === 'probed' && <>
                <button type="button" className="btn btn-primary btn-xs"
                  disabled={proposalBusy === proposal.id}
                  onClick={() => void composeProposal(proposal.id, 'apply', proposal.paretoVerdict?.status === 'regressed')}>
                  <Check size={12} aria-hidden="true" /> {proposal.paretoVerdict?.status === 'regressed' ? t('evals.compare.forceApply') : t('evals.compare.applyProfile')}
                </button>
                <button type="button" className="btn btn-xs eval-soft-btn"
                  disabled={proposalBusy === proposal.id} onClick={() => void composeProposal(proposal.id, 'save_new')}>
                  {t('evals.compare.saveNewProfile')}
                </button>
                <button type="button" className="btn btn-ghost btn-xs"
                  disabled={proposalBusy === proposal.id} onClick={() => void dismissProposal(proposal.id)}>
                  <X size={12} aria-hidden="true" /> {t('evals.compare.dismiss')}
                </button>
              </>}
              {proposal.status === 'proposed' && <>
                <button type="button" className="btn btn-xs eval-soft-btn"
                  disabled={proposalBusy === proposal.id} onClick={() => void composeProposal(proposal.id, 'save_new')}>
                  {t('evals.compare.saveNewProfile')}
                </button>
                <button type="button" className="btn btn-ghost btn-xs"
                  disabled={proposalBusy === proposal.id} onClick={() => void dismissProposal(proposal.id)}>
                  <X size={12} aria-hidden="true" /> {t('evals.compare.dismiss')}
                </button>
              </>}
              {proposal.status === 'composed' && proposal.previousSnapshot && <button type="button" className="btn btn-xs eval-soft-btn"
                disabled={proposalBusy === proposal.id} onClick={() => void rollbackProposal(proposal.id)}>
                <RotateCcw size={12} aria-hidden="true" /> {t('evals.compare.rollback')}
              </button>}
            </div>
          </div>
          <p className="control-muted">{proposal.rationale}</p>
          {proposal.paretoVerdict && <div className="eval-chip-row">
            <span className="plugin-meta-tag">Dev Δ {formatSignedPercent(proposal.paretoVerdict.devPassRateDelta)}</span>
            {proposal.paretoVerdict.holdoutPassRateDelta !== undefined && <span className="plugin-meta-tag">
              Holdout Δ {formatSignedPercent(proposal.paretoVerdict.holdoutPassRateDelta)}
            </span>}
            {proposal.paretoVerdict.p50DurationDeltaMs !== undefined && <span className="plugin-meta-tag">
              p50 Δ {proposal.paretoVerdict.p50DurationDeltaMs >= 0 ? `+${proposal.paretoVerdict.p50DurationDeltaMs}ms` : `${proposal.paretoVerdict.p50DurationDeltaMs}ms`}
            </span>}
            {proposal.paretoVerdict.avgTokensDelta !== undefined && <span className="plugin-meta-tag">
              Tok Δ {proposal.paretoVerdict.avgTokensDelta >= 0 ? `+${formatNumber(proposal.paretoVerdict.avgTokensDelta)}` : formatNumber(proposal.paretoVerdict.avgTokensDelta)}
            </span>}
            {proposal.paretoVerdict.reasons.length > 0 && <span className="control-muted">{proposal.paretoVerdict.reasons.join(' ')}</span>}
          </div>}
          <div className="eval-compare-columns">
            <div>
              <span className="eval-section-label">{t('evals.compare.baseInstructions')}</span>
              <pre className="eval-output-pre">{proposal.baseInstructions || t('evals.compare.empty')}</pre>
            </div>
            <div>
              <span className="eval-section-label">{t('evals.compare.proposedInstructions')}</span>
              <pre className="eval-output-pre">{proposal.proposedInstructions}</pre>
            </div>
          </div>
        </article>)}
      </div>

      {reflections.length > 0 && <div className="eval-detail">
        <span className="eval-section-label">{t('evals.compare.reflectionLog', { count: reflections.length })}</span>
        {reflections.map(ref => <div key={ref.id} className="control-card eval-case-card">
          <div className="eval-run-title-line">
            <strong>{ref.profileName}</strong>
            <span className="plugin-meta-tag">{ref.datasetName}</span>
            {ref.passRateDelta !== undefined && <span className="eval-status-pill" data-status={ref.passRateDelta >= 0 ? 'passed' : 'failed'}>
              Δ {formatSignedPercent(ref.passRateDelta)}
            </span>}
          </div>
          <p className="control-muted">{ref.summary}</p>
        </div>)}
      </div>}
    </section>}
  </div>
}
