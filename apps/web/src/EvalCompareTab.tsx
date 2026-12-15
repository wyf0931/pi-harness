import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Check, GitCompare, Play, Scale, Sparkles, X } from 'lucide-react'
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

  async function composeProposal(proposalId: string, mode: 'apply' | 'save_new') {
    setProposalBusy(proposalId)
    setProposalError('')
    try {
      await controls.evalComposeProposal(proposalId, { mode })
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
      <p className="control-muted">Compare any two runs (or against a saved Baseline) to detect regressions, improvements, and Harness diffs.</p>
    </div>

    {completedRuns.length < 2 ? <div className="eval-empty">
      <span className="eval-empty-icon" aria-hidden="true"><GitCompare size={20} /></span>
      <h3>Run at least two evaluations to compare</h3>
      <p className="control-muted">Execute two runs on the same dataset (e.g., different Models or Profile instructions) to view side-by-side diffs.</p>
    </div> : <>
      <div className="control-card eval-compare-selectors">
        <div className="eval-inline-fields">
          <label>Baseline run (A)
            <select className="select select-sm" value={baseId} onChange={event => setBaseId(event.target.value)}>
              {completedRuns.map(run => {
                const isBase = baselines.some(b => b.runId === run.id)
                return <option key={run.id} value={run.id}>
                  {isBase ? '★ [Baseline] ' : ''}{run.datasetName} v{run.datasetVersion} · {run.harness.targetName} · {run.harness.modelLabel} ({formatPercent(run.summary.passRate)})
                </option>
              })}
            </select>
          </label>
          <label>Candidate run (B)
            <select className="select select-sm" value={candidateId} onChange={event => setCandidateId(event.target.value)}>
              {completedRuns.map(run => <option key={run.id} value={run.id}>
                {run.datasetName} v{run.datasetVersion} · {run.harness.targetName} · {run.harness.modelLabel} ({formatPercent(run.summary.passRate)})
              </option>)}
            </select>
          </label>
        </div>
      </div>

      {baseId === candidateId && <p className="control-muted">Select two different runs to compare.</p>}
      {error && <p role="alert">{error}</p>}
      {loading && <p className="control-muted">Computing read-only comparison…</p>}

      {comparison && <>
        {!comparison.comparable && <div className="eval-warning-banner" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <div>
            <strong>Not fully comparable</strong>
            <span> — {comparison.incomparableReasons.join(' ')}</span>
          </div>
        </div>}

        <div className="eval-summary-grid">
          <div className="control-card eval-stat-card">
            <span className="control-muted">Δ Pass rate</span>
            <strong>{formatSignedPercent(comparison.summary.passRateDelta)}</strong>
            <span className="control-muted">
              {formatPercent(comparison.baseRun.summary.passRate)} → {formatPercent(comparison.candidateRun.summary.passRate)}
            </span>
          </div>
          <div className="control-card eval-stat-card">
            <span className="control-muted">Case changes</span>
            <strong>+{comparison.summary.improved} improved · -{comparison.summary.regressed} regressed</strong>
            <span className="control-muted">{comparison.summary.unchanged} unchanged · {comparison.summary.incomparable} incomparable</span>
          </div>
          <div className="control-card eval-stat-card">
            <span className="control-muted">Δ Tokens</span>
            <strong>{comparison.summary.tokensDelta >= 0 ? `+${comparison.summary.tokensDelta.toLocaleString()}` : comparison.summary.tokensDelta.toLocaleString()}</strong>
            <span className="control-muted">Δ Duration: {comparison.summary.durationDeltaMs >= 0 ? `+${comparison.summary.durationDeltaMs}ms` : `${comparison.summary.durationDeltaMs}ms`}</span>
          </div>
        </div>

        {comparison.harnessDiff.length > 0 && <div className="control-card eval-harness-diff">
          <strong>Harness Snapshot Diff</strong>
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
                  }>{item.outcome}</span>
                  <strong>{item.caseTitle}</strong>
                </div>
                {item.base && item.candidate && <button type="button" className="btn btn-xs eval-soft-btn"
                  disabled={pairwiseBusy === item.caseId} onClick={() => void runPairwise(item.caseId)}>
                  <Scale size={12} aria-hidden="true" /> {pairwiseBusy === item.caseId ? 'Judging…' : 'Pairwise Judge'}
                </button>}
              </div>
              {item.incomparableReason && <p className="control-muted">{item.incomparableReason}</p>}
              {pw && <p className="eval-pairwise-note">
                <strong>Pairwise winner: {pw.winner}</strong> — {pw.reason}
              </p>}
              <div className="eval-compare-columns">
                <div>
                  <span className="eval-section-label">Baseline (A): {item.base?.status ?? 'missing'}</span>
                  <pre className="eval-output-pre">{item.base?.output || '(No output)'}</pre>
                </div>
                <div>
                  <span className="eval-section-label">Candidate (B): {item.candidate?.status ?? 'missing'}</span>
                  <pre className="eval-output-pre">{item.candidate?.output || '(No output)'}</pre>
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
        <h2>Harness² Optimization Proposals</h2>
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
                    : proposal.status === 'dismissed' ? 'stopped' : 'completed'
              }>{proposal.status}</span>
              <span className="plugin-meta-tag">{proposal.datasetName}</span>
            </div>
            <div className="eval-card-actions">
              {proposal.status === 'proposed' && <button type="button" className="btn btn-xs eval-soft-btn"
                disabled={proposalBusy === proposal.id} onClick={() => void probeProposal(proposal.id)}>
                <Play size={12} aria-hidden="true" /> Run Probe
              </button>}
              {(proposal.status === 'proposed' || proposal.status === 'probed') && <>
                <button type="button" className="btn btn-primary btn-xs"
                  disabled={proposalBusy === proposal.id} onClick={() => void composeProposal(proposal.id, 'apply')}>
                  <Check size={12} aria-hidden="true" /> Apply to Profile
                </button>
                <button type="button" className="btn btn-xs eval-soft-btn"
                  disabled={proposalBusy === proposal.id} onClick={() => void composeProposal(proposal.id, 'save_new')}>
                  Save as new Profile
                </button>
                <button type="button" className="btn btn-ghost btn-xs"
                  disabled={proposalBusy === proposal.id} onClick={() => void dismissProposal(proposal.id)}>
                  <X size={12} aria-hidden="true" /> Dismiss
                </button>
              </>}
            </div>
          </div>
          <p className="control-muted">{proposal.rationale}</p>
          <div className="eval-compare-columns">
            <div>
              <span className="eval-section-label">Base instructions</span>
              <pre className="eval-output-pre">{proposal.baseInstructions || '(Empty)'}</pre>
            </div>
            <div>
              <span className="eval-section-label">Proposed instructions</span>
              <pre className="eval-output-pre">{proposal.proposedInstructions}</pre>
            </div>
          </div>
        </article>)}
      </div>

      {reflections.length > 0 && <div className="eval-detail">
        <span className="eval-section-label">Reflection log ({reflections.length})</span>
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
