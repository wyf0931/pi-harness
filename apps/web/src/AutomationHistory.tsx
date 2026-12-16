import { useCallback, useState } from 'react'
import type { Automation } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { Overlay, useLoad } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { RunStatus, RunTime, runNote } from './RunStatus.tsx'
import { useUiPlugins } from './plugins.tsx'

export function AutomationHistory({ item, openSession, close }: {
  item: Automation; openSession: (id: number, trace?: string) => void; close: () => void
}) {
  const { t } = useI18n()
  const [pages, setPages] = useState<string[]>([])
  const hasTrace = useUiPlugins().some(plugin => plugin.id === 'developer-tools' && plugin.installed)
  const before = pages.at(-1)
  const load = useCallback(() => controls.automationRuns(item.id, before), [item.id, before])
  const { data, error } = useLoad(load, 2000)

  return <Overlay title={t('automations.history')} close={close} className="run-history-dialog">
    <p className="control-muted">{item.name}</p>
    <div className="run-history" aria-busy={!data && !error}>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p className="control-muted">{t('automations.loadingRuns')}</p>}
      {data?.runs.length === 0 && <p className="control-empty">{t('automations.noRunsOnPage')}</p>}
      {data?.runs.map(run => {
        const note = runNote(run)
        return <article className="control-card run-record" key={run.id}>
          <div className="run-record-heading">
            <h3>{run.trigger === 'manual' ? t('automations.runNow') : t('automations.triggerScheduled')}</h3>
            <RunStatus outcome={run} />
          </div>
          <dl className="run-metrics">
            {run.trigger === 'scheduled' && <div><dt>{t('automations.scheduledFor')}</dt><dd><RunTime at={run.scheduledFor} /></dd></div>}
            {run.acceptedAt !== undefined && <div><dt>{t('automations.queued')}</dt><dd><RunTime at={run.acceptedAt} /></dd></div>}
            <div><dt>{t('automations.started')}</dt><dd><RunTime at={run.startedAt} /></dd></div>
            <div><dt>{t('automations.ended')}</dt><dd><RunTime at={run.endedAt} /></dd></div>
          </dl>
          {note && <p className="control-muted">{note}</p>}
          {run.sessionId !== undefined && (run.sessionAvailable
            ? <div className="flex flex-wrap gap-1">
              <button className="btn btn-ghost" onClick={() => openSession(run.sessionId!)}>{t('library.openChat')}</button>
              {hasTrace && run.reason !== 'not-admitted' && run.reason !== 'dispatch-failed' &&
                <button className="btn btn-ghost" onClick={() => openSession(run.sessionId!, run.id)}>{t('automations.viewTrace')}</button>}
            </div>
            : <p className="control-muted">{t('automations.sourceChatUnavailable')}</p>)}
        </article>
      })}
    </div>
    <footer className="run-history-footer">
      <small className="control-muted">{t('automations.historyLimitHint')}</small>
      {before && <button className="btn btn-ghost" onClick={() => setPages(current => current.slice(0, -1))}>{t('automations.newerRuns')}</button>}
      {data?.next && <button className="btn btn-ghost" onClick={() => setPages(current => [...current, data.next!])}>{t('automations.olderRuns')}</button>}
    </footer>
  </Overlay>
}
