import { useCallback, useState } from 'react'
import { Cpu, FileText, GitMerge, Terminal, UserRound } from 'lucide-react'
import type { ArtifactPreview, TraceRun, TraceStep } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { controls } from './control-api.ts'
import { ArtifactDialog } from './ArtifactsPage.tsx'
import { errorText, useLoad } from './control-ui.tsx'
import { RunStatus, RunTime, runDuration, runNote } from './RunStatus.tsx'

const sourceLabels = { chat: 'Chat', automation: 'Automation', team: 'Team' }
const stepLabels = { model: 'Model', tool: 'Tool', member: 'Member', handoff: 'Handoff' }
const icons = { model: Cpu, tool: Terminal, member: UserRound, handoff: GitMerge }

function milliseconds(value: number | undefined) {
  return value === undefined ? undefined : runDuration(0, value)
}

function runDate(run: TraceRun) {
  return run.startedAt ?? run.acceptedAt
}

export function TracePanel({ sessionId, target, choose }: {
  sessionId: number; target?: string; choose: (id: string) => void
}) {
  const [pages, setPages] = useState<string[]>([])
  const [preview, setPreview] = useState<ArtifactPreview>()
  const [artifactError, setArtifactError] = useState('')
  const before = pages.at(-1)
  const load = useCallback(() => api.trace(sessionId, target, before), [sessionId, target, before])
  const { data, error } = useLoad(load, 2500, true)
  const selected = data?.selected
  const note = selected && runNote(selected.run)

  async function viewArtifact(id: number) {
    setArtifactError('')
    try { setPreview(await controls.artifact(id)) }
    catch (cause) { setArtifactError(errorText(cause)) }
  }

  return <div className="trace-panel" aria-busy={!data && !error}>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p className="control-muted">Loading trace…</p>}
    {data && <div className="trace-layout">
      <section className="trace-runs" aria-label="Runs">
        <h2>Runs</h2>
        {data.runs.length === 0 && <p className="control-muted">No runs on this page.</p>}
        <ul>
          {data.runs.map(run => {
            const duration = runDuration(run.startedAt, run.endedAt)
            return <li key={run.id}>
              <button type="button" className="btn btn-ghost trace-run" aria-pressed={selected?.run.id === run.id} onClick={() => choose(run.id)}>
                <span className="trace-run-title">{sourceLabels[run.source]} <RunStatus outcome={run} /></span>
                <span className="control-muted"><RunTime at={runDate(run)} />{duration && ` · ${duration}`}</span>
              </button>
            </li>
          })}
        </ul>
        <div className="run-history-footer">
          {before && <button className="btn btn-ghost" onClick={() => { setPages(current => current.slice(0, -1)); choose('latest') }}>Newer runs</button>}
          {data.next && <button className="btn btn-ghost" onClick={() => { setPages(current => [...current, data.next!]); choose('latest') }}>Older runs</button>}
        </div>
      </section>
      {selected ? <section className="trace-detail" aria-label="Run details">
        <div className="control-card run-record">
          <div className="run-record-heading"><h2>{sourceLabels[selected.run.source]} run</h2><RunStatus outcome={selected.run} /></div>
          <p className="control-muted trace-run-id">{selected.run.id}{selected.run.reconstructed ? ' · Reconstructed' : ''}</p>
          <dl className="run-metrics">
            <div><dt>Started</dt><dd><RunTime at={selected.run.startedAt} /></dd></div>
            <div><dt>Ended</dt><dd><RunTime at={selected.run.endedAt} /></dd></div>
            <div><dt>Duration</dt><dd>{runDuration(selected.run.startedAt, selected.run.endedAt) ?? 'Unavailable'}</dd></div>
            <div><dt>Recorded tokens</dt><dd>{selected.totalTokens?.toLocaleString() ?? 'Unavailable'}</dd></div>
          </dl>
          {selected.run.inputs && <p className="control-muted">{selected.run.inputs} inputs shared this run.</p>}
          {note && <p className="control-muted">{note}</p>}
        </div>
        {artifactError && <p role="alert">{artifactError}</p>}
        <h3>Timeline</h3>
        {selected.steps.length === 0 && <p className="control-muted">No recorded steps yet.</p>}
        <ol className="trace-steps">
          {selected.steps.map(step => <TraceEvent key={step.id} step={step} openArtifact={id => void viewArtifact(id)} />)}
        </ol>
        {selected.truncated && <p className="control-muted">Showing the first recorded steps from this run.</p>}
      </section> : target && <p className="control-muted">This run could not be found in the current chat.</p>}
    </div>}
    {preview && <ArtifactDialog preview={preview} close={() => setPreview(undefined)} />}
  </div>
}

function TraceEvent({ step, openArtifact }: { step: TraceStep; openArtifact: (id: number) => void }) {
  const Icon = icons[step.kind]
  const caption = [stepLabels[step.kind], step.seat && step.seat !== step.name ? step.seat : undefined,
    step.provider, milliseconds(step.durationMs), step.totalTokens && `${step.totalTokens.toLocaleString()} tokens`,
    step.at === undefined ? undefined : new Date(step.at).toLocaleTimeString(), step.attempt && `Attempt ${step.attempt}`].filter(Boolean).join(' · ')
  return <li className="control-card trace-step">
    <Icon size={16} aria-hidden="true" />
    <div className="trace-step-main">
      <h4>{step.name}</h4>
      <p className="control-muted">{caption}</p>
      {Boolean(step.upstream?.length) && <p className="control-muted">From {step.upstream!.join(', ')}</p>}
      {step.artifactId !== undefined && <button type="button" className="btn btn-ghost" onClick={() => openArtifact(step.artifactId!)}>
        <FileText size={14} /> View artifact<span className="sr-only"> for {step.name}</span>
      </button>}
    </div>
    <RunStatus outcome={{ status: step.status }} />
  </li>
}
