import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertCircle, Check, ChevronDown, ChevronUp, Copy, Download, FileText, FlaskConical, X } from 'lucide-react'
import type { ArtifactPreview, TracePage, TraceStep } from '../../../packages/protocol/index.ts'
import { useClipboardFeedback } from './useClipboardFeedback.ts'
import { TraceOverview, traceBounds } from './TraceOverview.tsx'
import { api } from './api.ts'
import { controls } from './control-api.ts'
import { ArtifactDialog } from './ArtifactsPage.tsx'
import { SaveToEvalDialog } from './SaveToEvalDialog.tsx'
import { errorText, useLoad } from './control-ui.tsx'
import { RunStatus, RunTime, runDuration, runNote } from './RunStatus.tsx'

const sourceLabels = { chat: 'Chat', automation: 'Automation', team: 'Team' }
const stepLabels = { model: 'Model', tool: 'Tool', member: 'Member', handoff: 'Handoff', guardrail: 'Guardrail' }
const kinds = { model: 'Model', tool: 'Tool', member: 'Context', handoff: 'Context', guardrail: 'Guardrail' }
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

function stepPreview(step: TraceStep) {
  if (step.kind === 'tool') return toolPreview(step)
  if (step.kind === 'model') return modelPreview(step)
  if (step.kind === 'guardrail') {
    const parts = [
      step.guardrailAction,
      step.guardrailStage,
      step.output ? compactText(step.output, 96) : undefined,
    ].filter(Boolean)
    return parts.length ? parts.join(' · ') : undefined
  }
  const parts = [
    kinds[step.kind] === 'Context' ? stepLabels[step.kind] : undefined,
    step.seat,
    step.upstream?.length ? `from ${step.upstream.join(', ')}` : undefined,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : undefined
}

function tokenTitle(step: TraceStep) {
  if (step.totalTokens === undefined) return undefined
  if (step.inputTokens !== undefined || step.outputTokens !== undefined) {
    return `${step.totalTokens.toLocaleString()} total (${(step.inputTokens ?? 0).toLocaleString()} in · ${(step.outputTokens ?? 0).toLocaleString()} out)`
  }
  return `${step.totalTokens.toLocaleString()} tokens`
}

export function TracePanel({ sessionId, target, choose }: {
  sessionId: number; target?: string; choose: (id: string) => void
}) {
  const [pages, setPages] = useState<string[]>([])
  const [preview, setPreview] = useState<ArtifactPreview>()
  const [artifactError, setArtifactError] = useState('')
  const [savingEval, setSavingEval] = useState(false)
  const before = pages.at(-1)
  const load = useCallback(() => api.trace(sessionId, target, before), [sessionId, target, before])
  const { data, error } = useLoad(load, 2500, true)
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
    {!data && !error && <p className="control-muted">Loading trace…</p>}
    {data && <>
      <section className="trace-runs" aria-label="Runs">
        <div className="trace-runs-left">
          <label className="trace-run-picker">Runs
            <select className="select select-sm" aria-label="Select run" value={onPage ? selected?.run.id : ''}
              onChange={event => choose(event.target.value)} disabled={!data.runs.length}>
              {!onPage && <option value="">{selected ? 'Selected run from another page' : 'No runs on this page'}</option>}
              {data.runs.toReversed().map(run => <option value={run.id} key={run.id}>
                #{run.number} · {sourceLabels[run.source]} · {run.status} · {run.startedAt === undefined && run.acceptedAt === undefined
                  ? 'Time unavailable' : new Date((run.startedAt ?? run.acceptedAt)!).toLocaleString()}
              </option>)}
            </select>
          </label>
          <div className="run-history-footer">
            {before && <button className="btn btn-ghost btn-sm" onClick={() => { setPages(current => current.slice(0, -1)); choose('latest') }}>Newer runs</button>}
            {data.next && <button className="btn btn-ghost btn-sm" onClick={() => {
              setPages(current => [...current, data.next!])
              choose('latest')
            }}>Older runs</button>}
          </div>
        </div>
        {selected && <div className="trace-runs-right">
          {selected.run.reconstructed && <span className="trace-subtle-tag">Reconstructed</span>}
          <a className="btn btn-ghost btn-xs" href={api.traceExportUrl(sessionId, selected.run.id, 'jsonl')}
            download title="Download redacted trace (JSONL)">
            <Download size={12} aria-hidden="true" /> Export
          </a>
          <button type="button" className="btn btn-ghost btn-xs" title="Save run to eval dataset"
            onClick={() => setSavingEval(true)}>
            <FlaskConical size={12} aria-hidden="true" /> Save to eval
          </button>
          <button type="button" className="btn btn-ghost btn-xs trace-run-id-btn" title={`Copy run ID: ${selected.run.id}`}
            onClick={() => void copyRunId(selected.run.id)}>
            <code>{selected.run.id.length > 14 ? selected.run.id.slice(0, 8) : selected.run.id}</code>
            {runIdCopyStatus === 'copied' ? <Check size={12} /> : <Copy size={12} />}
          </button>
        </div>}
      </section>
      {artifactError && <p role="alert">{artifactError}</p>}
      {selected ? <TraceTimeline key={selected.run.id} selected={selected} turn={selected.run.number}
        openArtifact={id => void viewArtifact(id)} />
        : target && <p className="control-muted">This run could not be found in the current chat.</p>}
    </>}
    {preview && <ArtifactDialog preview={preview} close={() => setPreview(undefined)} />}
    {savingEval && selected && <SaveToEvalDialog sessionId={sessionId} runId={selected.run.id} close={() => setSavingEval(false)} />}
  </div>
}

function TraceTimeline({ selected, turn, openArtifact }: {
  selected: NonNullable<TracePage['selected']>; turn?: number; openArtifact: (id: number) => void
}) {
  const { run, steps, truncated, totalTokens, inputTokens, outputTokens } = selected
  const [stepId, setStepId] = useState<string>()
  const [filter, setFilter] = useState<StepFilter>('all')
  const [jumpTarget, setJumpTarget] = useState<{ id: string }>()
  const [drawerTop, setDrawerTop] = useState<number>()
  const detailRef = useRef<HTMLElement>(null)
  const timeline = useRef<HTMLTableElement>(null)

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
    setStepId(id)
    setJumpTarget({ id })
  }

  const indexedSteps = steps.map((item, index) => ({ item, number: index + 1 }))
  const modelCount = steps.filter(item => item.kind === 'model').length
  const toolCount = steps.filter(item => item.kind === 'tool').length
  const guardrailCount = steps.filter(item => item.kind === 'guardrail').length
  const failedSteps = indexedSteps.filter(({ item }) => item.status === 'failed')

  const visibleSteps = indexedSteps.filter(({ item }) => {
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
  const inputSummary = run.inputs ? `${run.inputs} shared inputs` : `${sourceLabels[run.source]} input`
  const { start, span } = traceBounds(selected)
  const percent = (ms: number) => span ? Math.min(100, Math.max(0, 100 * ms / span)) : 0

  return <section ref={detailRef} className="trace-detail" aria-label="Run details">
    <div className="trace-summary-card">
      <header className="trace-heading">
        <div className="trace-heading-meta">
          <h2>{sourceLabels[run.source]} run</h2>
          <RunStatus outcome={run} />
          {failedSteps.length > 0 && <button type="button" className="trace-error-jump"
            onClick={() => jump(failedSteps[0].item.id)}>
            <AlertCircle size={13} />
            <span>{failedSteps.length} failed</span>
          </button>}
        </div>
        <div className="trace-metrics" role="group" aria-label="Timeline summary">
          <div className="trace-stat">
            <span className="trace-stat-value">{steps.length}</span>
            <span className="trace-stat-label">
              steps{modelCount || toolCount ? ` · ${modelCount}M / ${toolCount}T` : ''}
            </span>
          </div>
          <div className="trace-stat">
            <span className="trace-stat-value">{duration ?? '—'}</span>
            <span className="trace-stat-label">duration</span>
          </div>
          <div className="trace-stat" title={inputTokens !== undefined || outputTokens !== undefined
            ? `Input: ${(inputTokens ?? 0).toLocaleString()} · Output: ${(outputTokens ?? 0).toLocaleString()}` : undefined}>
            <span className="trace-stat-value">{totalTokens === undefined ? '—' : totalTokens.toLocaleString()}</span>
            <span className="trace-stat-label">
              {inputTokens !== undefined && outputTokens !== undefined
                ? `tokens · ${formatCompactTokens(inputTokens)} in / ${formatCompactTokens(outputTokens)} out`
                : 'tokens'}
            </span>
          </div>
        </div>
      </header>
      {note && <p className="control-muted trace-note">{note}</p>}
      <TraceOverview selected={selected} active={stepId} jump={jump} />
    </div>

    <div className="trace-table-bar">
      <h3 className="trace-timeline-heading">Timeline</h3>
      <div className="trace-filter-group" role="group" aria-label="Step filter">
        {([
          ['all', `All (${steps.length})`],
          ['model', `Model (${modelCount})`],
          ['tool', `Tool (${toolCount})`],
          ...(guardrailCount > 0 ? [['guardrail', `Guardrails (${guardrailCount})`] as const] : []),
          ...(failedSteps.length > 0 ? [['failed', `Failed (${failedSteps.length})`] as const] : []),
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
      <div className="trace-table-scroll" role="region" aria-label="Scroll timeline" tabIndex={0}>
        <table ref={timeline} className="table table-sm trace-table" aria-label="Timeline">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Kind</th>
              <th scope="col">Summary</th>
              <th scope="col" className="trace-col-num">Tokens</th>
              <th scope="col" className="trace-col-timing">Timing</th>
              <th scope="col">Status</th>
              <th scope="col" className="trace-col-num">Duration</th>
            </tr>
          </thead>
          <tbody>
            <tr className="trace-turn" data-step-id="input" data-selected={stepId === 'input'}>
              <th scope="rowgroup" colSpan={3}>
                <span className="trace-turn-dot" aria-hidden="true" />
                {turn === undefined ? 'Turn' : `Turn ${turn}`}
                <span className="control-muted"> · {inputSummary}</span>
              </th>
              <td className="trace-col-num trace-muted-num">
                {totalTokens === undefined ? '—' : totalTokens.toLocaleString()}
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
                    {kinds[item.kind]}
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
                      <span>{stepLabel(item.name, item.kind)}</span>
                    </button>
                    {preview && <span className="trace-step-preview" data-mono={item.kind === 'tool'} title={preview}>
                      {preview}
                    </span>}
                  </div>
                </th>
                <td className="trace-col-num trace-muted-num" title={tokenTitle(item)}>
                  {item.totalTokens === undefined ? '—' : item.totalTokens.toLocaleString()}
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
              {steps.length ? 'No steps match the current filter.' : 'No recorded steps yet.'}
            </td></tr>}
          </tbody>
        </table>
      </div>

      {step && <aside className="trace-step-detail" style={drawerTop === undefined ? undefined : { top: drawerTop }} aria-label="Step details">
        <header className="trace-drawer-header">
          <div className="trace-drawer-title">
            <div className="trace-drawer-kicker">
              <span className="trace-kind-dot" data-kind={step.kind} aria-hidden="true" />
              <span>Step #{activeEntry.number} · {stepLabels[step.kind]}</span>
              <RunStatus outcome={step} />
            </div>
            <h4>{step.name}</h4>
          </div>
          <div className="trace-drawer-actions">
            <button type="button" className="btn btn-ghost btn-xs btn-square" aria-label="Previous step"
              disabled={selectedIndex <= 0}
              onClick={() => selectedIndex > 0 && jump(visibleSteps[selectedIndex - 1].item.id)}>
              <ChevronUp size={15} />
            </button>
            <button type="button" className="btn btn-ghost btn-xs btn-square" aria-label="Next step"
              disabled={selectedIndex < 0 || selectedIndex >= visibleSteps.length - 1}
              onClick={() => selectedIndex >= 0 && selectedIndex < visibleSteps.length - 1 && jump(visibleSteps[selectedIndex + 1].item.id)}>
              <ChevronDown size={15} />
            </button>
            <button type="button" className="btn btn-ghost btn-xs btn-square" aria-label="Close step details"
              onClick={() => setStepId(undefined)}>
              <X size={15} />
            </button>
          </div>
        </header>

        <div className="trace-drawer-body">
          <dl className="trace-drawer-metrics">
            <div><dt>Duration</dt><dd>{runDuration(0, step.durationMs) ?? 'Unavailable'}</dd></div>
            <div><dt>Started</dt><dd><RunTime at={step.at} /></dd></div>
            {step.totalTokens !== undefined && <div>
              <dt>Tokens</dt>
              <dd>
                {step.totalTokens.toLocaleString()}
                {(step.inputTokens !== undefined || step.outputTokens !== undefined) && <span className="control-muted">
                  {' '}({formatCompactTokens(step.inputTokens ?? 0)} in / {formatCompactTokens(step.outputTokens ?? 0)} out)
                </span>}
              </dd>
            </div>}
            {step.provider && <div><dt>Provider</dt><dd className="trace-mono-value">{step.provider}</dd></div>}
            {step.seat && <div><dt>Seat</dt><dd>{step.seat}</dd></div>}
            {step.attempt && <div><dt>Attempt</dt><dd>{step.attempt}</dd></div>}
          </dl>

          {step.params !== undefined && <StepPayload key={step.id + '-params'} label="Parameters" text={step.params} />}
          {step.input !== undefined && <StepPayload key={step.id + '-input'} label="Input" text={step.input} />}
          {step.output !== undefined && <StepPayload key={step.id + '-output'} label="Output" text={step.output} />}
          {Boolean(step.upstream?.length) && <p className="control-muted">From {step.upstream?.join(', ')}</p>}
          {step.artifactId !== undefined && <button type="button" className="btn btn-ghost btn-sm trace-artifact-btn"
            onClick={() => openArtifact(step.artifactId!)}>
            <FileText size={14} /> View artifact<span className="sr-only"> for {step.name}</span>
          </button>}
        </div>
      </aside>}
    </div>
    {truncated && <p className="control-muted">Showing the first recorded steps from this run.</p>}
  </section>
}

function StepPayload({ label, text, defaultOpen = true }: { label: string; text: string; defaultOpen?: boolean }) {
  const { copy, status } = useClipboardFeedback()
  return <details className="trace-payload" open={defaultOpen}>
    <summary>
      <span className="trace-payload-label">{label}</span>
      <span className="trace-payload-meta">
        {status === 'copied' && <span role="status" className="trace-copy-status">Copied</span>}
        {status === 'failed' && <span role="alert" className="trace-copy-status">Failed</span>}
        <button type="button" className="btn btn-ghost btn-xs" aria-label={'Copy ' + label.toLowerCase()}
          onClick={event => { event.preventDefault(); event.stopPropagation(); void copy(text) }}>
          {status === 'copied' ? <Check size={12} /> : <Copy size={12} />} Copy
        </button>
      </span>
    </summary>
    <pre aria-label={label} tabIndex={0}>{text}</pre>
  </details>
}
