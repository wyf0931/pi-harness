import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import {
  Activity, ArrowLeft, CheckCircle2, ChevronDown, ChevronRight, CloudDownload, Download, FlaskConical,
  Grid2x2, Inbox, Pencil, Play, Plus, RefreshCw, Settings2, SkipForward, Sparkles, Square, Star, Stethoscope, ThumbsDown, ThumbsUp, Trash2, Upload, XCircle,
} from 'lucide-react'
import type {
  AgentProfile, AgentTeam, AnomalySessionSummary, EvalBaseline, EvalCase, EvalCaseInput, EvalDataset,
  EvalDeterministicGrader, EvalDeterministicMode, EvalFeedbackCandidate, EvalGrader,
  EvalGraderPreset, EvalGraderResult, EvalIsolationMode, EvalLlmJudgeGrader, EvalOutcomeGrader,
  EvalRun, EvalTrajectoryGrader, ModelChoice, ModelSettings, TracePage, Workspace,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DeleteDialog, DialogActions, errorText, Overlay, useLoad } from './control-ui.tsx'
import { EvalCompareTab } from './EvalCompareTab.tsx'
import { EvalGovernanceTab } from './EvalGovernanceTab.tsx'
import { EvalGradersTab } from './EvalGradersTab.tsx'
import { EvalSettingsDialog, FileImportDialog, HuggingFaceImportDialog } from './EvalImportDialogs.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { runDuration } from './RunStatus.tsx'
import { Select } from './SelectMenu.tsx'

type EvalTab = 'inbox' | 'datasets' | 'runs' | 'compare' | 'governance' | 'graders'

function evalStatusKey(status: string): MessageKey {
  const known = ['queued', 'running', 'completed', 'stopped', 'failed', 'passed', 'error', 'skipped', 'incomplete']
  return (known.includes(status) ? `evals.status.${status}` : 'common.unknown') as MessageKey
}

function formatDuration(ms?: number) {
  if (ms === undefined) return '—'
  if (ms < 1000) return `${ms}ms`
  return runDuration(0, ms)
}

function formatPercent(rate: number) {
  return `${Math.round(rate * 100)}%`
}

function graderSummary(grader: EvalGrader, t: (key: MessageKey, params?: Record<string, string | number>) => string): string {
  if (grader.name?.trim()) return grader.name.trim()
  if (grader.kind === 'deterministic') return t('evals.graderSummaryDet', { mode: grader.mode })
  if (grader.kind === 'trajectory') return t('evals.graderSummaryTraj')
  if (grader.kind === 'outcome') return t('evals.graderSummaryOut')
  return t('evals.graderSummaryJudge', { type: grader.judgeType })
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

export function EvaluationsPage({ workspace, workspaces, profiles, teams, openSession, diagnoseSession }: {
  workspace: string
  workspaces: Workspace[]
  profiles: AgentProfile[]
  teams: AgentTeam[]
  openSession?: (id: number, trace?: string) => void
  diagnoseSession?: (sessionId: number, runId?: string, workspaceId?: string) => void
}) {
  const { t, formatDateTime, formatNumber } = useI18n()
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

  const [anomalies, setAnomalies] = useState<AnomalySessionSummary[]>([])
  const [anomaliesLoading, setAnomaliesLoading] = useState(true)
  const [anomaliesError, setAnomaliesError] = useState('')
  const refreshAnomalies = useCallback(async () => {
    setAnomaliesLoading(true)
    try {
      setAnomalies(await controls.evalAnomalies(undefined, 25))
      setAnomaliesError('')
    } catch (cause) {
      setAnomaliesError(errorText(cause))
    } finally {
      setAnomaliesLoading(false)
    }
  }, [])
  useEffect(() => { void refreshAnomalies() }, [refreshAnomalies])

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
    { id: 'datasets', label: t('evals.tabDatasetsCount', { count: datasets.length }) },
    { id: 'inbox', label: t('evals.tabInboxCount', { count: anomalies.length }) },
    { id: 'runs', label: t('evals.tabRunsCount', { count: runs.length }) },
    { id: 'compare', label: t('evals.tabCompare') },
    { id: 'governance', label: t('evals.tabGovernance') },
    { id: 'graders', label: t('evals.tabGraders') },
  ]

  return <div className="control-list eval-page">
    <div className="eval-tabs-bar">
      <div className="app-tabs eval-tabs" role="tablist" aria-label={t('evals.sectionsAria')}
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
        <Settings2 size={14} aria-hidden="true" /> {t('evals.evalSettingsBtn')}
      </button>
    </div>

    {actionError && <p role="alert">{actionError}</p>}

    {tab === 'inbox' && <div className="eval-tabpanel" role="tabpanel" id={`${tabId}-inbox-panel`} aria-labelledby={`${tabId}-inbox-tab`}>
      <div className="eval-toolbar">
        <p className="control-muted">{t('evals.inboxIntro')}</p>
        <div className="eval-card-actions">
          <button type="button" className="btn btn-sm eval-soft-btn" onClick={() => void refreshAnomalies()} disabled={anomaliesLoading}>
            <RefreshCw size={14} aria-hidden="true" /> {t('common.refresh')}
          </button>
        </div>
      </div>
      {anomaliesError && <p role="alert">{anomaliesError}</p>}
      {anomaliesLoading && !anomalies.length && <p className="control-muted">{t('evals.loadingInbox')}</p>}
      {!anomaliesLoading && !anomalies.length && !anomaliesError && <div className="eval-empty">
        <Inbox size={26} aria-hidden="true" />
        <h3>{t('evals.emptyInboxTitle')}</h3>
        <p className="control-muted">{t('evals.emptyInboxDesc')}</p>
      </div>}
      {anomalies.length > 0 && <div className="eval-cases-list">
        {anomalies.map(item => <article className="control-card eval-case-card" key={item.sessionId}>
          <div className="control-row">
            <strong className="grow">#{item.sessionId} · {item.title}</strong>
            <span className="eval-status-badge" data-status={item.severity === 'high' ? 'failed' : item.severity === 'medium' ? 'stopped' : 'completed'}>
              {item.severity.toUpperCase()}
            </span>
            <span className="plugin-meta-tag">{item.kind === 'team' ? (item.teamName ?? 'Team') : (item.profileName ?? 'Chat')}</span>
            <span className="plugin-meta-tag">{item.workspaceLabel}</span>
            {openSession && <button type="button" className="btn btn-xs eval-soft-btn" onClick={() => openSession(item.sessionId, 'latest')}>
              <Activity size={12} aria-hidden="true" /> {t('teams.viewTrace')}
            </button>}
            {diagnoseSession && <button type="button" className="btn btn-primary btn-xs" onClick={() => diagnoseSession(item.sessionId, undefined, item.workspaceId)}>
              <Stethoscope size={12} aria-hidden="true" /> {t('evals.diagnoseBtn')}
            </button>}
          </div>
          <p>{item.headline}</p>
          <p className="control-muted">
            {item.anomalyCodes.join(' · ')} · {formatNumber(item.totalTokens)} tok · {item.steps} {t('teams.stepsShort')} · {formatDuration(item.durationMs)} · {formatDateTime(item.updatedAt, { dateStyle: 'medium', timeStyle: 'short' })}
          </p>
        </article>)}
      </div>}
    </div>}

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
          <p className="control-muted">{t('evals.datasetsIntro')}</p>
          <div className="eval-card-actions">
            <button type="button" className="btn btn-sm eval-soft-btn" onClick={() => setImportingHf(true)}>
              <CloudDownload size={14} aria-hidden="true" /> {t('evals.hfHubBtn')}
            </button>
            {datasets.length > 0 && <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreatingDataset(true)}>
              <Plus size={15} aria-hidden="true" /> {t('evals.newDataset')}
            </button>}
          </div>
        </div>
        {datasetsState.error && <p role="alert">{datasetsState.error}</p>}
        {!datasetsState.data && !datasetsState.error && <p className="control-muted" role="status">{t('evals.loadingDatasets')}</p>}
        {datasetsState.data && datasets.length === 0 && <div className="eval-empty">
          <span className="eval-empty-icon" aria-hidden="true"><FlaskConical size={20} /></span>
          <h3>{t('evals.emptyDatasetsTitle')}</h3>
          <p className="control-muted">{t('evals.emptyDatasetsDesc')}</p>
          <button type="button" className="btn btn-primary btn-sm eval-empty-cta" onClick={() => setCreatingDataset(true)}>
            <Plus size={15} aria-hidden="true" /> {t('evals.newDataset')}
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
              <span>{t('evals.casesCount', { count: dataset.cases.length })}</span>
              <span>{t('evals.updatedAt', { time: formatDateTime(dataset.updatedAt, { dateStyle: 'medium', timeStyle: 'short' }) })}</span>
            </div>
            <div className="eval-card-actions">
              <button type="button" className="btn btn-sm eval-soft-btn" onClick={() => setSelectedDatasetId(dataset.id)}>
                {t('common.open')}
              </button>
              <button type="button" className="btn btn-sm eval-soft-btn" disabled={dataset.cases.length === 0}
                onClick={() => setStartingRunFor(dataset.id)}>
                <Play size={13} aria-hidden="true" /> {t('common.run')}
              </button>
              <button type="button" className="btn btn-ghost btn-sm icon-button" aria-label={t('skills.editItemAria', { name: dataset.name })}
                title={t('evals.editDataset')} onClick={() => setEditingDataset(dataset)}>
                <Pencil size={14} aria-hidden="true" />
              </button>
              <button type="button" className="btn btn-ghost btn-sm icon-button destructive-trigger"
                aria-label={t('evals.graders.deleteAria', { name: dataset.name })} title={t('evals.deleteDataset')} onClick={() => setDeletingDataset(dataset)}>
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
          <p className="control-muted">{t('evals.runsIntro')}</p>
          <div className="eval-card-actions">
            <button type="button" className="btn btn-sm eval-soft-btn" disabled={datasets.every(item => item.cases.length === 0)}
              onClick={() => setStartingMatrix(true)}>
              <Grid2x2 size={14} aria-hidden="true" /> {t('evals.matrixRunBtn')}
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={datasets.every(item => item.cases.length === 0)}
              onClick={() => setStartingRunFor(datasets.find(item => item.cases.length > 0)?.id ?? '')}>
              <Play size={14} aria-hidden="true" /> {t('evals.newEvalRunBtn')}
            </button>
          </div>
        </div>
        {runsError && <p role="alert">{runsError}</p>}
        {runsLoading && <p className="control-muted" role="status">{t('evals.loadingRuns')}</p>}
        {!runsLoading && runs.length === 0 && <div className="eval-empty">
          <span className="eval-empty-icon" aria-hidden="true"><Activity size={20} /></span>
          <h3>{t('evals.emptyRunsTitle')}</h3>
          <p className="control-muted">{t('evals.emptyRunsDesc')}</p>
        </div>}
        <div className="eval-runs-list">
          {runs.map(run => <article key={run.id} className="control-card eval-run-row">
            <div className="eval-run-main">
              <div className="eval-run-title-line">
                <button type="button" className="eval-card-title" onClick={() => setSelectedRunId(run.id)}>
                  {run.datasetName}
                </button>
                <span className="eval-status-pill" data-status={run.status}>{t(evalStatusKey(run.status))}</span>
                <span className="plugin-meta-tag">v{run.datasetVersion}</span>
                {baselines.some(b => b.datasetId === run.datasetId && b.runId === run.id) && <span className="plugin-meta-tag">{t('evals.baselineBadge')}</span>}
                {run.trials > 1 && <span className="plugin-meta-tag">k={run.trials}</span>}
              </div>
              <p className="control-muted eval-run-sub">
                {run.harness.targetKind === 'team' ? t('evals.targetTeam') : t('evals.targetProfile')}: <strong>{run.harness.targetName}</strong>
                {' · '}{t('chat.model')}: <strong>{run.harness.modelLabel}</strong>
                {' · '}{t('sidebar.workspaceLabel')}: {run.harness.workspaceLabel}
              </p>
              <div className="eval-run-metrics">
                <span>{t('evals.passRateLabel')} <strong>{formatPercent(run.summary.passRate)}</strong> ({run.summary.passed}/{run.summary.total})</span>
                {run.summary.devPassRate !== undefined && <span>Dev: <strong>{formatPercent(run.summary.devPassRate)}</strong></span>}
                {run.summary.holdoutPassRate !== undefined && <span>Holdout: <strong>{formatPercent(run.summary.holdoutPassRate)}</strong></span>}
                {run.summary.passAtK !== undefined && <span>pass@{run.trials}: <strong>{formatPercent(run.summary.passAtK)}</strong> · pass^{run.trials}: <strong>{formatPercent(run.summary.passPowK ?? 0)}</strong></span>}
                <span>{t('evals.durationLabel')} {formatDuration(run.summary.totalDurationMs)}</span>
                {run.summary.totalTokens > 0 && <span>{t('evals.tokensLabel')} {formatNumber(run.summary.totalTokens)}</span>}
                <span>{formatDateTime(run.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}</span>
              </div>
            </div>
            <div className="eval-card-actions">
              <button type="button" className="btn btn-sm eval-soft-btn" onClick={() => setSelectedRunId(run.id)}>
                {t('evals.reportBtn')}
              </button>
              {(run.status === 'running' || run.status === 'queued') && <button type="button" className="btn btn-ghost btn-sm"
                onClick={() => void stopRun(run.id)}>
                <Square size={13} aria-hidden="true" /> {t('chat.stop')}
              </button>}
              <button type="button" className="btn btn-ghost btn-sm icon-button destructive-trigger"
                aria-label={t('evals.deleteRunAria', { id: run.id })} title={t('evals.deleteRunBtnTitle')} onClick={() => setDeletingRun(run)}>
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

    {tab === 'governance' && <div role="tabpanel" id={`${tabId}-governance-panel`} aria-labelledby={`${tabId}-governance-tab`}>
      <EvalGovernanceTab openSession={openSession} />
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
      title={t('evals.deleteDatasetTitle')}
      description={t('evals.deleteDatasetDesc', { name: deletingDataset.name, count: deletingDataset.cases.length })}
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
      title={t('evals.deleteCaseTitle')}
      description={t('evals.deleteCaseDesc', { title: deletingCase.item.title })}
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
      title={t('evals.deleteRunTitle')}
      description={t('evals.deleteRunDesc', { name: deletingRun.datasetName })}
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
  const { t } = useI18n()
  return <div className="eval-detail">
    <div className="eval-detail-header">
      <div className="eval-detail-title">
        <button type="button" className="btn btn-ghost btn-sm" onClick={back}>
          <ArrowLeft size={14} aria-hidden="true" /> {t('evals.tabDatasets')}
        </button>
        <h2>{dataset.name}</h2>
        <span className="plugin-meta-tag">v{dataset.version}</span>
      </div>
      <div className="eval-card-actions">
        <button type="button" className="btn btn-sm eval-soft-btn" onClick={importFile}>
          <Upload size={14} aria-hidden="true" /> {t('evals.importJsonlCsv')}
        </button>
        <a className="btn btn-sm eval-soft-btn" href={controls.evalExportUrl(dataset.id, 'jsonl')} download>
          <Download size={14} aria-hidden="true" /> {t('evals.exportJsonl')}
        </a>
        <button type="button" className="btn btn-sm eval-soft-btn" onClick={importFeedback}>
          <Download size={14} aria-hidden="true" /> {t('evals.importFeedback')}
        </button>
        <button type="button" className="btn btn-sm eval-soft-btn" onClick={addCase}>
          <Plus size={14} aria-hidden="true" /> {t('evals.addCase')}
        </button>
        <button type="button" className="btn btn-primary btn-sm" disabled={dataset.cases.length === 0} onClick={runDataset}>
          <Play size={14} aria-hidden="true" /> {t('evals.runEval')}
        </button>
      </div>
    </div>
    {dataset.description && <p className="control-muted">{dataset.description}</p>}
    {dataset.cases.length === 0 ? <div className="control-card eval-empty">
      <p className="control-muted">{t('evals.emptyCasesDesc')}</p>
    </div> : <div className="eval-cases-list">
      {dataset.cases.map(item => <article key={item.id} className="control-card eval-case-card">
        <div className="eval-card-head">
          <div>
            <h3>{item.title}</h3>
            <p className="eval-prompt-preview">{item.prompt}</p>
          </div>
          <div className="eval-card-actions">
            <button type="button" className="btn btn-ghost btn-sm icon-button" aria-label={t('skills.editItemAria', { name: item.title })}
              title={t('evals.editCaseTitle')} onClick={() => editCase(item)}>
              <Pencil size={14} aria-hidden="true" />
            </button>
            <button type="button" className="btn btn-ghost btn-sm icon-button destructive-trigger"
              aria-label={t('evals.graders.deleteAria', { name: item.title })} title={t('evals.deleteCaseBtnTitle')} onClick={() => deleteCase(item)}>
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="eval-chip-row">
          {item.split && <span className="plugin-meta-tag">{item.split === 'holdout' ? t('evals.splitHoldout') : t('evals.splitDev')}</span>}
          {item.severity === 'core' && <span className="plugin-meta-tag">{t('evals.severityCore')}</span>}
          {item.source?.kind === 'trace' && <span className="plugin-meta-tag">
            {item.source.vote === 'down' ? <ThumbsDown size={11} aria-hidden="true" />
              : item.source.vote === 'up' ? <ThumbsUp size={11} aria-hidden="true" /> : null}
            {' '}{t('evals.sessionNumber', { id: item.source.sessionId })}
          </span>}
          {item.graders.length === 0 && <span className="control-muted">{t('evals.noGradersBound')}</span>}
          {item.graders.map(grader => <span key={grader.id} className="plugin-meta-tag">{graderSummary(grader, t)}</span>)}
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
  const { t, formatNumber } = useI18n()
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
          <ArrowLeft size={14} aria-hidden="true" /> {t('evals.tabRuns')}
        </button>
        <h2>{run.datasetName}</h2>
        <span className="eval-status-pill" data-status={run.status}>{t(evalStatusKey(run.status))}</span>
        {isBaseline && <span className="plugin-meta-tag">{t('evals.baselineBadge')}</span>}
      </div>
      <div className="eval-card-actions">
        {(run.status === 'completed' || run.status === 'stopped') && <button type="button" className="btn btn-sm eval-soft-btn" onClick={toggleBaseline}>
          <Star size={13} aria-hidden="true" /> {isBaseline ? t('evals.clearBaseline') : t('evals.setBaseline')}
        </button>}
        {run.status === 'completed' && hasFailures && run.harness.targetKind === 'profile' && <button type="button" className="btn btn-primary btn-sm" onClick={proposeHarness}>
          <Sparkles size={13} aria-hidden="true" /> {t('evals.optimizeHarness')}
        </button>}
        {(run.status === 'running' || run.status === 'queued') && <button type="button" className="btn btn-sm eval-soft-btn" onClick={stop}>
          <Square size={13} aria-hidden="true" /> {t('evals.stopRun')}
        </button>}
      </div>
    </div>

    {run.budgetExceededReason && <div className="eval-warning-banner" role="status">
      <strong>{t('evals.budgetTriggered')}</strong> <span>{run.budgetExceededReason}</span>
    </div>}

    <div className="eval-summary-grid">
      <div className="control-card eval-stat-card">
        <span className="control-muted">{t('evals.passRate')}</span>
        <strong>{formatPercent(run.summary.passRate)}</strong>
        <span className="control-muted">
          {t('evals.passedOfTotal', { passed: run.summary.passed, total: run.summary.total })}
          {run.summary.passAtK !== undefined ? ` · pass@${run.trials} ${formatPercent(run.summary.passAtK)} · pass^${run.trials} ${formatPercent(run.summary.passPowK ?? 0)}` : ''}
        </span>
      </div>
      <div className="control-card eval-stat-card">
        <span className="control-muted">{t('evals.breakdownCalibration')}</span>
        <strong>{t('evals.failedErrored', { failed: run.summary.failed, errored: run.summary.errored })}</strong>
        <span className="control-muted">
          {run.summary.humanReviewed
            ? t('evals.humanReviewedAgreement', { reviewed: run.summary.humanReviewed, agreement: formatPercent(run.summary.humanJudgeAgreement ?? 0) })
            : t('evals.completedOfTotal', { completed: run.summary.completed, total: run.summary.total })}
        </span>
      </div>
      <div className="control-card eval-stat-card">
        <span className="control-muted">{t('evals.latencyTokens')}</span>
        <strong>{formatDuration(run.summary.totalDurationMs)}</strong>
        <span className="control-muted">
          {run.summary.p50DurationMs !== undefined ? `P50 ${formatDuration(run.summary.p50DurationMs)} · P95 ${formatDuration(run.summary.p95DurationMs)} · ` : ''}
          {run.summary.totalTokens > 0 ? t('evals.tokensShort', { count: formatNumber(run.summary.totalTokens) }) : t('evals.tokensNa')}
        </span>
      </div>
      <div className="control-card eval-stat-card">
        <span className="control-muted">{t('evals.harness')}</span>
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
              <span className="eval-status-pill" data-status={result.status}>{t(evalStatusKey(result.status))}</span>
              <strong>{result.caseTitle}</strong>
              {run.trials > 1 && <span className="plugin-meta-tag">{t('evals.trialNumber', { number: result.trialIndex + 1 })}</span>}
            </button>
              <div className="eval-result-meta">
              {result.humanReview && <span className="plugin-meta-tag">{t('evals.humanVerdict', { verdict: t(evalStatusKey(result.humanReview.verdict)) })}</span>}
              <span>{formatDuration(result.durationMs)}</span>
              {result.totalTokens !== undefined && <span>{t('evals.tokensShort', { count: formatNumber(result.totalTokens) })}</span>}
              {result.sessionId && <button type="button" className="btn btn-ghost btn-xs"
                onClick={() => openTrace(result.caseId, result.trialIndex, result.caseTitle)}>
                <Activity size={13} aria-hidden="true" /> {t('chat.trace')}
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
              <span className="eval-status-pill" data-status={verdict.status}>{t(evalStatusKey(verdict.status))}</span>
              {verdict.score !== undefined && <span className="plugin-meta-tag">{t('evals.scoreTag', { score: verdict.score })}</span>}
              {verdict.choice && <span className="plugin-meta-tag">{verdict.choice}</span>}
              <span className="control-muted">{verdict.reason}</span>
            </div>)}
          </div>}

          {result.error && <p role="alert" className="eval-inline-error">{result.error}</p>}

          {isOpen && <div className="eval-result-body">
            <div className="eval-result-meta-bar control-muted">
              <span>{t('evals.turnsCount', { count: result.turns ?? '—' })}</span>
              <span>{t('evals.toolCallsCount', { count: result.toolCalls ?? '—' })}</span>
              <span>{t('evals.toolErrorsCount', { count: result.toolErrors ?? '—' })}</span>
              <span className="eval-review-actions">
                {t('evals.humanReviewLabel')}
                <button type="button" className="btn btn-ghost btn-xs" disabled={reviewBusy === key}
                  onClick={() => void submitReview(result.caseId, result.trialIndex, 'passed')}>{t('evals.passBtn')}</button>
                <button type="button" className="btn btn-ghost btn-xs" disabled={reviewBusy === key}
                  onClick={() => void submitReview(result.caseId, result.trialIndex, 'failed')}>{t('evals.failBtn')}</button>
                {result.humanReview && <button type="button" className="btn btn-ghost btn-xs" disabled={reviewBusy === key}
                  onClick={() => void submitReview(result.caseId, result.trialIndex, null)}>{t('common.clear')}</button>}
              </span>
            </div>
            {result.gitDiffSummary && <><p className="eval-section-label">{t('evals.workspaceDiff')}</p><pre className="eval-output-pre">{result.gitDiffSummary}</pre></>}
            <p className="eval-section-label">{t('evals.assistantOutput')}</p>
            <pre className="eval-output-pre">{result.output || t('evals.emptyOutput')}</pre>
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
  const { t } = useI18n()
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

  return <Overlay title={initial ? t('evals.editDataset') : t('evals.newEvalDatasetTitle')} close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <label>{t('evals.datasetName')}
        <input className="input" value={name} required autoFocus disabled={busy}
          placeholder={t('evals.datasetNamePlaceholder')} onChange={event => setName(event.target.value)} />
      </label>
      <label>{t('evals.graders.descOptional')}
        <textarea className="textarea" rows={3} value={description} disabled={busy}
          placeholder={t('evals.datasetDescPlaceholder')}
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
  const { t } = useI18n()
  const [title, setTitle] = useState(initial?.title ?? '')
  const [prompt, setPrompt] = useState(initial?.prompt ?? '')
  const [context, setContext] = useState(initial?.context ?? '')
  const [expectedOutput, setExpectedOutput] = useState(initial?.expectedOutput ?? '')
  const [split, setSplit] = useState<'dev' | 'holdout'>(initial?.split ?? 'dev')
  const [severity, setSeverity] = useState<'core' | 'normal'>(initial?.severity ?? 'normal')
  const [graders, setGraders] = useState<EvalGrader[]>(initial?.graders ? structuredClone(initial.graders) : [])
  const [presets, setPresets] = useState<EvalGraderPreset[]>([])
  const [presetChoice, setPresetChoice] = useState('')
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
        split,
        severity,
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

  const hasExtraCaseOptions = Boolean(
    initial && (
      initial.context?.trim()
      || initial.expectedOutput?.trim()
      || (initial.split && initial.split !== 'dev')
      || (initial.severity && initial.severity !== 'normal')
    ),
  )
  const caseOptionsSummary = [
    split === 'holdout' ? t('evals.splitHoldout') : t('evals.splitDev'),
    severity === 'core' ? t('evals.severityCore') : t('evals.severityNormal'),
    ...(context.trim() || expectedOutput.trim() ? [t('evals.caseOptionsHasExtra')] : []),
  ].join(' · ')

  return <Overlay title={initial ? t('evals.caseDialogEdit') : t('evals.caseDialogAdd')} close={close} className="eval-case-dialog">
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <label>{t('evals.caseTitleLabel')}
        <input className="input" value={title} required autoFocus disabled={busy}
          placeholder={t('evals.caseTitleExample')} onChange={event => setTitle(event.target.value)} />
      </label>
      <label>{t('automations.prompt')}
        <textarea className="textarea" rows={3} value={prompt} required disabled={busy}
          placeholder={t('evals.casePromptPlaceholder')} onChange={event => setPrompt(event.target.value)} />
      </label>
      <details className="surface-disclosure" open={hasExtraCaseOptions}>
        <summary className="surface-disclosure-summary">
          <span className="surface-disclosure-heading">
            <span>{t('evals.caseOptionsTitle')}</span>
            <span className="control-muted">{caseOptionsSummary}</span>
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="surface-disclosure-body">
          <label>{t('evals.caseContextOptional')}
            <textarea className="textarea" rows={2} value={context} disabled={busy}
              placeholder={t('evals.caseContextPlaceholder')}
              onChange={event => setContext(event.target.value)} />
          </label>
          <label>{t('evals.caseExpectedOptional')}
            <textarea className="textarea" rows={2} value={expectedOutput} disabled={busy}
              placeholder={t('evals.caseExpectedPlaceholder')}
              onChange={event => setExpectedOutput(event.target.value)} />
          </label>
          <div className="eval-inline-fields">
            <div className="control-form-field">
              <span className="control-form-label">{t('evals.caseSplitLabel')}</span>
              <Select size="sm" ariaLabel={t('evals.caseSplitLabel')} value={split}
                onChange={value => setSplit(value === 'holdout' ? 'holdout' : 'dev')}>
                <option value="dev">{t('evals.splitDev')}</option>
                <option value="holdout">{t('evals.splitHoldout')}</option>
              </Select>
            </div>
            <div className="control-form-field">
              <span className="control-form-label">{t('evals.caseSeverityLabel')}</span>
              <Select size="sm" ariaLabel={t('evals.caseSeverityLabel')} value={severity}
                onChange={value => setSeverity(value === 'core' ? 'core' : 'normal')}>
                <option value="normal">{t('evals.severityNormal')}</option>
                <option value="core">{t('evals.severityCore')}</option>
              </Select>
            </div>
          </div>
        </div>
      </details>

      <div className="eval-graders-section">
        <div className="eval-graders-head">
          <span>{t('evals.gradersCount', { count: graders.length })}</span>
          <div className="eval-card-actions">
            <button type="button" className="btn btn-xs eval-soft-btn" onClick={() => setGraders(g => [...g, newGrader('deterministic')])}>
              {t('evals.addDetGrader')}
            </button>
            <button type="button" className="btn btn-xs eval-soft-btn" onClick={() => setGraders(g => [...g, newGrader('trajectory')])}>
              {t('evals.addTrajGrader')}
            </button>
            <button type="button" className="btn btn-xs eval-soft-btn" onClick={() => setGraders(g => [...g, newGrader('outcome')])}>
              {t('evals.addOutGrader')}
            </button>
            <button type="button" className="btn btn-xs eval-soft-btn" onClick={() => setGraders(g => [...g, newGrader('llm_judge')])}>
              {t('evals.addJudgeGrader')}
            </button>
            {presets.length > 0 && <Select className="eval-preset-select" size="xs" ariaLabel={t('evals.fromPresetOption')}
              value={presetChoice}
              onChange={value => {
                const found = presets.find(p => p.id === value)
                if (found) setGraders(g => [...g, { ...structuredClone(found.grader), id: crypto.randomUUID() }])
                setPresetChoice('')
              }}>
              <option value="" disabled>{t('evals.fromPresetOption')}</option>
              {presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>}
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
  const { t } = useI18n()
  if (grader.kind === 'deterministic') {
    const det = grader as EvalDeterministicGrader
    return <div className="eval-grader-editor">
      <div className="eval-grader-editor-head">
        <strong>{t('evals.detGraderHeading')}</strong>
        <button type="button" className="btn btn-ghost btn-xs destructive-trigger" onClick={onRemove}>{t('common.remove')}</button>
      </div>
      <div className="eval-inline-fields">
        <div className="control-form-field">
          <span className="control-form-label">{t('evals.modeLabel')}</span>
          <Select size="sm" ariaLabel={t('evals.modeLabel')} value={det.mode}
            onChange={value => onChange({ ...det, mode: value as EvalDeterministicMode })}>
            <option value="contains">{t('evals.modeContains')}</option>
            <option value="not_contains">{t('evals.modeNotContains')}</option>
            <option value="regex">{t('evals.modeRegex')}</option>
            <option value="json_schema">{t('evals.modeJsonSchema')}</option>
            <option value="command">{t('evals.modeCommand')}</option>
          </Select>
        </div>
        <label>{t('evals.nameOptional')}
          <input className="input input-sm" value={det.name ?? ''} placeholder={t('evals.graderLabelPlaceholder')}
            onChange={event => onChange({ ...det, name: event.target.value })} />
        </label>
      </div>
      <label>{det.mode === 'json_schema' ? t('evals.modeJsonSchema') : det.mode === 'command' ? t('evals.shellCommandLabel') : t('evals.expectedPatternLabel')}
        <textarea className="textarea" rows={2} required value={det.value}
          placeholder={det.mode === 'json_schema' ? '{"type":"object","required":["status"]}' : det.mode === 'command' ? 'test -f output.txt' : t('evals.expectedTextPlaceholder')}
          onChange={event => onChange({ ...det, value: event.target.value })} />
      </label>
    </div>
  }

  if (grader.kind === 'trajectory') {
    const traj = grader as EvalTrajectoryGrader
    const parseCsv = (raw: string) => raw.split(',').map(item => item.trim()).filter(Boolean)
    return <div className="eval-grader-editor">
      <div className="eval-grader-editor-head">
        <strong>{t('evals.trajGraderHeading')}</strong>
        <button type="button" className="btn btn-ghost btn-xs destructive-trigger" onClick={onRemove}>{t('common.remove')}</button>
      </div>
      <div className="eval-inline-fields">
        <label>{t('evals.requiredToolsLabel')}
          <input className="input input-sm" value={(traj.requiredTools ?? []).join(', ')}
            placeholder="e.g. read, delegate_agent"
            onChange={event => {
              const list = parseCsv(event.target.value)
              onChange({ ...traj, requiredTools: list.length ? list : undefined })
            }} />
        </label>
        <label>{t('evals.forbiddenToolsLabel')}
          <input className="input input-sm" value={(traj.forbiddenTools ?? []).join(', ')}
            placeholder="e.g. bash"
            onChange={event => {
              const list = parseCsv(event.target.value)
              onChange({ ...traj, forbiddenTools: list.length ? list : undefined })
            }} />
        </label>
      </div>
      <div className="eval-inline-fields">
        <label>{t('evals.maxTurns')}
          <input className="input input-sm" type="number" min={1} value={traj.maxTurns ?? ''}
            onChange={event => onChange({ ...traj, maxTurns: event.target.value ? Number(event.target.value) : undefined })} />
        </label>
        <label>{t('evals.maxTokens')}
          <input className="input input-sm" type="number" min={1} value={traj.maxTotalTokens ?? ''}
            onChange={event => onChange({ ...traj, maxTotalTokens: event.target.value ? Number(event.target.value) : undefined })} />
        </label>
        <label>{t('evals.maxDurationMs')}
          <input className="input input-sm" type="number" min={100} value={traj.maxDurationMs ?? ''}
            onChange={event => onChange({ ...traj, maxDurationMs: event.target.value ? Number(event.target.value) : undefined })} />
        </label>
      </div>
      <label className="eval-checkbox-row">
        <input type="checkbox" checked={Boolean(traj.zeroToolErrors)}
          onChange={event => onChange({ ...traj, zeroToolErrors: event.target.checked })} />
        <span>{t('evals.requireZeroToolErrors')}</span>
      </label>
    </div>
  }

  if (grader.kind === 'outcome') {
    const out = grader as EvalOutcomeGrader
    return <div className="eval-grader-editor">
      <div className="eval-grader-editor-head">
        <strong>{t('evals.outcomeGraderHeading')}</strong>
        <button type="button" className="btn btn-ghost btn-xs destructive-trigger" onClick={onRemove}>{t('common.remove')}</button>
      </div>
      <div className="eval-inline-fields">
        <label>{t('evals.filesExistLabel')}
          <input className="input input-sm" value={(out.filesExist ?? []).join(', ')}
            placeholder="e.g. report.md, out/result.json"
            onChange={event => {
              const list = event.target.value.split(',').map(s => s.trim()).filter(Boolean)
              onChange({ ...out, filesExist: list.length ? list : undefined })
            }} />
        </label>
        <label>{t('evals.verifyCommandExit0')}
          <input className="input input-sm" value={out.command ?? ''} placeholder="e.g. npm test"
            onChange={event => onChange({ ...out, command: event.target.value || undefined })} />
        </label>
      </div>
    </div>
  }

  const judge = grader as EvalLlmJudgeGrader
  return <div className="eval-grader-editor">
    <div className="eval-grader-editor-head">
      <strong>{t('evals.judgeGraderHeading')}</strong>
      <button type="button" className="btn btn-ghost btn-xs destructive-trigger" onClick={onRemove}>{t('common.remove')}</button>
    </div>
    <div className="eval-inline-fields">
      <div className="control-form-field">
        <span className="control-form-label">{t('evals.judgeMode')}</span>
        <Select size="sm" ariaLabel={t('evals.judgeMode')} value={judge.judgeType}
          onChange={value => {
            const nextType = value as 'bool' | 'score' | 'choice'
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
          <option value="bool">{t('evals.judgeModeBool')}</option>
          <option value="score">{t('evals.judgeModeScore')}</option>
          <option value="choice">{t('evals.judgeModeChoice')}</option>
        </Select>
      </div>
      <label>{t('evals.nameOptional')}
        <input className="input input-sm" value={judge.name ?? ''} placeholder={t('evals.rubricNamePlaceholder')}
          onChange={event => onChange({ ...judge, name: event.target.value })} />
      </label>
    </div>
    <label>{t('evals.evalInstructions')}
      <textarea className="textarea" rows={2} required value={judge.instructions}
        onChange={event => onChange({ ...judge, instructions: event.target.value })} />
    </label>
    {judge.judgeType === 'bool' && <div className="eval-inline-fields">
      <label>{t('evals.trueCriteria')}
        <input className="input input-sm" required value={judge.criteria.true}
          onChange={event => onChange({ ...judge, criteria: { ...judge.criteria, true: event.target.value } })} />
      </label>
      <label>{t('evals.falseCriteria')}
        <input className="input input-sm" required value={judge.criteria.false}
          onChange={event => onChange({ ...judge, criteria: { ...judge.criteria, false: event.target.value } })} />
      </label>
    </div>}
    {judge.judgeType === 'score' && <div className="eval-inline-fields">
      <label>{t('evals.orderedLevels')}
        <input className="input input-sm" required value={judge.criteria.join(', ')}
          onChange={event => {
            const levels = event.target.value.split(',').map(s => s.trim()).filter(Boolean)
            onChange({ ...judge, criteria: levels.length >= 2 ? levels : ['Low', 'High'] })
          }} />
      </label>
      <label>{t('evals.minScore')}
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
  const { t } = useI18n()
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

  return <Overlay title={t('evals.feedbackDialogTitle')} close={close}>
    <div className="control-form">
      {error && <p role="alert">{error}</p>}
      {importError && <p role="alert">{importError}</p>}
      {!data && !error && <p className="control-muted">{t('evals.loadingFeedback')}</p>}
      {data && data.length === 0 && <p className="control-muted">{t('evals.emptyFeedback')}</p>}
      {data && data.length > 0 && <div className="eval-feedback-list">
        {data.map(item => {
          const key = `${item.sessionId}:${item.messageId}`
          const isDone = doneKeys.has(key)
          return <div key={key} className="eval-feedback-row">
            <div>
              <div className="eval-run-title-line">
                <span className="plugin-meta-tag">
                  {item.vote === 'down' ? <ThumbsDown size={11} aria-hidden="true" /> : <ThumbsUp size={11} aria-hidden="true" />}
                  {' '}{item.vote === 'down' ? t('evals.disliked') : t('evals.liked')}
                </span>
                <strong>{item.sessionTitle}</strong>
              </div>
              <p className="eval-prompt-preview">{item.prompt}</p>
            </div>
            <button type="button" className="btn btn-sm eval-soft-btn" disabled={busyKey === key || isDone}
              onClick={() => void importItem(item)}>
              {isDone ? t('evals.imported') : busyKey === key ? t('evals.importing') : t('evals.import')}
            </button>
          </div>
        })}
      </div>}
      <div className="control-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={close}>{t('teams.done')}</button>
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
  const { t } = useI18n()
  const [datasetId, setDatasetId] = useState(initialDatasetId || datasets[0]?.id || '')
  const [targetKey, setTargetKey] = useState(profiles[0] ? `profile:${profiles[0].id}` : '')
  const [selectedWorkspace, setSelectedWorkspace] = useState(workspace || workspaces[0]?.id || '')
  const [modelSettings, setModelSettings] = useState<ModelSettings>()
  const [modelKey, setModelKey] = useState('')
  const [judgeKey, setJudgeKey] = useState('')
  const [trials, setTrials] = useState(1)
  const needsIsolation = useMemo(
    () => datasets.find(item => item.id === datasetId)?.cases.some(c =>
      c.graders.some(g => g.kind === 'outcome' || (g.kind === 'deterministic' && g.mode === 'command')),
    ) ?? false,
    [datasets, datasetId],
  )
  const [isolation, setIsolation] = useState<EvalIsolationMode>(() => (needsIsolation ? 'temp_copy' : 'none'))
  useEffect(() => {
    setIsolation(current => (needsIsolation && current === 'none' ? 'temp_copy' : current))
  }, [needsIsolation])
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

  const isolationLabel = isolation === 'temp_copy'
    ? t('evals.isolationTempCopy')
    : isolation === 'git_worktree'
      ? t('evals.isolationGitWorktree')
      : t('evals.isolationNone')
  const advancedSummary = maxTotalTokens.trim()
    ? t('evals.runAdvancedSummaryTokens', { trials, isolation: isolationLabel, concurrency: maxConcurrency, tokens: maxTotalTokens.trim() })
    : t('evals.runAdvancedSummary', { trials, isolation: isolationLabel, concurrency: maxConcurrency })

  return <Overlay title={t('evals.startRunTitle')} close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="control-form-field">
        <span className="control-form-label">{t('evals.dataset')}</span>
        <Select ariaLabel={t('evals.dataset')} value={datasetId} required disabled={busy} onChange={setDatasetId}>
          {datasets.map(item => <option key={item.id} value={item.id}>
            {item.name} ({t('evals.casesCount', { count: item.cases.length })})
          </option>)}
        </Select>
      </div>
      <div className="control-form-field">
        <span className="control-form-label">{t('evals.targetAgentLabel')}</span>
        <Select ariaLabel={t('evals.targetAgentLabel')} value={targetKey} required disabled={busy} onChange={setTargetKey}>
          <optgroup label={t('nav.profiles')}>
            {profiles.map(item => <option key={item.id} value={`profile:${item.id}`}>{item.name}</option>)}
          </optgroup>
          {teams.length > 0 && <optgroup label={t('nav.teams')}>
            {teams.map(item => <option key={item.id} value={`team:${item.id}`}>{item.name}</option>)}
          </optgroup>}
        </Select>
      </div>
      <div className="eval-inline-fields">
        <div className="control-form-field">
          <span className="control-form-label">{t('chat.model')}</span>
          <Select ariaLabel={t('chat.model')} value={modelKey} disabled={busy || availableModels.length === 0} onChange={setModelKey}>
            {availableModels.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
          </Select>
        </div>
        <div className="control-form-field">
          <span className="control-form-label">{t('sidebar.workspaceLabel')}</span>
          <Select ariaLabel={t('sidebar.workspaceLabel')} value={selectedWorkspace} required disabled={busy} onChange={setSelectedWorkspace}>
            {workspaces.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </Select>
        </div>
      </div>
      <details className="surface-disclosure" open={needsIsolation}>
        <summary className="surface-disclosure-summary">
          <span className="surface-disclosure-heading">
            <span>{t('evals.runAdvancedTitle')}</span>
            <span className="control-muted">{advancedSummary}</span>
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="surface-disclosure-body">
          <div className="eval-inline-fields">
            <label>{t('evals.trialsPerCase')}
              <input className="input" type="number" min={1} max={10} value={trials} disabled={busy}
                onChange={event => setTrials(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} />
            </label>
            <div className="control-form-field">
              <span className="control-form-label">{t('evals.workspaceIsolation')}</span>
              <Select size="sm" ariaLabel={t('evals.workspaceIsolation')} value={isolation} disabled={busy}
                onChange={value => setIsolation(value as EvalIsolationMode)}>
                <option value="none">{t('evals.isolationNone')}</option>
                <option value="temp_copy">{t('evals.isolationTempCopy')}</option>
                <option value="git_worktree">{t('evals.isolationGitWorktree')}</option>
              </Select>
            </div>
          </div>
          <div className="control-form-field">
            <span className="control-form-label">{t('evals.judgeOverrideOptional')}</span>
            <Select size="sm" ariaLabel={t('evals.judgeOverrideOptional')} value={judgeKey} disabled={busy} onChange={setJudgeKey}>
              <option value="">{t('evals.judgeOverrideDefault')}</option>
              {availableModels.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
            </Select>
          </div>
          <div className="eval-inline-fields">
            <label>{t('evals.maxConcurrency')}
              <input className="input input-sm" type="number" min={1} max={4} value={maxConcurrency} disabled={busy}
                onChange={event => setMaxConcurrency(Math.max(1, Math.min(4, Number(event.target.value) || 1)))} />
            </label>
            <label>{t('evals.tokenBudgetCap')}
              <input className="input input-sm" type="number" min={1} placeholder={t('settings.unlimited')} value={maxTotalTokens} disabled={busy}
                onChange={event => setMaxTotalTokens(event.target.value)} />
            </label>
          </div>
        </div>
      </details>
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
  const { t, formatNumber } = useI18n()
  const load = useCallback(() => controls.evalCaseTrace(runId, caseId, trialIndex), [runId, caseId, trialIndex])
  const { data, error } = useLoad(load)
  const selected: TracePage['selected'] = data?.selected

  return <Overlay title={t('evals.readOnlyTraceTitle', { title })} close={close} className="eval-trace-dialog">
    <div className="control-form">
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p className="control-muted">{t('plugins.loadingTrace')}</p>}
      {selected && <>
        <div className="eval-run-metrics">
          <span>{t('evals.traceStatus')} <strong>{t(`run.status.${selected.run.status}` as MessageKey)}</strong></span>
          <span>{t('evals.traceSteps', { count: selected.steps.length })}</span>
          {selected.totalTokens !== undefined && <span>{t('evals.tokensLabel')} {formatNumber(selected.totalTokens)}</span>}
        </div>
        <div className="eval-trace-steps">
          {selected.steps.map(step => <details key={step.id} className="eval-trace-step">
            <summary>
              <span className="plugin-meta-tag">{step.kind}</span>
              <strong>{step.name}</strong>
              <span className="eval-status-pill" data-status={step.status}>{t(`run.status.${step.status}` as MessageKey)}</span>
              {step.durationMs !== undefined && <span className="control-muted">{formatDuration(step.durationMs)}</span>}
              {step.totalTokens !== undefined && <span className="control-muted">{t('evals.tokensShort', { count: formatNumber(step.totalTokens) })}</span>}
            </summary>
            <div className="eval-trace-step-body">
              {step.input && <><p className="eval-section-label">{t('chat.filesInput')}</p><pre className="eval-output-pre">{step.input}</pre></>}
              {step.output && <><p className="eval-section-label">{t('chat.output')}</p><pre className="eval-output-pre">{step.output}</pre></>}
            </div>
          </details>)}
        </div>
      </>}
      <div className="control-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={close}>{t('common.close')}</button>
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
  const { t } = useI18n()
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
        setError(t('evals.matrixSelectError'))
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

  return <Overlay title={t('evals.matrixDialogTitle')} close={close} className="eval-case-dialog">
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="eval-inline-fields">
        <div className="control-form-field">
          <span className="control-form-label">{t('evals.dataset')}</span>
          <Select size="sm" ariaLabel={t('evals.dataset')} value={datasetId} required onChange={setDatasetId}>
            {datasets.map(d => <option key={d.id} value={d.id}>{d.name} ({t('evals.casesCount', { count: d.cases.length })})</option>)}
          </Select>
        </div>
        <div className="control-form-field">
          <span className="control-form-label">{t('sidebar.workspaceLabel')}</span>
          <Select size="sm" ariaLabel={t('sidebar.workspaceLabel')} value={selectedWorkspace} required onChange={setSelectedWorkspace}>
            {workspaces.map(w => <option key={w.id} value={w.id}>{w.label}</option>)}
          </Select>
        </div>
        <label>{t('evals.trialsK')}
          <input className="input input-sm" type="number" min={1} max={10} value={trials}
            onChange={event => setTrials(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} />
        </label>
      </div>
      <div>
        <span className="eval-section-label">{t('evals.targetsSelected', { count: selectedTargets.length })}</span>
        <div className="eval-chip-row">
          {profiles.map(p => {
            const key = `profile:${p.id}`
            return <label key={key} className="eval-checkbox-row plugin-meta-tag">
              <input type="checkbox" checked={selectedTargets.includes(key)} onChange={() => toggleValue(selectedTargets, key, setSelectedTargets)} />
              <span>{p.name}</span>
            </label>
          })}
          {teams.map(team => {
            const key = `team:${team.id}`
            return <label key={key} className="eval-checkbox-row plugin-meta-tag">
              <input type="checkbox" checked={selectedTargets.includes(key)} onChange={() => toggleValue(selectedTargets, key, setSelectedTargets)} />
              <span>{t('evals.teamPrefix', { name: team.name })}</span>
            </label>
          })}
        </div>
      </div>
      <div>
        <span className="eval-section-label">{t('evals.modelsSelected', { count: selectedModels.length })}</span>
        <div className="eval-chip-row">
          {availableModels.map(m => <label key={m.key} className="eval-checkbox-row plugin-meta-tag">
            <input type="checkbox" checked={selectedModels.includes(m.key)} onChange={() => toggleValue(selectedModels, m.key, setSelectedModels)} />
            <span>{m.label}</span>
          </label>)}
        </div>
      </div>
      <p className="control-muted">{t('evals.matrixLaunchHint', { count: selectedTargets.length * selectedModels.length })}</p>
      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action="Create" busy={busy} disabled={busy || !datasetId} />
    </form>
  </Overlay>
}
