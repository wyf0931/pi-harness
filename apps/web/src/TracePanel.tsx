import { useCallback, useEffect, useRef, useState } from 'react'
import { FileText, Search } from 'lucide-react'
import type { ArtifactPreview, TracePage } from '../../../packages/protocol/index.ts'
import { TraceOverview } from './TraceOverview.tsx'
import { api } from './api.ts'
import { controls } from './control-api.ts'
import { ArtifactDialog } from './ArtifactsPage.tsx'
import { errorText, useLoad } from './control-ui.tsx'
import { RunStatus, RunTime, runDuration, runNote } from './RunStatus.tsx'

const sourceLabels = { chat: 'Chat', automation: 'Automation', team: 'Team' }
const stepLabels = { model: 'Model', tool: 'Tool', member: 'Member', handoff: 'Handoff' }
const kinds = { model: 'Model', tool: 'Tool', member: 'Context', handoff: 'Context' }
const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function stepClock(at?: number) {
  return at === undefined ? '—' : <time dateTime={new Date(at).toISOString()}>{clock.format(at)}</time>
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
  const [kind, setKind] = useState('')
  const [query, setQuery] = useState('')
  const [stepId, setStepId] = useState<string>()
  const [jumpTarget, setJumpTarget] = useState<{ id: string }>()
  const timeline = useRef<HTMLTableElement>(null)

  useEffect(() => {
    if (!jumpTarget) return
    Array.from(timeline.current?.rows ?? []).find(row => row.dataset.stepId === jumpTarget.id)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [jumpTarget])

  function jump(id: string) {
    setKind('')
    setQuery('')
    setStepId(id)
    setJumpTarget({ id })
  }
  const step = steps.find(item => item.id === stepId)
  const duration = runDuration(run.startedAt, run.endedAt)
  const note = runNote(run)
  const inputSummary = run.inputs ? `${run.inputs} shared inputs` : `${sourceLabels[run.source]} input`
  const filtered = steps.map((item, index) => ({ item, index })).filter(({ item }) =>
    (!kind || kinds[item.kind] === kind) && [item.name, item.provider, item.seat, stepLabels[item.kind], item.status, ...(item.upstream ?? [])]
      .some(value => value?.toLowerCase().includes(query.trim().toLowerCase())))

  return <section className="trace-detail" aria-label="Run details">
    <header className="trace-heading">
      <h2>{sourceLabels[run.source]} run</h2><RunStatus outcome={run} />
      <code className="control-muted trace-run-id" title={run.id}>{run.id}</code>
      {run.reconstructed && <span className="control-muted">Reconstructed</span>}
    </header>
    {note && <p className="control-muted">{note}</p>}
    <div className="trace-metrics" aria-label="Timeline summary">
      <span>1 turn</span><span>{steps.length} steps</span><span>Duration {duration ?? '—'}</span>
      <span>{totalTokens === undefined ? 'Tokens —' : `${totalTokens.toLocaleString()} tokens`}</span>
    </div>
    <TraceOverview selected={selected} active={stepId} jump={jump} />
    <div className="trace-toolbar">
      <h3>Timeline</h3>
      <label className="control-search trace-search"><Search size={14} aria-hidden="true" />
        <input type="search" aria-label="Search timeline" placeholder="Search steps" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <select className="select select-sm" aria-label="Filter by step kind" value={kind} onChange={event => setKind(event.target.value)}>
        <option value="">All kinds</option><option>Model</option><option>Tool</option><option>Context</option>
      </select>
    </div>
    <div className="trace-inspector" data-selected={Boolean(step)}>
      <div className="trace-table-scroll" role="region" aria-label="Scroll timeline" tabIndex={0}>
        <table ref={timeline} className="table table-sm trace-table" aria-label="Timeline">
          <thead><tr><th scope="col">#</th><th scope="col">Kind</th><th scope="col">Summary</th>
            <th scope="col">Status</th><th scope="col">Duration</th><th scope="col">Tokens</th><th scope="col">Start</th></tr></thead>
          <tbody>
            <tr className="trace-turn" data-step-id="input" data-selected={stepId === 'input'}><th scope="rowgroup" colSpan={3}>
              <span className="trace-turn-dot" aria-hidden="true" />{turn === undefined ? 'Turn' : `Turn ${turn}`}
              <span className="control-muted"> · {inputSummary}</span>
            </th><td><RunStatus outcome={run} /></td><td>{duration ?? '—'}</td>
              <td>{totalTokens?.toLocaleString() ?? '—'}</td><td>{stepClock(run.acceptedAt ?? run.startedAt)}</td></tr>
            {filtered.map(({ item, index }) => <tr key={item.id} className="trace-step" data-step-id={item.id} data-selected={item.id === stepId}
              data-nested={item.kind === 'tool' && /-nested-\d+$/.test(item.id)} onClick={() => setStepId(item.id)}>
              <td>{index + 1}</td>
              <td><span className="badge badge-ghost badge-sm">{kinds[item.kind]}</span></td>
              <th scope="row">
                <button className="btn btn-ghost trace-step-trigger" type="button" aria-pressed={item.id === stepId}
                  onClick={event => { event.stopPropagation(); setStepId(item.id) }}>{item.name}</button>
                {(item.provider || item.seat || kinds[item.kind] === 'Context') && <small className="control-muted">
                  {[kinds[item.kind] === 'Context' ? stepLabels[item.kind] : undefined, item.provider, item.seat].filter(Boolean).join(' · ')}
                </small>}
              </th>
              <td><RunStatus outcome={item} /></td><td>{runDuration(0, item.durationMs) ?? '—'}</td>
              <td>{item.totalTokens?.toLocaleString() ?? '—'}</td><td>{stepClock(item.at)}</td>
            </tr>)}
            {!filtered.length && <tr><td colSpan={7} className="control-muted">{steps.length ? 'No matching steps.' : 'No recorded steps yet.'}</td></tr>}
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
        {Boolean(step.upstream?.length) && <p className="control-muted">From {step.upstream?.join(', ')}</p>}
        {step.artifactId !== undefined && <button type="button" className="btn btn-ghost"
          onClick={() => openArtifact(step.artifactId!)}><FileText size={14} /> View artifact<span className="sr-only"> for {step.name}</span></button>}
      </aside>}
    </div>
    {truncated && <p className="control-muted">Showing the first recorded steps from this run.</p>}
  </section>
}
