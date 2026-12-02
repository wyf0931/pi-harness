import { useCallback, useState } from 'react'
import type { Automation } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { Overlay, useLoad } from './control-ui.tsx'
import { RunStatus, RunTime, runNote } from './RunStatus.tsx'
import { useUiPlugins } from './plugins.tsx'

const triggerNames = { manual: 'Run now', scheduled: 'Scheduled', legacy: 'Legacy record' }

export function AutomationHistory({ item, openSession, close }: {
  item?: Automation; openSession: (id: number, trace?: string) => void; close: () => void
}) {
  const [pages, setPages] = useState<string[]>([])
  const hasTrace = useUiPlugins().some(plugin => plugin.id === 'developer-tools' && plugin.installed)
  const before = pages.at(-1)
  const load = useCallback(() => controls.automationRuns(item?.id, before), [item?.id, before])
  const { data, error } = useLoad(load, 2000)

  return <Overlay title={item ? 'Run history' : 'All runs'} close={close} className="run-history-dialog">
    {item && <p className="control-muted">{item.name}</p>}
    <div className="run-history" aria-busy={!data && !error}>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p className="control-muted">Loading runs…</p>}
      {data?.runs.length === 0 && <p className="control-empty">No runs on this page.</p>}
      {data?.runs.map(run => {
        const note = runNote(run)
        return <article className="control-card run-record" key={run.id}>
          <div className="run-record-heading">
            <h3>{item ? triggerNames[run.trigger] : run.name}</h3>
            {!item && <span className="control-muted">{triggerNames[run.trigger]}</span>}
            <RunStatus outcome={run} />
          </div>
          <dl className="run-metrics">
            {run.trigger === 'scheduled' && <div><dt>Scheduled for</dt><dd><RunTime at={run.scheduledFor} /></dd></div>}
            {run.acceptedAt !== undefined && <div><dt>Queued</dt><dd><RunTime at={run.acceptedAt} /></dd></div>}
            <div><dt>Started</dt><dd><RunTime at={run.startedAt} /></dd></div>
            <div><dt>Ended</dt><dd><RunTime at={run.endedAt} /></dd></div>
          </dl>
          {note && <p className="control-muted">{note}</p>}
          {run.sessionId !== undefined && (run.sessionAvailable
            ? <div className="flex flex-wrap gap-1">
              <button className="btn btn-ghost" onClick={() => openSession(run.sessionId!)}>Open chat</button>
              {hasTrace && run.trigger !== 'legacy' && run.reason !== 'not-admitted' && run.reason !== 'dispatch-failed' &&
                <button className="btn btn-ghost" onClick={() => openSession(run.sessionId!, run.id)}>View trace</button>}
            </div>
            : <p className="control-muted">Source chat unavailable</p>)}
        </article>
      })}
    </div>
    <footer className="run-history-footer">
      <small className="control-muted">Latest 100 finished runs per task, plus active runs.</small>
      {before && <button className="btn btn-ghost" onClick={() => setPages(current => current.slice(0, -1))}>Newer runs</button>}
      {data?.next && <button className="btn btn-ghost" onClick={() => setPages(current => [...current, data.next!])}>Older runs</button>}
    </footer>
  </Overlay>
}
