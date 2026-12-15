import type { TracePage, TraceStep } from '../../../packages/protocol/index.ts'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { runDuration } from './RunStatus.tsx'

type Marker = { id: string; name: string; at?: number; duration?: number; status?: TraceStep['status'] }
const lanes: readonly { key: 'input' | 'model' | 'tool'; labelKey: MessageKey }[] = [
  { key: 'input', labelKey: 'trace.laneInput' },
  { key: 'model', labelKey: 'trace.laneModel' },
  { key: 'tool', labelKey: 'trace.laneTool' },
] as const

export function traceBounds(selected: NonNullable<TracePage['selected']>) {
  const { run, steps } = selected
  const inputAt = run.acceptedAt ?? run.startedAt
  const timedSteps = steps.filter(step => step.kind === 'model' || step.kind === 'tool')
  const starts = [run.startedAt, inputAt, ...timedSteps.map(step => step.at)]
    .filter((value): value is number => value !== undefined)
  const start = starts.length ? Math.min(...starts) : undefined
  const ends = [
    ...(inputAt === undefined ? [] : [inputAt]),
    ...timedSteps.flatMap(step => step.at === undefined ? [] : [step.at + (step.durationMs ?? 0)]),
  ]
  const end = start === undefined ? undefined : Math.max(start, run.endedAt ?? start, ...ends)
  const span = start === undefined || end === undefined ? 0 : end - start
  return { start, end, span }
}

export function TraceOverview({ selected, active, jump }: {
  selected: NonNullable<TracePage['selected']>; active?: string; jump: (id: string) => void
}) {
  const { t } = useI18n()
  const { run, steps } = selected
  const inputLabel = t('trace.laneInput')
  const input: Marker = { id: 'input', name: inputLabel, at: run.acceptedAt ?? run.startedAt }
  const tracks: Marker[][] = [[input], [], []]
  for (const step of steps) {
    if (step.kind === 'model' || step.kind === 'tool') tracks[step.kind === 'model' ? 1 : 2].push({
      id: step.id, name: step.name, at: step.at, duration: step.durationMs, status: step.status,
    })
  }
  const { start, span } = traceBounds(selected)
  const percent = (ms: number) => span ? 100 * ms / span : 0
  const hasUnplaced = tracks.some(track => track.some(marker => marker.at === undefined))

  return <section className="trace-overview" data-has-unplaced={hasUnplaced} aria-label={t('trace.timingOverview')}>
    {tracks.map((track, index) => {
      const laneDef = lanes[index]
      const laneLabel = t(laneDef.labelKey)
      const timed = track.filter(marker => marker.at !== undefined).sort((a, b) => a.at! - b.at!)
      const unplaced = track.filter(marker => marker.at === undefined)
      const laneEnds: number[] = []
      const positions = timed.map(marker => {
        const at = marker.at!
        const finish = at + (marker.duration || 1)
        const available = laneEnds.findIndex(previous => previous <= at)
        const lane = available === -1 ? laneEnds.length : available
        laneEnds[lane] = finish
        return { marker, lane }
      })
      return <div key={laneDef.key} className="trace-overview-row" data-kind={laneDef.key} aria-label={laneLabel}>
        <span className="trace-overview-label">{laneLabel}</span>
        <div className="trace-track" style={{ minHeight: Math.max(1, laneEnds.length) * 18 }}>
          {positions.map(({ marker, lane }) => {
            const duration = marker.duration
            const timing = runDuration(0, duration)
            const shape = duration ? 'bar' : index !== 0 && duration === undefined ? 'hollow' : 'point'
            const label = index === 0 ? inputLabel : marker.name + ' · ' + (timing ?? t('trace.noTiming'))
            return <button key={marker.id} type="button" className="trace-mark" data-shape={shape}
              data-status={marker.status} title={label} aria-label={label} aria-pressed={active === marker.id}
              style={{ left: percent(marker.at! - start!) + '%', width: shape === 'bar' ? percent(duration!) + '%' : undefined, top: lane * 18 + 4 }}
              onClick={() => jump(marker.id)} />
          })}
        </div>
        {hasUnplaced && <div className="trace-unplaced" aria-label={t('trace.startTimesUnavailable')}>
          {unplaced.map(marker => <button type="button" key={marker.id} className="trace-mark" data-shape="hollow"
            data-status={marker.status} aria-pressed={active === marker.id}
            aria-label={t('trace.noStartTime', { name: marker.name })}
            title={t('trace.noTimingOnAxis', { name: marker.name })} onClick={() => jump(marker.id)} />)}
        </div>}
      </div>
    })}
  </section>
}
