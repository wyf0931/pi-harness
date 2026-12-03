import { useCallback, useEffect, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import type { ArtifactPreview, TracePage } from '../../../packages/protocol/index.ts'
import { useClipboardFeedback } from './useClipboardFeedback.ts'
import { TraceOverview } from './TraceOverview.tsx'
import { api } from './api.ts'
import { controls } from './control-api.ts'
import { ArtifactDialog } from './ArtifactsPage.tsx'
import { errorText, useLoad } from './control-ui.tsx'
import { RunStatus, RunTime, runDuration, runNote } from './RunStatus.tsx'

const sourceLabels = { chat: 'Chat', automation: 'Automation', team: 'Team' }
const stepLabels = { model: 'Model', tool: 'Tool', member: 'Member', handoff: 'Handoff' }
const kinds = { model: 'Model', tool: 'Tool', member: 'Context', handoff: 'Context' }
function stepLabel(name: string, kind: string) {
  return kind === 'tool' ? name.replace(/^mcp__.+?__(?=.+)/, '') : name
}

export function TracePanel({ sessionId, target, choose }: {
  sessionId: number; target?: string; choose: (id: string) => void
}) {
  const [pages, setPages] = useState<{ cursor: string; offset: number }[]>([])
  const [preview, setPreview] = useState<ArtifactPreview>()
  const [artifactError, setArtifactError] = useState('')
  const before = pages.at(-1)?.cursor
  const offset = pages.at(-1)?.offset ?? 0
  const load = useCallback(() => api.trace(sessionId, target, before), [sessionId, target, before])
  const { data, error } = useLoad(load, 2500, true)
  const selected = data?.selected
  const turn = data?.runs.findIndex(run => run.id === selected?.run.id) ?? -1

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
        <label className="trace-run-picker">Runs
          <select className="select select-sm" aria-label="Select run" value={turn >= 0 ? selected?.run.id : ''}
            onChange={event => choose(event.target.value)} disabled={!data.runs.length}>
            {turn < 0 && <option value="">{selected ? 'Selected run from another page' : 'No runs on this page'}</option>}
            {data.runs.map((run, index) => <option value={run.id} key={run.id}>
              {offset + index + 1} · {sourceLabels[run.source]} · {run.status} · {run.startedAt === undefined && run.acceptedAt === undefined
                ? 'Time unavailable' : new Date((run.startedAt ?? run.acceptedAt)!).toLocaleString()}
            </option>)}
          </select>
        </label>
        <div className="run-history-footer">
          {before && <button className="btn btn-ghost btn-sm" onClick={() => { setPages(current => current.slice(0, -1)); choose('latest') }}>Newer runs</button>}
          {data.next && <button className="btn btn-ghost btn-sm" onClick={() => {
            setPages(current => [...current, { cursor: data.next!, offset: offset + data.runs.length }])
            choose('latest')
          }}>Older runs</button>}
        </div>
      </section>
      {artifactError && <p role="alert">{artifactError}</p>}
      {selected ? <TraceTimeline key={selected.run.id} selected={selected} turn={turn < 0 ? undefined : offset + turn + 1}
        openArtifact={id => void viewArtifact(id)} />
        : target && <p className="control-muted">This run could not be found in the current chat.</p>}
    </>}
    {preview && <ArtifactDialog preview={preview} close={() => setPreview(undefined)} />}
  </div>
}

function TraceTimeline({ selected, turn, openArtifact }: {
  selected: NonNullable<TracePage['selected']>; turn?: number; openArtifact: (id: number) => void
}) {
  const { run, steps, truncated, totalTokens } = selected
  const [stepId, setStepId] = useState<string>()
  const [jumpTarget, setJumpTarget] = useState<{ id: string }>()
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

  function jump(id: string) {
    setStepId(id)
    setJumpTarget({ id })
  }
  const step = steps.find(item => item.id === stepId)
  const duration = runDuration(run.startedAt, run.endedAt)
  const note = run.reason === 'turn-limit' ? undefined : runNote(run)
  const inputSummary = run.inputs ? `${run.inputs} shared inputs` : `${sourceLabels[run.source]} input`

  return <section className="trace-detail" aria-label="Run details">
    <header className="trace-heading">
      <div className="trace-heading-meta">
        <h2>{sourceLabels[run.source]} run</h2><RunStatus outcome={run} />
        <code className="control-muted trace-run-id" title={run.id}>{run.id}</code>
        {run.reconstructed && <span className="control-muted">Reconstructed</span>}
      </div>
      <div className="trace-metrics" role="group" aria-label="Timeline summary">
        <span>1 turn</span><span>{steps.length} steps</span><span>Duration {duration ?? '—'}</span>
        <span>{totalTokens === undefined ? 'Tokens —' : `${totalTokens.toLocaleString()} tokens`}</span>
      </div>
    </header>
    {note && <p className="control-muted">{note}</p>}
    <TraceOverview selected={selected} active={stepId} jump={jump} />
    <h3 className="trace-timeline-heading">Timeline</h3>
    <div className="trace-inspector" data-selected={Boolean(step)}>
      <div className="trace-table-scroll" role="region" aria-label="Scroll timeline" tabIndex={0}>
        <table ref={timeline} className="table table-sm trace-table" aria-label="Timeline">
          <thead><tr><th scope="col">#</th><th scope="col">Kind</th><th scope="col">Summary</th>
            <th scope="col">Status</th><th scope="col">Duration</th></tr></thead>
          <tbody>
            <tr className="trace-turn" data-step-id="input" data-selected={stepId === 'input'}><th scope="rowgroup" colSpan={3}>
              <span className="trace-turn-dot" aria-hidden="true" />{turn === undefined ? 'Turn' : `Turn ${turn}`}
              <span className="control-muted"> · {inputSummary}</span>
            </th><td><RunStatus outcome={run} /></td><td>{duration ?? '—'}</td></tr>
            {steps.map((item, index) => <tr key={item.id} className="trace-step" data-kind={item.kind} data-step-id={item.id} data-selected={item.id === stepId}
              data-nested={item.kind === 'tool' && /-nested-\d+$/.test(item.id)} onClick={() => setStepId(item.id)}>
              <td>{index + 1}</td>
              <td><span className="badge badge-ghost badge-sm">{kinds[item.kind]}</span></td>
              <th scope="row">
                <button className="btn btn-ghost trace-step-trigger" type="button" aria-pressed={item.id === stepId} title={item.name}
                  onClick={event => { event.stopPropagation(); setStepId(item.id) }}><span>{stepLabel(item.name, item.kind)}</span></button>
                {(item.kind !== 'model' && (item.seat || kinds[item.kind] === 'Context')) && <small className="control-muted">
                  {[kinds[item.kind] === 'Context' ? stepLabels[item.kind] : undefined, item.seat].filter(Boolean).join(' · ')}
                </small>}
              </th>
              <td><RunStatus outcome={item} /></td><td>{runDuration(0, item.durationMs) ?? '—'}</td>
            </tr>)}
            {!steps.length && <tr><td colSpan={5} className="control-muted">No recorded steps yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {step && <aside className="control-card trace-step-detail" aria-label="Step details">
        <h4>{step.name}</h4>
        <dl className="run-metrics">
          <div><dt>Kind</dt><dd>{stepLabels[step.kind]}</dd></div>
          <div><dt>Status</dt><dd><RunStatus outcome={step} /></dd></div>
          {step.provider && <div><dt>Provider</dt><dd>{step.provider}</dd></div>}
          {step.seat && <div><dt>Seat</dt><dd>{step.seat}</dd></div>}
          {step.attempt && <div><dt>Attempt</dt><dd>{step.attempt}</dd></div>}
          <div><dt>Started</dt><dd><RunTime at={step.at} /></dd></div>
          <div><dt>Duration</dt><dd>{runDuration(0, step.durationMs) ?? 'Unavailable'}</dd></div>
          {step.totalTokens !== undefined && <div><dt>Tokens</dt><dd>{step.totalTokens.toLocaleString()}</dd></div>}
        </dl>
        {step.params !== undefined && <StepPayload key={step.id + '-params'} label="Parameters" text={step.params} />}
        {step.input !== undefined && <StepPayload key={step.id + '-input'} label="Input" text={step.input} />}
        {step.output !== undefined && <StepPayload key={step.id + '-output'} label="Output" text={step.output} />}
        {Boolean(step.upstream?.length) && <p className="control-muted">From {step.upstream?.join(', ')}</p>}
        {step.artifactId !== undefined && <button type="button" className="btn btn-ghost"
          onClick={() => openArtifact(step.artifactId!)}><FileText size={14} /> View artifact<span className="sr-only"> for {step.name}</span></button>}
      </aside>}
    </div>
    {truncated && <p className="control-muted">Showing the first recorded steps from this run.</p>}
  </section>
}

function StepPayload({ label, text }: { label: string; text: string }) {
  const { copy, status } = useClipboardFeedback()
  return <details className="trace-payload">
    <summary>{label}</summary>
    <pre aria-label={label} tabIndex={0}>{text}</pre>
    <div className="control-actions">
      <span role="status">{status === 'copied' ? 'Copied' : ''}</span>
      {status === 'failed' && <span role="alert">Could not copy the trace detail.</span>}
      <button type="button" className="btn btn-ghost btn-sm" aria-label={'Copy ' + label.toLowerCase()}
        onClick={() => void copy(text)}>Copy</button>
    </div>
  </details>
}
