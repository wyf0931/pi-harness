import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import {
  Activity, ArrowLeft, CheckCircle2, ChevronDown, ChevronRight, CloudDownload, Download, FlaskConical,
  Grid2x2, Pencil, Play, Plus, Settings2, SkipForward, Sparkles, Square, Star, ThumbsDown, ThumbsUp, Trash2, Upload, XCircle,
} from 'lucide-react'
import type {
  AgentProfile, AgentTeam, EvalBaseline, EvalCase, EvalCaseInput, EvalDataset,
  EvalDeterministicGrader, EvalDeterministicMode, EvalFeedbackCandidate, EvalGrader,
  EvalGraderPreset, EvalGraderResult, EvalIsolationMode, EvalLlmJudgeGrader, EvalOutcomeGrader,
  EvalRun, EvalTrajectoryGrader, ModelChoice, ModelSettings, TracePage, Workspace,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DeleteDialog, DialogActions, errorText, Overlay, useLoad } from './control-ui.tsx'
import { EvalCompareTab } from './EvalCompareTab.tsx'
import { EvalGradersTab } from './EvalGradersTab.tsx'
import { EvalSettingsDialog, FileImportDialog, HuggingFaceImportDialog } from './EvalImportDialogs.tsx'
import { runDuration } from './RunStatus.tsx'

type EvalTab = 'datasets' | 'runs' | 'compare' | 'graders'

function formatDuration(ms?: number) {
  if (ms === undefined) return '—'
  if (ms < 1000) return `${ms}ms`
  return runDuration(0, ms)
}

function formatPercent(rate: number) {
  return `${Math.round(rate * 100)}%`
}

function graderSummary(grader: EvalGrader): string {
  if (grader.name?.trim()) return grader.name.trim()
  if (grader.kind === 'deterministic') return `Deterministic · ${grader.mode}`
  if (grader.kind === 'trajectory') return 'Trajectory'
  if (grader.kind === 'outcome') return 'Outcome'
  return `LLM Judge · ${grader.judgeType}`
}

function newGrader(kind: EvalGrader['kind']): EvalGrader {
  const id = crypto.randomUUID()
  if (kind === 'deterministic') {
    return { id, kind: 'deterministic', mode: 'contains', value: '', caseSensitive: false }
  }
  if (kind === 'trajectory') {
    return { id, kind: 'trajectory', zeroToolErrors: true }
  }
  if (kind === 'outcome') {
    return { id, kind: 'outcome', filesExist: [], command: '' }
  }
  return {
    id,
    kind: 'llm_judge',
    judgeType: 'bool',
    instructions: 'Did the assistant answer accurately and follow all instructions?',
    criteria: { true: 'Accurate and complete response', false: 'Incorrect, incomplete, or off-topic response' },
  }
}

export function EvaluationsPage({ workspace, workspaces, profiles, teams }: {
  workspace: string
  workspaces: Workspace[]
  profiles: AgentProfile[]
  teams: AgentTeam[]
}) {
  const tabId = useId()
  const [tab, setTab] = useState<EvalTab>('datasets')
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>()
  const [selectedRunId, setSelectedRunId] = useState<string>()
  const [creatingDataset, setCreatingDataset] = useState(false)
  const [editingDataset, setEditingDataset] = useState<EvalDataset>()
  const [deletingDataset, setDeletingDataset] = useState<EvalDataset>()
  const [editingCase, setEditingCase] = useState<{ datasetId: string; item?: EvalCase }>()
  const [deletingCase, setDeletingCase] = useState<{ datasetId: string; item: EvalCase }>()
  const [importingFeedback, setImportingFeedback] = useState<string>()
  const [importingHf, setImportingHf] = useState(false)
  const [importingFile, setImportingFile] = useState<string>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [startingRunFor, setStartingRunFor] = useState<string | null>(null)
  const [startingMatrix, setStartingMatrix] = useState(false)
  const [deletingRun, setDeletingRun] = useState<EvalRun>()
  const [viewingTrace, setViewingTrace] = useState<{ runId: string; caseId: string; trialIndex: number; title: string }>()
  const [actionError, setActionError] = useState('')
  const [baselines, setBaselines] = useState<EvalBaseline[]>([])
  const [compareIds, setCompareIds] = useState<{ base?: string; candidate?: string }>({})

  const loadDatasets = useCallback(() => controls.evalDatasets(), [])
  const datasetsState = useLoad(loadDatasets)

  const [runs, setRuns] = useState<EvalRun[]>([])
  const [runsLoading, setRunsLoading] = useState(true)
  const [runsError, setRunsError] = useState('')

  const refreshRuns = useCallback(async () => {
    try {
      const [next, nextBaselines] = await Promise.all([controls.evalRuns(), controls.evalBaselines()])
      setRuns(next)
      setBaselines(nextBaselines)
      setRunsError('')
    } catch (cause) {
      setRunsError(errorText(cause))
    } finally {
      setRunsLoading(false)
    }
  }, [])

  useEffect(() => { void refreshRuns() }, [refreshRuns])

  const hasActiveRun = useMemo(
    () => runs.some(run => run.status === 'running' || run.status === 'queued'),
    [runs],
  )

  useEffect(() => {
    if (!hasActiveRun) return
    const timer = setInterval(() => { void refreshRuns() }, 1500)
    return () => clearInterval(timer)
  }, [hasActiveRun, refreshRuns])

  const datasets = useMemo(() => datasetsState.data ?? [], [datasetsState.data])
  const selectedDataset = useMemo(
    () => datasets.find(item => item.id === selectedDatasetId),
    [datasets, selectedDatasetId],
  )
  const selectedRun = useMemo(
    () => runs.find(item => item.id === selectedRunId),
    [runs, selectedRunId],
  )

  async function reloadDatasets() {
    try {
      datasetsState.setData(await controls.evalDatasets())
    } catch (cause) {
      datasetsState.setError(errorText(cause))
    }
  }

  async function stopRun(runId: string) {
    setActionError('')
    try {
      await controls.stopEvalRun(runId)
      await refreshRuns()
    } catch (cause) {
      setActionError(errorText(cause))
    }
  }

  async function toggleBaseline(run: EvalRun) {
    setActionError('')
    try {
      const isCurrent = baselines.some(b => b.datasetId === run.datasetId && b.runId === run.id)
      const next = await controls.evalSetBaseline(run.datasetId, isCurrent ? null : run.id)
      setBaselines(next)
    } catch (cause) {
      setActionError(errorText(cause))
    }
  }

  async function proposeHarness(run: EvalRun) {
    setActionError('')
    try {
      await controls.evalProposeOptimization(run.id)
      setCompareIds({ base: run.id })
      setTab('compare')
    } catch (cause) {
      setActionError(errorText(cause))
    }
  }

  const tabs: { id: EvalTab; label: string }[] = [
    { id: 'datasets', label: `Datasets (${datasets.length})` },
    { id: 'runs', label: `Runs (${runs.length})` },
    { id: 'compare', label: 'Compare' },
    { id: 'graders', label: 'Graders' },
  ]

  return <div className="control-list eval-page">
    <div className="eval-tabs-bar">
      <div className="app-tabs eval-tabs" role="tablist" aria-label="Evaluation sections"
        onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const index = tabs.findIndex(item => item.id === tab)
          const step = event.key === 'ArrowRight' ? 1 : -1
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + step + tabs.length) % tabs.length
          setTab(tabs[next].id)
          event.currentTarget.querySelectorAll('button')[next]?.focus()
        }}>
        {tabs.map(item => <button key={item.id} type="button" role="tab" id={`${tabId}-${item.id}-tab`}
          aria-controls={`${tabId}-${item.id}-panel`} aria-selected={tab === item.id}
          tabIndex={tab === item.id ? 0 : -1} onClick={() => setTab(item.id)}>{item.label}</button>)}
      </div>
      <button type="button" className="btn btn-sm eval-soft-btn" onClick={() => setSettingsOpen(true)}>
        <Settings2 size={14} aria-hidden="true" /> Eval settings
      </button>
    </div>

    {actionError && <p role="alert">{actionError}</p>}

    {tab === 'datasets' && <div className="eval-tabpanel" role="tabpanel" id={`${tabId}-datasets-panel`} aria-labelledby={`${tabId}-datasets-tab`}>
      {selectedDataset ? <DatasetDetailView
        dataset={selectedDataset}
        back={() => setSelectedDatasetId(undefined)}
        addCase={() => setEditingCase({ datasetId: selectedDataset.id })}
        editCase={item => setEditingCase({ datasetId: selectedDataset.id, item })}
        deleteCase={item => setDeletingCase({ datasetId: selectedDataset.id, item })}
        importFeedback={() => setImportingFeedback(selectedDataset.id)}
        importFile={() => setImportingFile(selectedDataset.id)}
        runDataset={() => setStartingRunFor(selectedDataset.id)}
      /> : <>
        <div className="eval-toolbar">
          <p className="control-muted">Create evaluation datasets with deterministic, trajectory, outcome, and LLM Judge graders.</p>
          <div className="eval-card-actions">
            <button type="button" className="btn btn-sm eval-soft-btn" onClick={() => setImportingHf(true)}>
              <CloudDownload size={14} aria-hidden="true" /> HuggingFace Hub
            </button>
            {datasets.length > 0 && <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreatingDataset(true)}>
              <Plus size={15} aria-hidden="true" /> New dataset
            </button>}
          </div>
        </div>
        {datasetsState.error && <p role="alert">{datasetsState.error}</p>}
        {!datasetsState.data && !datasetsState.error && <p className="control-muted" role="status">Loading datasets…</p>}
        {datasetsState.data && datasets.length === 0 && <div className="eval-empty">
          <span className="eval-empty-icon" aria-hidden="true"><FlaskConical size={20} /></span>
          <h3>No evaluation datasets yet</h3>
          <p className="control-muted">Create a dataset or save a reply from any chat or Trace to start testing your agent profiles.</p>
          <button type="button" className="btn btn-primary btn-sm eval-empty-cta" onClick={() => setCreatingDataset(true)}>
            <Plus size={15} aria-hidden="true" /> New dataset
          </button>
        </div>}
        <div className="eval-grid">
          {datasets.map(dataset => <article key={dataset.id} className="control-card eval-card">
            <div className="eval-card-head">
              <div>
                <button type="button" className="eval-card-title" onClick={() => setSelectedDatasetId(dataset.id)}>
                  {dataset.name}
                </button>
                {dataset.description && <p className="control-muted eval-card-desc">{dataset.description}</p>}
              </div>
              <span className="plugin-meta-tag">v{dataset.version}</span>
            </div>
            <div className="eval-card-meta">
              <span>{dataset.cases.length} {dataset.cases.length === 1 ? 'case' : 'cases'}</span>
              <span>Updated {new Date(dataset.updatedAt).toLocaleString()}</span>
            </div>
            <div className="eval-card-actions">
              <button type="button" className="btn btn-sm eval-soft-btn" onClick={() => setSelectedDatasetId(dataset.id)}>
                Open
              </button>
              <button type="button" className="btn btn-sm eval-soft-btn" disabled={dataset.cases.length === 0}
                onClick={() => setStartingRunFor(dataset.id)}>
                <Play size={13} aria-hidden="true" /> Run
              </button>
              <button type="button" className="btn btn-ghost btn-sm icon-button" aria-label={`Edit ${dataset.name}`}
                title="Edit dataset" onClick={() => setEditingDataset(dataset)}>
                <Pencil size={14} aria-hidden="true" />
              </button>
              <button type="button" className="btn btn-ghost btn-sm icon-button destructive-trigger"
                aria-label={`Delete ${dataset.name}`} title="Delete dataset" onClick={() => setDeletingDataset(dataset)}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          </article>)}
        </div>
      </>}
    </div>}

    {tab === 'runs' && <div className="eval-tabpanel" role="tabpanel" id={`${tabId}-runs-panel`} aria-labelledby={`${tabId}-runs-tab`}>
      {selectedRun ? <RunDetailView
        run={selectedRun}
        isBaseline={baselines.some(b => b.datasetId === selectedRun.datasetId && b.runId === selectedRun.id)}
        back={() => setSelectedRunId(undefined)}
        stop={() => void stopRun(selectedRun.id)}
        toggleBaseline={() => void toggleBaseline(selectedRun)}
        proposeHarness={() => void proposeHarness(selectedRun)}
        reviewed={async updated => {
          setRuns(current => current.map(item => item.id === updated.id ? updated : item))
        }}
        openTrace={(caseId, trialIndex, title) => setViewingTrace({ runId: selectedRun.id, caseId, trialIndex, title })}
      /> : <>
        <div className="eval-toolbar">
          <p className="control-muted">Batch & matrix evaluation runs execute in isolated sessions with budget guardrails and pass@k / pass^k metrics.</p>
          <div className="eval-card-actions">
            <button type="button" className="btn btn-sm eval-soft-btn" disabled={datasets.every(item => item.cases.length === 0)}
              onClick={() => setStartingMatrix(true)}>
              <Grid2x2 size={14} aria-hidden="true" /> Matrix run
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={datasets.every(item => item.cases.length === 0)}
              onClick={() => setStartingRunFor(datasets.find(item => item.cases.length > 0)?.id ?? '')}>
              <Play size={14} aria-hidden="true" /> New eval run
            </button>
          </div>
        </div>
        {runsError && <p role="alert">{runsError}</p>}
        {runsLoading && <p className="control-muted" role="status">Loading runs…</p>}
        {!runsLoading && runs.length === 0 && <div className="eval-empty">
          <span className="eval-empty-icon" aria-hidden="true"><Activity size={20} /></span>
          <h3>No evaluation runs yet</h3>
          <p className="control-muted">Select a dataset and target profile or team to execute your first batch evaluation.</p>
        </div>}
        <div className="eval-runs-list">
          {runs.map(run => <article key={run.id} className="control-card eval-run-row">
            <div className="eval-run-main">
              <div className="eval-run-title-line">
                <button type="button" className="eval-card-title" onClick={() => setSelectedRunId(run.id)}>
                  {run.datasetName}
                </button>
                <span className="eval-status-pill" data-status={run.status}>{run.status}</span>
                <span className="plugin-meta-tag">v{run.datasetVersion}</span>
                {baselines.some(b => b.datasetId === run.datasetId && b.runId === run.id) && <span className="plugin-meta-tag">★ Baseline</span>}
                {run.trials > 1 && <span className="plugin-meta-tag">k={run.trials}</span>}
              </div>
              <p className="control-muted eval-run-sub">
                {run.harness.targetKind === 'team' ? 'Team' : 'Profile'}: <strong>{run.harness.targetName}</strong>
                {' · '}Model: <strong>{run.harness.modelLabel}</strong>
                {' · '}Workspace: {run.harness.workspaceLabel}
              </p>
              <div className="eval-run-metrics">
                <span>Pass rate: <strong>{formatPercent(run.summary.passRate)}</strong> ({run.summary.passed}/{run.summary.total})</span>
                {run.summary.passAtK !== undefined && <span>pass@{run.trials}: <strong>{formatPercent(run.summary.passAtK)}</strong> · pass^{run.trials}: <strong>{formatPercent(run.summary.passPowK ?? 0)}</strong></span>}
                <span>Duration: {formatDuration(run.summary.totalDurationMs)}</span>
                {run.summary.totalTokens > 0 && <span>Tokens: {run.summary.totalTokens.toLocaleString()}</span>}
                <span>{new Date(run.createdAt).toLocaleString()}</span>
              </div>
            </div>
            <div className="eval-card-actions">
              <button type="button" className="btn btn-sm eval-soft-btn" onClick={() => setSelectedRunId(run.id)}>
                Report
              </button>
              {(run.status === 'running' || run.status === 'queued') && <button type="button" className="btn btn-ghost btn-sm"
                onClick={() => void stopRun(run.id)}>
                <Square size={13} aria-hidden="true" /> Stop
              </button>}
              <button type="button" className="btn btn-ghost btn-sm icon-button destructive-trigger"
                aria-label={`Delete run ${run.id}`} title="Delete run" onClick={() => setDeletingRun(run)}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          </article>)}
        </div>
      </>}
    </div>}

    {tab === 'compare' && <div role="tabpanel" id={`${tabId}-compare-panel`} aria-labelledby={`${tabId}-compare-tab`}>
      <EvalCompareTab
        runs={runs}
        baselines={baselines}
        initialBaseId={compareIds.base}
        initialCandidateId={compareIds.candidate}
        refreshRuns={refreshRuns}
      />
    </div>}

    {tab === 'graders' && <div role="tabpanel" id={`${tabId}-graders-panel`} aria-labelledby={`${tabId}-graders-tab`}>
      <EvalGradersTab />
    </div>}

    {importingHf && <HuggingFaceImportDialog
      datasets={datasets}
      close={() => setImportingHf(false)}
      imported={async datasetId => {
        setImportingHf(false)
        await reloadDatasets()
        setSelectedDatasetId(datasetId)
      }}
    />}

    {importingFile && <FileImportDialog
      datasetId={importingFile}
      close={() => setImportingFile(undefined)}
      imported={async () => {
        setImportingFile(undefined)
        await reloadDatasets()
      }}
    />}

    {settingsOpen && <EvalSettingsDialog close={() => setSettingsOpen(false)} />}

    {startingMatrix && <StartMatrixDialog
      datasets={datasets.filter(item => item.cases.length > 0)}
      workspace={workspace}
      workspaces={workspaces}
      profiles={profiles}
      teams={teams}
      close={() => setStartingMatrix(false)}
      started={async () => {
        setStartingMatrix(false)
        await refreshRuns()
        setTab('runs')
      }}
    />}

    {(creatingDataset || editingDataset) && <DatasetDialog
      initial={editingDataset}
      close={() => { setCreatingDataset(false); setEditingDataset(undefined) }}
      saved={async created => {
        setCreatingDataset(false)
        setEditingDataset(undefined)
        await reloadDatasets()
        if (!editingDataset) setSelectedDatasetId(created.id)
      }}
    />}

    {deletingDataset && <DeleteDialog
      title="Delete dataset?"
      description={<>Delete <strong>{deletingDataset.name}</strong> and its {deletingDataset.cases.length} cases? Past eval runs will remain readable.</>}
      close={() => setDeletingDataset(undefined)}
      remove={async () => {
        await controls.deleteEvalDataset(deletingDataset.id)
        if (selectedDatasetId === deletingDataset.id) setSelectedDatasetId(undefined)
        setDeletingDataset(undefined)
        await reloadDatasets()
      }}
    />}

    {editingCase && <CaseDialog
      datasetId={editingCase.datasetId}
      initial={editingCase.item}
      close={() => setEditingCase(undefined)}
      saved={async () => {
        setEditingCase(undefined)
        await reloadDatasets()
      }}
    />}

    {deletingCase && <DeleteDialog
      title="Delete eval case?"
      description={<>Remove <strong>{deletingCase.item.title}</strong> from this dataset?</>}
      close={() => setDeletingCase(undefined)}
      remove={async () => {
        await controls.deleteEvalCase(deletingCase.datasetId, deletingCase.item.id)
        setDeletingCase(undefined)
        await reloadDatasets()
      }}
    />}

    {importingFeedback && <ImportFeedbackDialog
      datasetId={importingFeedback}
      close={() => setImportingFeedback(undefined)}
      imported={async () => { await reloadDatasets() }}
    />}

    {startingRunFor !== null && <StartRunDialog
      datasets={datasets.filter(item => item.cases.length > 0)}
      initialDatasetId={startingRunFor}
      workspace={workspace}
      workspaces={workspaces}
      profiles={profiles}
      teams={teams}
      close={() => setStartingRunFor(null)}
      started={async run => {
        setStartingRunFor(null)
        await refreshRuns()
        setTab('runs')
        setSelectedRunId(run.id)
      }}
    />}

    {deletingRun && <DeleteDialog
      title="Delete eval run?"
      description={<>Delete the evaluation report for <strong>{deletingRun.datasetName}</strong>?</>}
      close={() => setDeletingRun(undefined)}
      remove={async () => {
        await controls.deleteEvalRun(deletingRun.id)
        if (selectedRunId === deletingRun.id) setSelectedRunId(undefined)
        setDeletingRun(undefined)
        await refreshRuns()
      }}
    />}

    {viewingTrace && <EvalTraceDialog
      runId={viewingTrace.runId}
      caseId={viewingTrace.caseId}
      trialIndex={viewingTrace.trialIndex}
      title={viewingTrace.title}
      close={() => setViewingTrace(undefined)}
    />}
  </div>
}

function DatasetDetailView({ dataset, back, addCase, editCase, deleteCase, importFeedback, importFile, runDataset }: {
  dataset: EvalDataset
  back: () => void
  addCase: () => void
  editCase: (item: EvalCase) => void
  deleteCase: (item: EvalCase) => void
  importFeedback: () => void
  importFile: () => void
  runDataset: () => void
}) {
  return <div className="eval-detail">
    <div className="eval-detail-header">
      <div className="eval-detail-title">
        <button type="button" className="btn btn-ghost btn-sm" onClick={back}>
          <ArrowLeft size={14} aria-hidden="true" /> Datasets
        </button>
        <h2>{dataset.name}</h2>
        <span className="plugin-meta-tag">v{dataset.version}</span>
      </div>
      <div className="eval-card-actions">
        <button type="button" className="btn btn-sm eval-soft-btn" onClick={importFile}>
          <Upload size={14} aria-hidden="true" /> Import JSONL/CSV
        </button>
        <a className="btn btn-sm eval-soft-btn" href={controls.evalExportUrl(dataset.id, 'jsonl')} download>
          <Download size={14} aria-hidden="true" /> Export JSONL
        </a>
        <button type="button" className="btn btn-sm eval-soft-btn" onClick={importFeedback}>
          <Download size={14} aria-hidden="true" /> Import feedback
        </button>
        <button type="button" className="btn btn-sm eval-soft-btn" onClick={addCase}>
          <Plus size={14} aria-hidden="true" /> Add case
        </button>
        <button type="button" className="btn btn-primary btn-sm" disabled={dataset.cases.length === 0} onClick={runDataset}>
          <Play size={14} aria-hidden="true" /> Run eval
        </button>
      </div>
    </div>
    {dataset.description && <p className="control-muted">{dataset.description}</p>}
    {dataset.cases.length === 0 ? <div className="control-card eval-empty">
      <p className="control-muted">No cases in this dataset yet. Add a case manually or import from chat feedback.</p>
    </div> : <div className="eval-cases-list">
      {dataset.cases.map(item => <article key={item.id} className="control-card eval-case-card">
        <div className="eval-card-head">
          <div>
            <h3>{item.title}</h3>
            <p className="eval-prompt-preview">{item.prompt}</p>
          </div>
          <div className="eval-card-actions">
            <button type="button" className="btn btn-ghost btn-sm icon-button" aria-label={`Edit ${item.title}`}
              title="Edit case" onClick={() => editCase(item)}>
              <Pencil size={14} aria-hidden="true" />
            </button>
            <button type="button" className="btn btn-ghost btn-sm icon-button destructive-trigger"
              aria-label={`Delete ${item.title}`} title="Delete case" onClick={() => deleteCase(item)}>
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="eval-chip-row">
          {item.source?.kind === 'trace' && <span className="plugin-meta-tag">
            {item.source.vote === 'down' ? <ThumbsDown size={11} aria-hidden="true" />
              : item.source.vote === 'up' ? <ThumbsUp size={11} aria-hidden="true" /> : null}
            {' '}Session #{item.source.sessionId}
          </span>}
          {item.graders.length === 0 && <span className="control-muted">No graders bound</span>}
          {item.graders.map(grader => <span key={grader.id} className="plugin-meta-tag">{graderSummary(grader)}</span>)}
        </div>
      </article>)}
    </div>}
  </div>
}

function RunDetailView({ run, isBaseline, back, stop, toggleBaseline, proposeHarness, reviewed, openTrace }: {
  run: EvalRun
  isBaseline: boolean
  back: () => void
  stop: () => void
  toggleBaseline: () => void
  proposeHarness: () => void
  reviewed: (updated: EvalRun) => Promise<void>
  openTrace: (caseId: string, trialIndex: number, title: string) => void
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [reviewBusy, setReviewBusy] = useState('')
  const toggle = (key: string) => setExpanded(current => ({ ...current, [key]: !current[key] }))

  async function submitReview(caseId: string, trialIndex: number, verdict: 'passed' | 'failed' | null) {
    const key = `${caseId}:${trialIndex}`
    setReviewBusy(key)
    try {
      const updated = await controls.evalReviewCase(run.id, caseId, { trialIndex, verdict })
      await reviewed(updated)
    } finally {
      setReviewBusy('')
    }
  }

  const hasFailures = run.summary.failed > 0 || run.summary.errored > 0

  return <div className="eval-detail">
    <div className="eval-detail-header">
      <div className="eval-detail-title">
        <button type="button" className="btn btn-ghost btn-sm" onClick={back}>
          <ArrowLeft size={14} aria-hidden="true" /> Runs
        </button>
        <h2>{run.datasetName}</h2>
        <span className="eval-status-pill" data-status={run.status}>{run.status}</span>
        {isBaseline && <span className="plugin-meta-tag">★ Baseline</span>}
      </div>
      <div className="eval-card-actions">
        {(run.status === 'completed' || run.status === 'stopped') && <button type="button" className="btn btn-sm eval-soft-btn" onClick={toggleBaseline}>
          <Star size={13} aria-hidden="true" /> {isBaseline ? 'Clear baseline' : 'Set as baseline'}
        </button>}
        {run.status === 'completed' && hasFailures && run.harness.targetKind === 'profile' && <button type="button" className="btn btn-primary btn-sm" onClick={proposeHarness}>
          <Sparkles size={13} aria-hidden="true" /> Optimize Harness (Harness²)
        </button>}
        {(run.status === 'running' || run.status === 'queued') && <button type="button" className="btn btn-sm eval-soft-btn" onClick={stop}>
          <Square size={13} aria-hidden="true" /> Stop run
        </button>}
      </div>
    </div>

    {run.budgetExceededReason && <div className="eval-warning-banner" role="status">
      <strong>Budget guardrail triggered:</strong> <span>{run.budgetExceededReason}</span>
    </div>}

    <div className="eval-summary-grid">
      <div className="control-card eval-stat-card">
        <span className="control-muted">Pass rate</span>
        <strong>{formatPercent(run.summary.passRate)}</strong>
        <span className="control-muted">
          {run.summary.passed} / {run.summary.total} passed
          {run.summary.passAtK !== undefined ? ` · pass@${run.trials} ${formatPercent(run.summary.passAtK)} · pass^${run.trials} ${formatPercent(run.summary.passPowK ?? 0)}` : ''}
        </span>
      </div>
      <div className="control-card eval-stat-card">
        <span className="control-muted">Breakdown & Calibration</span>
        <strong>{run.summary.failed} failed · {run.summary.errored} error</strong>
        <span className="control-muted">
          {run.summary.humanReviewed
            ? `${run.summary.humanReviewed} human reviewed · ${formatPercent(run.summary.humanJudgeAgreement ?? 0)} agreement`
            : `${run.summary.completed} / ${run.summary.total} completed`}
        </span>
      </div>
      <div className="control-card eval-stat-card">
        <span className="control-muted">Latency & Tokens</span>
        <strong>{formatDuration(run.summary.totalDurationMs)}</strong>
        <span className="control-muted">
          {run.summary.p50DurationMs !== undefined ? `P50 ${formatDuration(run.summary.p50DurationMs)} · P95 ${formatDuration(run.summary.p95DurationMs)} · ` : ''}
          {run.summary.totalTokens > 0 ? `${run.summary.totalTokens.toLocaleString()} tok` : 'Tokens n/a'}
        </span>
      </div>
      <div className="control-card eval-stat-card">
        <span className="control-muted">Harness</span>
        <strong>{run.harness.targetName}</strong>
        <span className="control-muted">{run.harness.modelLabel}{run.isolation && run.isolation !== 'none' ? ` · ${run.isolation}` : ''}</span>
      </div>
    </div>

    {run.error && <p role="alert">{run.error}</p>}

    <div className="eval-cases-list">
      {run.results.map(result => {
        const key = `${result.caseId}:${result.trialIndex}`
        const isOpen = Boolean(expanded[key])
        return <article key={key} className="control-card eval-result-card">
          <div className="eval-result-header">
            <button type="button" className="eval-result-toggle" aria-expanded={isOpen} onClick={() => toggle(key)}>
              {isOpen ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
              <span className="eval-status-pill" data-status={result.status}>{result.status}</span>
              <strong>{result.caseTitle}</strong>
              {run.trials > 1 && <span className="plugin-meta-tag">Trial #{result.trialIndex + 1}</span>}
            </button>
              <div className="eval-result-meta">
              {result.humanReview && <span className="plugin-meta-tag">Human: {result.humanReview.verdict}</span>}
              <span>{formatDuration(result.durationMs)}</span>
              {result.totalTokens !== undefined && <span>{result.totalTokens.toLocaleString()} tok</span>}
              {result.sessionId && <button type="button" className="btn btn-ghost btn-xs"
                onClick={() => openTrace(result.caseId, result.trialIndex, result.caseTitle)}>
                <Activity size={13} aria-hidden="true" /> Trace
              </button>}
            </div>
          </div>

          {result.graderResults.length > 0 && <div className="eval-grader-results">
            {result.graderResults.map((verdict: EvalGraderResult) => <div key={verdict.graderId} className="eval-grader-row">
              <span className="eval-verdict-icon" data-status={verdict.status} aria-hidden="true">
                {verdict.status === 'passed' ? <CheckCircle2 size={14} />
                  : verdict.status === 'skipped' ? <SkipForward size={14} /> : <XCircle size={14} />}
              </span>
              <strong>{verdict.graderName}</strong>
              <span className="eval-status-pill" data-status={verdict.status}>{verdict.status}</span>
              {verdict.score !== undefined && <span className="plugin-meta-tag">score {verdict.score}</span>}
              {verdict.choice && <span className="plugin-meta-tag">{verdict.choice}</span>}
              <span className="control-muted">{verdict.reason}</span>
            </div>)}
          </div>}

          {result.error && <p role="alert" className="eval-inline-error">{result.error}</p>}

          {isOpen && <div className="eval-result-body">
            <div className="eval-result-meta-bar control-muted">
              <span>Turns: {result.turns ?? '—'}</span>
              <span>Tool calls: {result.toolCalls ?? '—'}</span>
              <span>Tool errors: {result.toolErrors ?? '—'}</span>
              <span className="eval-review-actions">
                Human review:
                <button type="button" className="btn btn-ghost btn-xs" disabled={reviewBusy === key}
                  onClick={() => void submitReview(result.caseId, result.trialIndex, 'passed')}>Pass</button>
                <button type="button" className="btn btn-ghost btn-xs" disabled={reviewBusy === key}
                  onClick={() => void submitReview(result.caseId, result.trialIndex, 'failed')}>Fail</button>
                {result.humanReview && <button type="button" className="btn btn-ghost btn-xs" disabled={reviewBusy === key}
                  onClick={() => void submitReview(result.caseId, result.trialIndex, null)}>Clear</button>}
              </span>
            </div>
            {result.gitDiffSummary && <><p className="eval-section-label">Workspace diff</p><pre className="eval-output-pre">{result.gitDiffSummary}</pre></>}
            <p className="eval-section-label">Assistant output</p>
            <pre className="eval-output-pre">{result.output || '(Empty output)'}</pre>
          </div>}
        </article>
      })}
    </div>
  </div>
}

function DatasetDialog({ initial, close, saved }: {
  initial?: EvalDataset
  close: () => void
  saved: (dataset: EvalDataset) => Promise<void>
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = initial
        ? await controls.updateEvalDataset(initial.id, { name, description })
        : await controls.createEvalDataset({ name, description })
      await saved(result)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return <Overlay title={initial ? 'Edit dataset' : 'New eval dataset'} close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <label>Dataset name
        <input className="input" value={name} required autoFocus disabled={busy}
          placeholder="e.g. Coding assistant regression" onChange={event => setName(event.target.value)} />
      </label>
      <label>Description (optional)
        <textarea className="textarea" rows={3} value={description} disabled={busy}
          placeholder="What behavior or capability does this dataset verify?"
          onChange={event => setDescription(event.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action={initial ? 'Save' : 'Create'} busy={busy} disabled={busy} />
    </form>
  </Overlay>
}

function CaseDialog({ datasetId, initial, close, saved }: {
  datasetId: string
  initial?: EvalCase
  close: () => void
  saved: () => Promise<void>
}) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [prompt, setPrompt] = useState(initial?.prompt ?? '')
  const [context, setContext] = useState(initial?.context ?? '')
  const [expectedOutput, setExpectedOutput] = useState(initial?.expectedOutput ?? '')
  const [graders, setGraders] = useState<EvalGrader[]>(initial?.graders ? structuredClone(initial.graders) : [])
  const [presets, setPresets] = useState<EvalGraderPreset[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void controls.evalGraderPresets().then(setPresets).catch(() => {})
  }, [])

  function updateGrader(index: number, next: EvalGrader) {
    setGraders(current => current.map((item, idx) => idx === index ? next : item))
  }

  function removeGrader(index: number) {
    setGraders(current => current.filter((_, idx) => idx !== index))
  }

  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const payload: EvalCaseInput = {
        title,
        prompt,
        context: context.trim() || undefined,
        expectedOutput: expectedOutput.trim() || undefined,
        graders,
      }
      if (initial) await controls.updateEvalCase(datasetId, initial.id, payload)
      else await controls.addEvalCase(datasetId, payload)
      await saved()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return <Overlay title={initial ? 'Edit eval case' : 'Add eval case'} close={close} className="eval-case-dialog">
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <label>Case title
        <input className="input" value={title} required autoFocus disabled={busy}
          placeholder="e.g. Lists workspace files without error" onChange={event => setTitle(event.target.value)} />
      </label>
      <label>Prompt
        <textarea className="textarea" rows={3} value={prompt} required disabled={busy}
          placeholder="User prompt sent to the agent" onChange={event => setPrompt(event.target.value)} />
      </label>
      <label>Context (optional)
        <textarea className="textarea" rows={2} value={context} disabled={busy}
          placeholder="Optional background context prepended to the prompt"
          onChange={event => setContext(event.target.value)} />
      </label>
      <label>Expected output / reference (optional)
        <textarea className="textarea" rows={2} value={expectedOutput} disabled={busy}
          placeholder="Optional reference answer passed to LLM Judge"
          onChange={event => setExpectedOutput(event.target.value)} />
      </label>

      <div className="eval-graders-section">
        <div className="eval-graders-head">
          <span>Graders ({graders.length})</span>
          <div className="eval-card-actions">
            <button type="button" className="btn btn-xs eval-soft-btn" onClick={() => setGraders(g => [...g, newGrader('deterministic')])}>
              + Deterministic
            </button>
            <button type="button" className="btn btn-xs eval-soft-btn" onClick={() => setGraders(g => [...g, newGrader('trajectory')])}>
              + Trajectory
            </button>
            <button type="button" className="btn btn-xs eval-soft-btn" onClick={() => setGraders(g => [...g, newGrader('outcome')])}>
              + Outcome
            </button>
            <button type="button" className="btn btn-xs eval-soft-btn" onClick={() => setGraders(g => [...g, newGrader('llm_judge')])}>
              + LLM Judge
            </button>
            {presets.length > 0 && <select className="select select-xs" defaultValue=""
              onChange={event => {
                const found = presets.find(p => p.id === event.target.value)
                if (found) setGraders(g => [...g, { ...structuredClone(found.grader), id: crypto.randomUUID() }])
                event.target.value = ''
              }}>
              <option value="" disabled>+ From preset…</option>
              {presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>}
          </div>
        </div>
        {graders.map((grader, index) => <GraderEditor
          key={grader.id}
          grader={grader}
          onChange={next => updateGrader(index, next)}
          onRemove={() => removeGrader(index)}
        />)}
      </div>

      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action={initial ? 'Save' : 'Add'} busy={busy} disabled={busy} />
    </form>
  </Overlay>
}

function GraderEditor({ grader, onChange, onRemove }: {
  grader: EvalGrader
  onChange: (next: EvalGrader) => void
  onRemove: () => void
}) {
  if (grader.kind === 'deterministic') {
    const det = grader as EvalDeterministicGrader
    return <div className="eval-grader-editor">
      <div className="eval-grader-editor-head">
        <strong>Deterministic grader</strong>
        <button type="button" className="btn btn-ghost btn-xs destructive-trigger" onClick={onRemove}>Remove</button>
      </div>
      <div className="eval-inline-fields">
        <label>Mode
          <select className="select select-sm" value={det.mode}
            onChange={event => onChange({ ...det, mode: event.target.value as EvalDeterministicMode })}>
            <option value="contains">Contains substring</option>
            <option value="not_contains">Does not contain</option>
            <option value="regex">Regex match</option>
            <option value="json_schema">JSON Schema</option>
            <option value="command">Local command exit code</option>
          </select>
        </label>
        <label>Name (optional)
          <input className="input input-sm" value={det.name ?? ''} placeholder="Grader label"
            onChange={event => onChange({ ...det, name: event.target.value })} />
        </label>
      </div>
      <label>{det.mode === 'json_schema' ? 'JSON Schema' : det.mode === 'command' ? 'Shell command (runs in workspace)' : 'Expected value / pattern'}
        <textarea className="textarea" rows={2} required value={det.value}
          placeholder={det.mode === 'json_schema' ? '{"type":"object","required":["status"]}' : det.mode === 'command' ? 'test -f output.txt' : 'Expected text'}
          onChange={event => onChange({ ...det, value: event.target.value })} />
      </label>
    </div>
  }

  if (grader.kind === 'trajectory') {
    const traj = grader as EvalTrajectoryGrader
    const parseCsv = (raw: string) => raw.split(',').map(item => item.trim()).filter(Boolean)
    return <div className="eval-grader-editor">
      <div className="eval-grader-editor-head">
        <strong>Trajectory grader</strong>
        <button type="button" className="btn btn-ghost btn-xs destructive-trigger" onClick={onRemove}>Remove</button>
      </div>
      <div className="eval-inline-fields">
        <label>Required tools (comma-separated)
          <input className="input input-sm" value={(traj.requiredTools ?? []).join(', ')}
            placeholder="e.g. read, delegate_agent"
            onChange={event => {
              const list = parseCsv(event.target.value)
              onChange({ ...traj, requiredTools: list.length ? list : undefined })
            }} />
        </label>
        <label>Forbidden tools
          <input className="input input-sm" value={(traj.forbiddenTools ?? []).join(', ')}
            placeholder="e.g. bash"
            onChange={event => {
              const list = parseCsv(event.target.value)
              onChange({ ...traj, forbiddenTools: list.length ? list : undefined })
            }} />
        </label>
      </div>
      <div className="eval-inline-fields">
        <label>Max turns
          <input className="input input-sm" type="number" min={1} value={traj.maxTurns ?? ''}
            onChange={event => onChange({ ...traj, maxTurns: event.target.value ? Number(event.target.value) : undefined })} />
        </label>
        <label>Max tokens
          <input className="input input-sm" type="number" min={1} value={traj.maxTotalTokens ?? ''}
            onChange={event => onChange({ ...traj, maxTotalTokens: event.target.value ? Number(event.target.value) : undefined })} />
        </label>
        <label>Max duration (ms)
          <input className="input input-sm" type="number" min={100} value={traj.maxDurationMs ?? ''}
            onChange={event => onChange({ ...traj, maxDurationMs: event.target.value ? Number(event.target.value) : undefined })} />
        </label>
      </div>
      <label className="eval-checkbox-row">
        <input type="checkbox" checked={Boolean(traj.zeroToolErrors)}
          onChange={event => onChange({ ...traj, zeroToolErrors: event.target.checked })} />
        <span>Require zero tool errors</span>
      </label>
    </div>
  }

  if (grader.kind === 'outcome') {
    const out = grader as EvalOutcomeGrader
    return <div className="eval-grader-editor">
      <div className="eval-grader-editor-head">
        <strong>Workspace outcome grader</strong>
        <button type="button" className="btn btn-ghost btn-xs destructive-trigger" onClick={onRemove}>Remove</button>
      </div>
      <div className="eval-inline-fields">
        <label>Files expected to exist (comma-separated)
          <input className="input input-sm" value={(out.filesExist ?? []).join(', ')}
            placeholder="e.g. report.md, out/result.json"
            onChange={event => {
              const list = event.target.value.split(',').map(s => s.trim()).filter(Boolean)
              onChange({ ...out, filesExist: list.length ? list : undefined })
            }} />
        </label>
        <label>Verification command (exit 0 = pass)
          <input className="input input-sm" value={out.command ?? ''} placeholder="e.g. npm test"
            onChange={event => onChange({ ...out, command: event.target.value || undefined })} />
        </label>
      </div>
    </div>
  }

  const judge = grader as EvalLlmJudgeGrader
  return <div className="eval-grader-editor">
    <div className="eval-grader-editor-head">
      <strong>LLM-as-a-Judge (Decision Model)</strong>
      <button type="button" className="btn btn-ghost btn-xs destructive-trigger" onClick={onRemove}>Remove</button>
    </div>
    <div className="eval-inline-fields">
      <label>Judge mode
        <select className="select select-sm" value={judge.judgeType}
          onChange={event => {
            const nextType = event.target.value as 'bool' | 'score' | 'choice'
            if (nextType === 'bool') {
              onChange({
                id: judge.id, kind: 'llm_judge', name: judge.name, instructions: judge.instructions,
                judgeType: 'bool', criteria: { true: 'Satisfies rubric', false: 'Fails rubric' },
              })
            } else if (nextType === 'score') {
              onChange({
                id: judge.id, kind: 'llm_judge', name: judge.name, instructions: judge.instructions,
                judgeType: 'score', criteria: ['Poor', 'Acceptable', 'Excellent'], minScore: 0.5,
              })
            } else {
              onChange({
                id: judge.id, kind: 'llm_judge', name: judge.name, instructions: judge.instructions,
                judgeType: 'choice', criteria: { pass: 'Meets criteria', fail: 'Does not meet criteria' }, passingChoices: ['pass'],
              })
            }
          }}>
          <option value="bool">Pass / Fail (bool)</option>
          <option value="score">Score rubric (score)</option>
          <option value="choice">Label choice (choice)</option>
        </select>
      </label>
      <label>Name (optional)
        <input className="input input-sm" value={judge.name ?? ''} placeholder="Rubric name"
          onChange={event => onChange({ ...judge, name: event.target.value })} />
      </label>
    </div>
    <label>Evaluation instructions
      <textarea className="textarea" rows={2} required value={judge.instructions}
        onChange={event => onChange({ ...judge, instructions: event.target.value })} />
    </label>
    {judge.judgeType === 'bool' && <div className="eval-inline-fields">
      <label>True criteria
        <input className="input input-sm" required value={judge.criteria.true}
          onChange={event => onChange({ ...judge, criteria: { ...judge.criteria, true: event.target.value } })} />
      </label>
      <label>False criteria
        <input className="input input-sm" required value={judge.criteria.false}
          onChange={event => onChange({ ...judge, criteria: { ...judge.criteria, false: event.target.value } })} />
      </label>
    </div>}
    {judge.judgeType === 'score' && <div className="eval-inline-fields">
      <label>Ordered levels (comma-separated)
        <input className="input input-sm" required value={judge.criteria.join(', ')}
          onChange={event => {
            const levels = event.target.value.split(',').map(s => s.trim()).filter(Boolean)
            onChange({ ...judge, criteria: levels.length >= 2 ? levels : ['Low', 'High'] })
          }} />
      </label>
      <label>Min score (0–1)
        <input className="input input-sm" type="number" step="0.1" min={0} max={1} value={judge.minScore ?? 0.5}
          onChange={event => onChange({ ...judge, minScore: Number(event.target.value) })} />
      </label>
    </div>}
  </div>
}

function ImportFeedbackDialog({ datasetId, close, imported }: {
  datasetId: string
  close: () => void
  imported: () => Promise<void>
}) {
  const load = useCallback(() => controls.evalFeedbackCandidates(), [])
  const { data, error } = useLoad(load)
  const [busyKey, setBusyKey] = useState('')
  const [doneKeys, setDoneKeys] = useState<ReadonlySet<string>>(new Set())
  const [importError, setImportError] = useState('')

  async function importItem(item: EvalFeedbackCandidate) {
    const key = `${item.sessionId}:${item.messageId}`
    setBusyKey(key)
    setImportError('')
    try {
      await controls.importEvalCaseFromSession(datasetId, {
        sessionId: item.sessionId,
        messageId: item.messageId,
      })
      setDoneKeys(current => new Set(current).add(key))
      await imported()
    } catch (cause) {
      setImportError(errorText(cause))
    } finally {
      setBusyKey('')
    }
  }

  return <Overlay title="Import from reply feedback" close={close}>
    <div className="control-form">
      {error && <p role="alert">{error}</p>}
      {importError && <p role="alert">{importError}</p>}
      {!data && !error && <p className="control-muted">Loading feedback messages…</p>}
      {data && data.length === 0 && <p className="control-muted">No liked or disliked replies found yet. Use the thumbs up/down buttons in chat to mark replies.</p>}
      {data && data.length > 0 && <div className="eval-feedback-list">
        {data.map(item => {
          const key = `${item.sessionId}:${item.messageId}`
          const isDone = doneKeys.has(key)
          return <div key={key} className="eval-feedback-row">
            <div>
              <div className="eval-run-title-line">
                <span className="plugin-meta-tag">
                  {item.vote === 'down' ? <ThumbsDown size={11} aria-hidden="true" /> : <ThumbsUp size={11} aria-hidden="true" />}
                  {' '}{item.vote === 'down' ? 'Disliked' : 'Liked'}
                </span>
                <strong>{item.sessionTitle}</strong>
              </div>
              <p className="eval-prompt-preview">{item.prompt}</p>
            </div>
            <button type="button" className="btn btn-sm eval-soft-btn" disabled={busyKey === key || isDone}
              onClick={() => void importItem(item)}>
              {isDone ? 'Imported' : busyKey === key ? 'Importing…' : 'Import'}
            </button>
          </div>
        })}
      </div>}
      <div className="control-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={close}>Done</button>
      </div>
    </div>
  </Overlay>
}

function StartRunDialog({ datasets, initialDatasetId, workspace, workspaces, profiles, teams, close, started }: {
  datasets: EvalDataset[]
  initialDatasetId: string
  workspace: string
  workspaces: Workspace[]
  profiles: AgentProfile[]
  teams: AgentTeam[]
  close: () => void
  started: (run: EvalRun) => Promise<void>
}) {
  const [datasetId, setDatasetId] = useState(initialDatasetId || datasets[0]?.id || '')
  const [targetKey, setTargetKey] = useState(profiles[0] ? `profile:${profiles[0].id}` : '')
  const [selectedWorkspace, setSelectedWorkspace] = useState(workspace || workspaces[0]?.id || '')
  const [modelSettings, setModelSettings] = useState<ModelSettings>()
  const [modelKey, setModelKey] = useState('')
  const [judgeKey, setJudgeKey] = useState('')
  const [trials, setTrials] = useState(1)
  const [isolation, setIsolation] = useState<EvalIsolationMode>('none')
  const [maxTotalTokens, setMaxTotalTokens] = useState('')
  const [maxConcurrency, setMaxConcurrency] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void controls.models().then(settings => {
      if (!active) return
      setModelSettings(settings)
      setModelKey(`${settings.selected.provider}:${settings.selected.modelId}`)
    }).catch(cause => {
      if (active) setError(errorText(cause))
    })
    return () => { active = false }
  }, [])

  const availableModels = useMemo(() => {
    if (!modelSettings) return []
    return modelSettings.providers
      .filter(provider => provider.enabled && provider.configured)
      .flatMap(provider => provider.models.map(model => ({
        key: `${provider.id}:${model.id}`,
        label: `${provider.name} · ${model.name}`,
        choice: { provider: provider.id, modelId: model.id } as ModelChoice,
      })))
  }, [modelSettings])

  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const [kind, id] = targetKey.split(':')
      const chosen = availableModels.find(item => item.key === modelKey)?.choice
      const chosenJudge = availableModels.find(item => item.key === judgeKey)?.choice
      const budgetTokens = Number(maxTotalTokens)
      const run = await controls.startEvalRun({
        datasetId,
        workspace: selectedWorkspace,
        ...(kind === 'team' ? { team: id } : { profile: id }),
        ...(chosen ? { model: chosen } : {}),
        ...(chosenJudge ? { judgeModel: chosenJudge } : {}),
        trials,
        isolation,
        budget: {
          maxConcurrency,
          ...(budgetTokens > 0 ? { maxTotalTokens: budgetTokens } : {}),
        },
      })
      await started(run)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return <Overlay title="Start evaluation run" close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <label>Dataset
        <select className="select" value={datasetId} required disabled={busy}
          onChange={event => setDatasetId(event.target.value)}>
          {datasets.map(item => <option key={item.id} value={item.id}>
            {item.name} ({item.cases.length} {item.cases.length === 1 ? 'case' : 'cases'})
          </option>)}
        </select>
      </label>
      <label>Target agent (Profile or Team)
        <select className="select" value={targetKey} required disabled={busy}
          onChange={event => setTargetKey(event.target.value)}>
          <optgroup label="Profiles">
            {profiles.map(item => <option key={item.id} value={`profile:${item.id}`}>{item.name}</option>)}
          </optgroup>
          {teams.length > 0 && <optgroup label="Teams">
            {teams.map(item => <option key={item.id} value={`team:${item.id}`}>{item.name}</option>)}
          </optgroup>}
        </select>
      </label>
      <label>Model
        <select className="select" value={modelKey} disabled={busy || availableModels.length === 0}
          onChange={event => setModelKey(event.target.value)}>
          {availableModels.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
      </label>
      <div className="eval-inline-fields">
        <label>Workspace
          <select className="select" value={selectedWorkspace} required disabled={busy}
            onChange={event => setSelectedWorkspace(event.target.value)}>
            {workspaces.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label>Trials per case (k)
          <input className="input" type="number" min={1} max={10} value={trials} disabled={busy}
            onChange={event => setTrials(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} />
        </label>
      </div>
      <div className="eval-inline-fields">
        <label>Judge model override (optional)
          <select className="select select-sm" value={judgeKey} disabled={busy} onChange={event => setJudgeKey(event.target.value)}>
            <option value="">Default (Eval Settings / Decision Model)</option>
            {availableModels.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
        <label>Workspace isolation
          <select className="select select-sm" value={isolation} disabled={busy}
            onChange={event => setIsolation(event.target.value as EvalIsolationMode)}>
            <option value="none">Direct workspace</option>
            <option value="temp_copy">Isolated temp copy</option>
            <option value="git_worktree">Git worktree snapshot</option>
          </select>
        </label>
      </div>
      <div className="eval-inline-fields">
        <label>Max concurrency (1–4)
          <input className="input input-sm" type="number" min={1} max={4} value={maxConcurrency} disabled={busy}
            onChange={event => setMaxConcurrency(Math.max(1, Math.min(4, Number(event.target.value) || 1)))} />
        </label>
        <label>Token budget cap (optional)
          <input className="input input-sm" type="number" min={1} placeholder="Unlimited" value={maxTotalTokens} disabled={busy}
            onChange={event => setMaxTotalTokens(event.target.value)} />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action="Create" busy={busy} disabled={busy || !datasetId} />
    </form>
  </Overlay>
}

function EvalTraceDialog({ runId, caseId, trialIndex, title, close }: {
  runId: string
  caseId: string
  trialIndex: number
  title: string
  close: () => void
}) {
  const load = useCallback(() => controls.evalCaseTrace(runId, caseId, trialIndex), [runId, caseId, trialIndex])
  const { data, error } = useLoad(load)
  const selected: TracePage['selected'] = data?.selected

  return <Overlay title={`Read-only Trace · ${title}`} close={close} className="eval-trace-dialog">
    <div className="control-form">
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p className="control-muted">Loading trace…</p>}
      {selected && <>
        <div className="eval-run-metrics">
          <span>Status: <strong>{selected.run.status}</strong></span>
          <span>Steps: {selected.steps.length}</span>
          {selected.totalTokens !== undefined && <span>Tokens: {selected.totalTokens.toLocaleString()}</span>}
        </div>
        <div className="eval-trace-steps">
          {selected.steps.map(step => <details key={step.id} className="eval-trace-step">
            <summary>
              <span className="plugin-meta-tag">{step.kind}</span>
              <strong>{step.name}</strong>
              <span className="eval-status-pill" data-status={step.status}>{step.status}</span>
              {step.durationMs !== undefined && <span className="control-muted">{formatDuration(step.durationMs)}</span>}
              {step.totalTokens !== undefined && <span className="control-muted">{step.totalTokens} tok</span>}
            </summary>
            <div className="eval-trace-step-body">
              {step.input && <><p className="eval-section-label">Input</p><pre className="eval-output-pre">{step.input}</pre></>}
              {step.output && <><p className="eval-section-label">Output</p><pre className="eval-output-pre">{step.output}</pre></>}
            </div>
          </details>)}
        </div>
      </>}
      <div className="control-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={close}>Close</button>
      </div>
    </div>
  </Overlay>
}

function StartMatrixDialog({ datasets, workspace, workspaces, profiles, teams, close, started }: {
  datasets: EvalDataset[]
  workspace: string
  workspaces: Workspace[]
  profiles: AgentProfile[]
  teams: AgentTeam[]
  close: () => void
  started: () => Promise<void>
}) {
  const [datasetId, setDatasetId] = useState(datasets[0]?.id ?? '')
  const [selectedWorkspace, setSelectedWorkspace] = useState(workspace || workspaces[0]?.id || '')
  const [selectedTargets, setSelectedTargets] = useState<string[]>(profiles[0] ? [`profile:${profiles[0].id}`] : [])
  const [selectedModels, setSelectedModels] = useState<string[]>([])
  const [modelSettings, setModelSettings] = useState<ModelSettings>()
  const [trials, setTrials] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void controls.models().then(settings => {
      setModelSettings(settings)
      setSelectedModels([`${settings.selected.provider}:${settings.selected.modelId}`])
    }).catch(cause => setError(errorText(cause)))
  }, [])

  const availableModels = useMemo(() => {
    if (!modelSettings) return []
    return modelSettings.providers
      .filter(p => p.enabled && p.configured)
      .flatMap(p => p.models.map(m => ({
        key: `${p.id}:${m.id}`,
        label: `${p.name} · ${m.name}`,
        choice: { provider: p.id, modelId: m.id } as ModelChoice,
      })))
  }, [modelSettings])

  function toggleValue(list: string[], value: string, setter: (next: string[]) => void) {
    setter(list.includes(value) ? list.filter(v => v !== value) : [...list, value])
  }

  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const targets = selectedTargets.map(entry => {
        const [kind, id] = entry.split(':')
        return kind === 'team' ? { kind: 'team' as const, id } : { kind: 'profile' as const, id }
      })
      const models = availableModels.filter(item => selectedModels.includes(item.key)).map(item => item.choice)
      if (!targets.length || !models.length) {
        setError('Select at least one target and one model.')
        setBusy(false)
        return
      }
      await controls.evalStartMatrix({ datasetId, workspace: selectedWorkspace, targets, models, trials })
      await started()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return <Overlay title="Launch matrix experiment" close={close} className="eval-case-dialog">
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="eval-inline-fields">
        <label>Dataset
          <select className="select select-sm" value={datasetId} required onChange={event => setDatasetId(event.target.value)}>
            {datasets.map(d => <option key={d.id} value={d.id}>{d.name} ({d.cases.length} cases)</option>)}
          </select>
        </label>
        <label>Workspace
          <select className="select select-sm" value={selectedWorkspace} required onChange={event => setSelectedWorkspace(event.target.value)}>
            {workspaces.map(w => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select>
        </label>
        <label>Trials (k)
          <input className="input input-sm" type="number" min={1} max={10} value={trials}
            onChange={event => setTrials(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} />
        </label>
      </div>
      <div>
        <span className="eval-section-label">Targets ({selectedTargets.length} selected)</span>
        <div className="eval-chip-row">
          {profiles.map(p => {
            const key = `profile:${p.id}`
            return <label key={key} className="eval-checkbox-row plugin-meta-tag">
              <input type="checkbox" checked={selectedTargets.includes(key)} onChange={() => toggleValue(selectedTargets, key, setSelectedTargets)} />
              <span>{p.name}</span>
            </label>
          })}
          {teams.map(t => {
            const key = `team:${t.id}`
            return <label key={key} className="eval-checkbox-row plugin-meta-tag">
              <input type="checkbox" checked={selectedTargets.includes(key)} onChange={() => toggleValue(selectedTargets, key, setSelectedTargets)} />
              <span>Team: {t.name}</span>
            </label>
          })}
        </div>
      </div>
      <div>
        <span className="eval-section-label">Models ({selectedModels.length} selected)</span>
        <div className="eval-chip-row">
          {availableModels.map(m => <label key={m.key} className="eval-checkbox-row plugin-meta-tag">
            <input type="checkbox" checked={selectedModels.includes(m.key)} onChange={() => toggleValue(selectedModels, m.key, setSelectedModels)} />
            <span>{m.label}</span>
          </label>)}
        </div>
      </div>
      <p className="control-muted">Will launch {selectedTargets.length * selectedModels.length} linked evaluation run(s).</p>
      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action="Create" busy={busy} disabled={busy || !datasetId} />
    </form>
  </Overlay>
}
