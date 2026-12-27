import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertCircle, Check, ChevronDown, ChevronUp, Copy, Download, FileText, FlaskConical, History, Stethoscope, X } from 'lucide-react'
import type { ArtifactPreview, TracePage, TraceStep } from '../../../packages/protocol/index.ts'
import { useClipboardFeedback } from './useClipboardFeedback.ts'
import { TraceOverview, memberLaneIndices, shortSeatLabel, traceBounds } from './TraceOverview.tsx'
import type { TraceOverviewMode } from './TraceOverview.tsx'
import { api } from './api.ts'
import { controls } from './control-api.ts'
import { ArtifactDialog } from './ArtifactsPage.tsx'
import { SaveToEvalDialog } from './SaveToEvalDialog.tsx'
import { errorText, useLoad } from './control-ui.tsx'
import { isImeComposing } from './keyboard.ts'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { RunStatus, RunTime, runDuration, runNote } from './RunStatus.tsx'
import { SelectMenu } from './SelectMenu.tsx'

const sourceLabelKeys: Record<'chat' | 'automation' | 'team', MessageKey> = {
  chat: 'trace.sourceChat',
  automation: 'trace.sourceAutomation',
  team: 'trace.sourceTeam',
}
const stepLabelKeys: Record<TraceStep['kind'], MessageKey> = {
  model: 'trace.laneModel',
  tool: 'trace.laneTool',
  member: 'trace.laneMember',
  handoff: 'trace.laneHandoff',
  guardrail: 'trace.laneGuardrail',
  stage: 'trace.laneStage',
}
const kindLabelKeys: Record<TraceStep['kind'], MessageKey> = {
  model: 'trace.laneModel',
  tool: 'trace.laneTool',
  member: 'trace.laneContext',
  handoff: 'trace.laneContext',
  guardrail: 'trace.laneGuardrail',
  stage: 'trace.laneStage',
}

function stageActionLabelKey(action: NonNullable<TraceStep['stageAction']>): MessageKey {
  return `stage.action.${action}` as MessageKey
}
type StepFilter = 'all' | 'model' | 'tool' | 'guardrail' | 'failed'

function stepLabel(name: string, kind: string) {
  return kind === 'tool' ? name.replace(/^mcp__.+?__(?=.+)/, '') : name
}

function compactText(text: string, limit = 120) {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return undefined
  return clean.length > limit ? clean.slice(0, limit - 1) + '…' : clean
}

function formatCompactTokens(count: number) {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 10_000) return `${(count / 1000).toFixed(0)}k`
  if (count >= 1_000) return `${(count / 1000).toFixed(1)}k`
  return String(count)
}

const toolInputKeys = ['command', 'cmd', 'path', 'file_path', 'filePath', 'pattern', 'query', 'url', 'target', 'expression', 'script', 'name']

function toolPreview(step: TraceStep) {
  if (step.input) {
    try {
      const parsed: unknown = JSON.parse(step.input)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>
        for (const key of toolInputKeys) {
          const val = record[key]
          if (typeof val === 'string' && val.trim()) return compactText(val)
        }
        for (const val of Object.values(record)) {
          if (typeof val === 'string' && val.trim()) return compactText(val)
        }
      }
    } catch { /* Non-JSON input falls through to compact text. */ }
    const fallback = compactText(step.input)
    if (fallback) return fallback
  }
  return step.output ? compactText(step.output) : undefined
}

function modelPreview(step: TraceStep) {
  if (!step.output) return undefined
  const lines = step.output.split('\n')
  const calls: string[] = []
  let idx = 0
  if (lines[0] === 'Tool calls:') {
    idx = 1
    while (idx < lines.length && lines[idx].startsWith('- ')) {
      calls.push(stepLabel(lines[idx].slice(2).trim(), 'tool'))
      idx++
    }
  }
  const rest = compactText(lines.slice(idx).join(' '), 100)
  if (calls.length && rest) return `→ ${calls.join(', ')} · ${rest}`
  if (calls.length) return `→ ${calls.join(', ')}`
  return rest
}

export function isTraceRunActive(page: TracePage | undefined, target?: string): boolean {
  if (!page) return false
  const isRunningStatus = (status: string | undefined) => status === 'starting' || status === 'running'
  const selected = page.selected
  if (selected) {
    if (isRunningStatus(selected.run.status)) return true
    if (selected.members?.some(member => isRunningStatus(member.status))) return true
    if (selected.steps.some(step => isRunningStatus(step.status))) return true
  }
  if ((!target || target === 'latest') && page.runs.some(run => isRunningStatus(run.status))) {
    return true
  }
  return false
}

export function TracePanel({ sessionId, target, choose, onDiagnose }: {
  sessionId: number; target?: string; choose: (id: string) => void; onDiagnose?: (sessionId: number, runId?: string) => void
}) {
  const { t, formatDateTime } = useI18n()
  const [pages, setPages] = useState<string[]>([])
  const [preview, setPreview] = useState<ArtifactPreview>()
  const [artifactError, setArtifactError] = useState('')
  const [savingEval, setSavingEval] = useState(false)
  const [pollMs, setPollMs] = useState(0)
  useEffect(() => { setPages([]) }, [sessionId])
  const before = pages.at(-1)
  const load = useCallback(() => api.trace(sessionId, target, before), [sessionId, target, before])
  const { data, error } = useLoad(load, pollMs, true)
  useEffect(() => {
    setPollMs(isTraceRunActive(data, target) ? 2500 : 0)
  }, [data, target])
  const selected = data?.selected
  const onPage = data?.runs.some(run => run.id === selected?.run.id)
  const { copy: copyRunId, status: runIdCopyStatus } = useClipboardFeedback()

  async function viewArtifact(id: number) {
    setArtifactError('')
    try { setPreview(await controls.artifact(id)) }
    catch (cause) { setArtifactError(errorText(cause)) }
  }

  return <div className="trace-panel" aria-busy={!data && !error}>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p className="control-muted">{t('plugins.loadingTrace')}</p>}
    {data && <>
      <section className="trace-runs" aria-label={t('trace.runs')}>
        <div className="trace-runs-left">
          <div className="trace-run-picker">
            <span>{t('trace.runs')}</span>
            <SelectMenu ariaLabel={t('trace.selectRun')} icon={<History size={15} aria-hidden="true" />}
              value={onPage ? selected?.run.id ?? '' : ''}
              fallbackLabel={selected ? t('trace.selectedFromOtherPage') : t('trace.noRunsOnPage')}
              disabled={!data.runs.length}
              groups={[{ options: data.runs.toReversed().map(run => ({
                value: run.id,
                label: `#${run.number} · ${t(sourceLabelKeys[run.source])} · ${t(`run.status.${run.status}` as MessageKey)} · ${run.startedAt === undefined && run.acceptedAt === undefined
                  ? t('trace.timeUnavailable')
                  : formatDateTime((run.startedAt ?? run.acceptedAt)!, { dateStyle: 'medium', timeStyle: 'short' })}`,
              })) }]}
              onSelect={choose} />
          </div>
          <div className="run-history-footer">
            {before && <button className="btn btn-ghost btn-sm" onClick={() => { setPages(current => current.slice(0, -1)); choose('latest') }}>{t('automations.newerRuns')}</button>}
            {data.next && <button className="btn btn-ghost btn-sm" onClick={() => {
              setPages(current => [...current, data.next!])
              choose('latest')
            }}>{t('automations.olderRuns')}</button>}
          </div>
        </div>
        {selected && <div className="trace-runs-right">
          <a className="btn btn-ghost btn-xs" href={api.traceExportUrl(sessionId, selected.run.id, 'jsonl')}
            download title={t('trace.downloadJsonl')}>
            <Download size={12} aria-hidden="true" /> {t('common.export')}
          </a>
          {onDiagnose && <button type="button" className="btn btn-ghost btn-xs" title={t('trace.diagnoseTitle')}
            onClick={() => onDiagnose(sessionId, selected.run.id)}>
            <Stethoscope size={12} aria-hidden="true" /> {t('trace.diagnoseShort')}
          </button>}
          <button type="button" className="btn btn-ghost btn-xs" title={t('trace.saveToEvalTitle')}
            onClick={() => setSavingEval(true)}>
            <FlaskConical size={12} aria-hidden="true" /> {t('trace.saveToEvalShort')}
          </button>
          <button type="button" className="btn btn-ghost btn-xs trace-run-id-btn" title={t('trace.copyRunId', { id: selected.run.id })}
            onClick={() => void copyRunId(selected.run.id)}>
            <code>{selected.run.id.length > 14 ? selected.run.id.slice(0, 8) : selected.run.id}</code>
            {runIdCopyStatus === 'copied' ? <Check size={12} /> : <Copy size={12} />}
          </button>
        </div>}
      </section>
      {artifactError && <p role="alert">{artifactError}</p>}
      {selected ? <TraceTimeline key={selected.run.id} selected={selected} turn={selected.run.number}
        openArtifact={id => void viewArtifact(id)} />
        : target && <p className="control-muted">{t('trace.runNotFound')}</p>}
    </>}
    {preview && <ArtifactDialog preview={preview} close={() => setPreview(undefined)} />}
    {savingEval && selected && <SaveToEvalDialog sessionId={sessionId} runId={selected.run.id} close={() => setSavingEval(false)} />}
  </div>
}

function TraceTimeline({ selected, turn, openArtifact }: {
  selected: NonNullable<TracePage['selected']>; turn?: number; openArtifact: (id: number) => void
}) {
  const { t, formatNumber } = useI18n()
  const { run, steps, truncated, totalTokens, inputTokens, outputTokens, members } = selected
  const [stepId, setStepId] = useState<string>()
  const [filter, setFilter] = useState<StepFilter>('all')
  const [selectedSeat, setSelectedSeat] = useState<string>()
  const [overviewModeChoice, setOverviewModeChoice] = useState<TraceOverviewMode>()
  const [jumpTarget, setJumpTarget] = useState<{ id: string }>()
  const [drawerTop, setDrawerTop] = useState<number>()
  const detailRef = useRef<HTMLElement>(null)
  const timeline = useRef<HTMLTableElement>(null)
  const hasMultipleSeats = Boolean(members && members.length > 1)
  const overviewMode: TraceOverviewMode = hasMultipleSeats ? (overviewModeChoice ?? 'agents') : 'details'

  function stepPreview(item: TraceStep) {
    if (item.kind === 'tool') return toolPreview(item)
    if (item.kind === 'model') return modelPreview(item)
    if (item.kind === 'stage') {
      const parts = [item.stageAction ? t(stageActionLabelKey(item.stageAction)) : undefined,
        item.stage ? t(`stage.${item.stage}` as MessageKey) : undefined,
        item.output ? compactText(item.output, 100) : undefined].filter(Boolean)
      return parts.length ? parts.join(' · ') : undefined
    }
    if (item.kind === 'guardrail') {
      const parts = [
        item.guardrailAction,
        item.guardrailStage,
        item.output ? compactText(item.output, 96) : undefined,
      ].filter(Boolean)
      return parts.length ? parts.join(' · ') : undefined
    }
    const parts = [
      kindLabelKeys[item.kind] === 'trace.laneContext' ? t(stepLabelKeys[item.kind]) : undefined,
      item.seat,
      item.upstream?.length ? t('trace.fromUpstream', { names: item.upstream.join(', ') }) : undefined,
    ].filter(Boolean)
    return parts.length ? parts.join(' · ') : undefined
  }

  function tokenTitle(item: TraceStep) {
    if (item.totalTokens === undefined) return undefined
    if (item.inputTokens !== undefined || item.outputTokens !== undefined) {
      return t('trace.tokensTotalDetail', {
        total: formatNumber(item.totalTokens),
        in: formatNumber(item.inputTokens ?? 0),
        out: formatNumber(item.outputTokens ?? 0),
      })
    }
    return t('chat.tokensUsage', { total: formatNumber(item.totalTokens) })
  }

  useEffect(() => {
    const table = timeline.current
    const viewport = table?.parentElement
    if (!jumpTarget || !table || !viewport) return
    const row = Array.from(table.rows).find(item => item.dataset.stepId === jumpTarget.id)
    if (!row) return
    const bounds = viewport.getBoundingClientRect()
    const top = bounds.top + viewport.clientTop + (table.tHead?.offsetHeight ?? 0)
    const bottom = bounds.top + viewport.clientTop + viewport.clientHeight
    const target = row.getBoundingClientRect()
    if (target.top < top) viewport.scrollTop += target.top - top
    else if (target.bottom > bottom) viewport.scrollTop += target.bottom - bottom
  }, [jumpTarget])

  useEffect(() => {
    if (!stepId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (isImeComposing(event)) return
      if (event.key === 'Escape') setStepId(undefined)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [stepId])

  useLayoutEffect(() => {
    if (!stepId) return
    const syncTop = () => {
      const host = detailRef.current?.closest('.trace-host')
      if (host) setDrawerTop(Math.ceil(host.getBoundingClientRect().top))
    }
    syncTop()
    window.addEventListener('resize', syncTop)
    return () => window.removeEventListener('resize', syncTop)
  }, [stepId])

  function jump(id: string) {
    setFilter('all')
    const targetStep = steps.find(item => item.id === id)
    if (selectedSeat && targetStep?.seat !== selectedSeat) setSelectedSeat(undefined)
    setStepId(id)
    setJumpTarget({ id })
  }

  function toggleSeat(seat: string) {
    setSelectedSeat(current => current === seat ? undefined : seat)
  }

  const indexedSteps = steps.map((item, index) => ({ item, number: index + 1 }))
  const modelCount = steps.filter(item => item.kind === 'model').length
  const toolCount = steps.filter(item => item.kind === 'tool').length
  const guardrailCount = steps.filter(item => item.kind === 'guardrail').length
  const failedSteps = indexedSteps.filter(({ item }) => item.status === 'failed')

  const visibleSteps = indexedSteps.filter(({ item }) => {
    if (selectedSeat && item.seat !== selectedSeat) return false
    if (filter === 'model') return item.kind === 'model'
    if (filter === 'tool') return item.kind === 'tool'
    if (filter === 'guardrail') return item.kind === 'guardrail'
    if (filter === 'failed') return item.status === 'failed'
    return true
  })

  const selectedIndex = visibleSteps.findIndex(({ item }) => item.id === stepId)
  const activeEntry = indexedSteps.find(({ item }) => item.id === stepId)
  const step = activeEntry?.item

  const duration = runDuration(run.startedAt, run.endedAt)
  const note = run.reason === 'turn-limit' ? undefined : runNote(run)
  const sourceLabel = t(sourceLabelKeys[run.source])
  const inputSummary = run.inputs ? t('trace.sharedInputs', { count: run.inputs }) : t('trace.sourceInput', { source: sourceLabel })
  const memberLanes = members?.length ? memberLaneIndices(members, steps) : undefined
  const { start, span } = traceBounds(selected)
  const percent = (ms: number) => span ? Math.min(100, Math.max(0, 100 * ms / span)) : 0

  return <section ref={detailRef} className="trace-detail" aria-label={t('trace.runDetailsAria')}>
    <div className="trace-summary-card">
      <header className="trace-heading">
        <div className="trace-heading-meta">
          <h2>{t('trace.runHeading', { source: sourceLabel })}</h2>
          <RunStatus outcome={run} />
          {failedSteps.length > 0 && <button type="button" className="trace-error-jump"
            onClick={() => jump(failedSteps[0].item.id)}>
            <AlertCircle size={13} />
            <span>{t('trace.failedCount', { count: failedSteps.length })}</span>
          </button>}
        </div>
        <div className="trace-metrics" role="group" aria-label={t('trace.timelineSummaryAria')}>
          <div className="trace-stat">
            <span className="trace-stat-value">{formatNumber(steps.length)}</span>
            <span className="trace-stat-label">
              {t('trace.stepsLabel')}{modelCount || toolCount ? ` · ${modelCount}M / ${toolCount}T` : ''}
            </span>
          </div>
          <div className="trace-stat">
            <span className="trace-stat-value">{duration ?? '—'}</span>
            <span className="trace-stat-label">{t('trace.durationLabel')}</span>
          </div>
          <div className="trace-stat" title={inputTokens !== undefined || outputTokens !== undefined
            ? t('chat.tokensDetail', { input: formatNumber(inputTokens ?? 0), output: formatNumber(outputTokens ?? 0) }) : undefined}>
            <span className="trace-stat-value">{totalTokens === undefined ? '—' : formatNumber(totalTokens)}</span>
            <span className="trace-stat-label">
              {inputTokens !== undefined && outputTokens !== undefined
                ? `${t('trace.tokensLabel')} · ${t('trace.tokensInOut', { in: formatCompactTokens(inputTokens), out: formatCompactTokens(outputTokens) })}`
                : t('trace.tokensLabel')}
            </span>
          </div>
        </div>
      </header>
      {note && <p className="control-muted trace-note">{note}</p>}
      {members?.length ? <div className="trace-members-bar" role="group" aria-label={t('trace.membersAria')}>
        <span className="trace-stage-usage-label">{t('trace.membersLabel')}</span>
        <button type="button" className="trace-member-chip" data-active={!selectedSeat}
          aria-pressed={!selectedSeat} onClick={() => setSelectedSeat(undefined)}>
          <span>{t('trace.membersAll', { count: members.length })}</span>
        </button>
        {members.map(member => {
          const active = selectedSeat === member.seat
          const dur = runDuration(0, member.durationMs)
          const lane = memberLanes?.get(member.seat) ?? 0
          return <button key={member.seat} type="button" className="trace-member-chip"
            data-active={active} data-status={member.status} data-kind={member.kind} data-lane={lane}
            aria-pressed={active}
            title={member.truncated ? t('trace.memberTruncatedHint', { seat: member.seat }) : member.seat}
            onClick={() => toggleSeat(member.seat)}>
            <span className="trace-member-dot" data-status={member.status} aria-hidden="true" />
            <span className="trace-member-name">{shortSeatLabel(member.seat)}</span>
            {member.external && <span className="trace-ext-badge">{t('externalAgents.cliBadge')}</span>}
            <span className="trace-member-meta">
              {member.steps}
              {member.totalTokens !== undefined ? ` · ${formatCompactTokens(member.totalTokens)}` : ''}
              {dur ? ` · ${dur}` : ''}
              {member.failedSteps > 0 ? ` · ${member.failedSteps}!` : ''}
            </span>
          </button>
        })}
      </div> : null}
      {selected.stageUsage?.length ? <div className="trace-stage-usage" role="group" aria-label={t('trace.stageUsage')}>
        <span className="trace-stage-usage-label">{t('trace.stageUsage')}</span>
        {selected.stageUsage.map(item => <span key={item.stage} className="trace-stage-chip" data-stage={item.stage}>
          {t('trace.stageUsageItem', {
            stage: t(`stage.${item.stage}` as MessageKey),
            model: item.model ?? '—',
            tokens: item.totalTokens === undefined ? '—' : formatCompactTokens(item.totalTokens),
          })}
        </span>)}
      </div> : null}
      <TraceOverview
        selected={selected}
        active={stepId}
        jump={jump}
        mode={overviewMode}
        onModeChange={setOverviewModeChoice}
        selectedSeat={selectedSeat}
        onSelectSeat={toggleSeat}
      />
    </div>

    <div className="trace-table-bar">
      <h3 className="trace-timeline-heading">{t('trace.timelineHeading')}</h3>
      <div className="trace-filter-group" role="group" aria-label={t('trace.stepFilterAria')}>
        {([
          ['all', t('trace.filterAll', { count: steps.length })],
          ['model', t('trace.filterModel', { count: modelCount })],
          ['tool', t('trace.filterTool', { count: toolCount })],
          ...(guardrailCount > 0 ? [['guardrail', t('trace.filterGuardrails', { count: guardrailCount })] as const] : []),
          ...(failedSteps.length > 0 ? [['failed', t('trace.filterFailed', { count: failedSteps.length })] as const] : []),
        ] as const).map(([key, label]) => (
          <button key={key} type="button" className="trace-filter-btn"
            data-active={filter === key} data-danger={key === 'failed'}
            aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {label}
          </button>
        ))}
      </div>
    </div>

    <div className="trace-inspector" data-selected={Boolean(step)}>
      <div className="trace-table-scroll" role="region" aria-label={t('trace.scrollTimelineAria')} tabIndex={0}>
        <table ref={timeline} className="table table-sm trace-table" aria-label={t('trace.timelineHeading')}>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">{t('trace.colKind')}</th>
              <th scope="col">{t('trace.colSummary')}</th>
              <th scope="col" className="trace-col-num">{t('trace.tokens')}</th>
              <th scope="col" className="trace-col-timing">{t('trace.colTiming')}</th>
              <th scope="col">{t('common.status')}</th>
              <th scope="col" className="trace-col-num">{t('trace.duration')}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="trace-turn" data-step-id="input" data-selected={stepId === 'input'}>
              <th scope="rowgroup" colSpan={3}>
                <span className="trace-turn-dot" aria-hidden="true" />
                {turn === undefined ? t('trace.turn') : t('trace.turnNumber', { number: turn })}
                <span className="control-muted"> · {inputSummary}</span>
              </th>
              <td className="trace-col-num trace-muted-num">
                {totalTokens === undefined ? '—' : formatNumber(totalTokens)}
              </td>
              <td className="trace-col-timing">
                {span > 0 && <div className="trace-mini-track" aria-hidden="true">
                  <span className="trace-mini-bar" data-kind="turn" style={{ left: '0%', width: '100%' }} />
                </div>}
              </td>
              <td><RunStatus outcome={run} /></td>
              <td className="trace-col-num">{duration ?? '—'}</td>
            </tr>
            {visibleSteps.map(({ item, number }) => {
              const preview = stepPreview(item)
              const hasTiming = start !== undefined && span > 0 && item.at !== undefined
              const isSlow = span > 0 && item.durationMs !== undefined && item.durationMs / span >= 0.25
              return <tr key={item.id} className="trace-step" data-kind={item.kind} data-status={item.status}
                data-step-id={item.id} data-selected={item.id === stepId}
                data-nested={item.kind === 'tool' && /-nested-\d+$/.test(item.id)}
                onClick={() => setStepId(current => current === item.id ? undefined : item.id)}>
                <td className="trace-col-index">{number}</td>
                <td>
                  <span className="trace-kind-cell" data-kind={item.kind}>
                    <span className="trace-kind-dot" aria-hidden="true" />
                    {t(kindLabelKeys[item.kind])}
                  </span>
                </td>
                <th scope="row" className="trace-summary-cell">
                  <div className="trace-summary-line">
                    <button className="btn btn-ghost trace-step-trigger" type="button" aria-pressed={item.id === stepId}
                      title={item.name}
                      onClick={event => {
                        event.stopPropagation()
                        setStepId(current => current === item.id ? undefined : item.id)
                      }}>
                      <span>{item.kind === 'stage' && item.stageAction ? t(stageActionLabelKey(item.stageAction)) : stepLabel(item.name, item.kind)}</span>
                    </button>
                    {hasMultipleSeats && item.seat && item.kind !== 'member' && (
                      <span className="trace-seat-badge" title={item.seat}>{shortSeatLabel(item.seat)}</span>
                    )}
                    {preview && <span className="trace-step-preview" data-mono={item.kind === 'tool'} title={preview}>
                      {preview}
                    </span>}
                  </div>
                </th>
                <td className="trace-col-num trace-muted-num" title={tokenTitle(item)}>
                  {item.totalTokens === undefined ? '—' : formatNumber(item.totalTokens)}
                </td>
                <td className="trace-col-timing">
                  {hasTiming && <div className="trace-mini-track" aria-hidden="true">
                    <span className="trace-mini-bar" data-kind={item.kind} data-status={item.status}
                      style={{
                        left: percent(item.at! - start!) + '%',
                        width: item.durationMs ? Math.max(percent(item.durationMs), 1.5) + '%' : '2px',
                      }} />
                  </div>}
                </td>
                <td><RunStatus outcome={item} /></td>
                <td className="trace-col-num" data-slow={isSlow}>
                  {runDuration(0, item.durationMs) ?? '—'}
                </td>
              </tr>
            })}
            {!visibleSteps.length && <tr><td colSpan={7} className="control-muted">
              {steps.length ? t('trace.noMatchingSteps') : t('trace.noRecordedSteps')}
            </td></tr>}
          </tbody>
        </table>
      </div>

      {step && <aside className="trace-step-detail" style={drawerTop === undefined ? undefined : { top: drawerTop }} aria-label={t('trace.stepDetailsAria')}>
        <header className="trace-drawer-header">
          <div className="trace-drawer-title">
            <div className="trace-drawer-kicker">
              <span className="trace-kind-dot" data-kind={step.kind} aria-hidden="true" />
              <span>{t('trace.stepKicker', { number: activeEntry.number, kind: t(stepLabelKeys[step.kind]) })}</span>
              <RunStatus outcome={step} />
            </div>
            <h4>{step.kind === 'stage' && step.stageAction ? t(stageActionLabelKey(step.stageAction)) : step.name}</h4>
          </div>
          <div className="trace-drawer-actions">
            <button type="button" className="btn btn-ghost btn-xs btn-square" aria-label={t('trace.previousStep')}
              disabled={selectedIndex <= 0}
              onClick={() => selectedIndex > 0 && jump(visibleSteps[selectedIndex - 1].item.id)}>
              <ChevronUp size={15} />
            </button>
            <button type="button" className="btn btn-ghost btn-xs btn-square" aria-label={t('trace.nextStep')}
              disabled={selectedIndex < 0 || selectedIndex >= visibleSteps.length - 1}
              onClick={() => selectedIndex >= 0 && selectedIndex < visibleSteps.length - 1 && jump(visibleSteps[selectedIndex + 1].item.id)}>
              <ChevronDown size={15} />
            </button>
            <button type="button" className="btn btn-ghost btn-xs btn-square" aria-label={t('trace.closeStepDetails')}
              onClick={() => setStepId(undefined)}>
              <X size={15} />
            </button>
          </div>
        </header>

        <div className="trace-drawer-body">
          <dl className="trace-drawer-metrics">
            <div><dt>{t('trace.duration')}</dt><dd>{runDuration(0, step.durationMs) ?? t('common.unavailable')}</dd></div>
            <div><dt>{t('automations.started')}</dt><dd><RunTime at={step.at} /></dd></div>
            {step.totalTokens !== undefined && <div>
              <dt>{t('trace.tokens')}</dt>
              <dd>
                {formatNumber(step.totalTokens)}
                {(step.inputTokens !== undefined || step.outputTokens !== undefined) && <span className="control-muted">
                  {' '}({t('trace.tokensInOut', { in: formatCompactTokens(step.inputTokens ?? 0), out: formatCompactTokens(step.outputTokens ?? 0) })})
                </span>}
              </dd>
            </div>}
            {step.provider && <div><dt>{t('chat.provider')}</dt><dd className="trace-mono-value">{step.provider}</dd></div>}
            {step.seat && <div><dt>{t('trace.seat')}</dt><dd>{step.seat}</dd></div>}
            {step.attempt && <div><dt>{t('trace.attempt')}</dt><dd>{step.attempt}</dd></div>}
          </dl>

          {step.params !== undefined && <StepPayload key={step.id + '-params'} label={t('chat.parameters')} text={step.params} />}
          {step.input !== undefined && <StepPayload key={step.id + '-input'} label={t('chat.filesInput')} text={step.input} />}
          {step.output !== undefined && <StepPayload key={step.id + '-output'} label={t('chat.output')} text={step.output} />}
          {Boolean(step.upstream?.length) && <p className="control-muted">{t('trace.fromUpstream', { names: step.upstream?.join(', ') ?? '' })}</p>}
          {step.artifactId !== undefined && <button type="button" className="btn btn-ghost btn-sm trace-artifact-btn"
            onClick={() => openArtifact(step.artifactId!)}>
            <FileText size={14} /> {t('trace.viewArtifact')}<span className="sr-only"> {t('trace.forStepSr', { name: step.name })}</span>
          </button>}
        </div>
      </aside>}
    </div>
    {truncated && <p className="control-muted">{t('trace.truncatedNotice')}</p>}
  </section>
}

function StepPayload({ label, text, defaultOpen = true }: { label: string; text: string; defaultOpen?: boolean }) {
  const { locale, t } = useI18n()
  const { copy, status } = useClipboardFeedback()
  const ariaLabel = t('trace.copyPayloadAria', { label: locale === 'en' ? label.toLowerCase() : label })
  return <details className="trace-payload" open={defaultOpen}>
    <summary>
      <span className="trace-payload-label">{label}</span>
      <span className="trace-payload-meta">
        {status === 'copied' && <span role="status" className="trace-copy-status">{t('common.copied')}</span>}
        {status === 'failed' && <span role="alert" className="trace-copy-status">{t('common.failed')}</span>}
        <button type="button" className="btn btn-ghost btn-xs" aria-label={ariaLabel}
          onClick={event => { event.preventDefault(); event.stopPropagation(); void copy(text) }}>
          {status === 'copied' ? <Check size={12} /> : <Copy size={12} />} {t('common.copy')}
        </button>
      </span>
    </summary>
    <pre aria-label={label} tabIndex={0}>{text}</pre>
  </details>
}
