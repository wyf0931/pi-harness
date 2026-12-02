import type { TracePage } from '../../../packages/protocol/index.ts'
import { runDuration } from './RunStatus.tsx'

type Marker = { id: string; name: string; at?: number; duration?: number }
const lanes = ['Input', 'Model', 'Tool'] as const

export function TraceOverview({ selected, active, jump }: {
  selected: NonNullable<TracePage['selected']>; active?: string; jump: (id: string) => void
}) {
  const { run, steps, truncated } = selected
  const input: Marker = { id: 'input', name: 'Input', at: run.acceptedAt ?? run.startedAt }
  const tracks: Marker[][] = [[input], [], []]
  for (const step of steps) {
    if (step.kind === 'model' || step.kind === 'tool') tracks[step.kind === 'model' ? 1 : 2].push({
      id: step.id, name: step.name, at: step.at, duration: step.durationMs,
    })
  }
  const starts = [run.startedAt, input.at, ...tracks.slice(1).flat().map(marker => marker.at)]
    .filter((value): value is number => value !== undefined)
  const start = starts.length ? Math.min(...starts) : undefined
  const ends = tracks.flat().flatMap(marker => marker.at === undefined ? [] : [marker.at + (marker.duration ?? 0)])
  const end = start === undefined ? undefined : Math.max(start, run.endedAt ?? start, ...ends)
  const span = start === undefined || end === undefined ? 0 : end - start
  const percent = (ms: number) => span ? 100 * ms / span : 0

  return <section className="trace-overview" aria-label="Timing overview">
    <div className="trace-overview-heading">
      <h3>Timing overview</h3>
      <p className="control-muted">Selected turn{truncated ? ' · First recorded steps only' : ''}</p>
    </div>
    {tracks.map((track, index) => {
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
      return <div key={lanes[index]} className="trace-overview-row" data-kind={lanes[index].toLowerCase()} aria-label={lanes[index]}>
        <span className="trace-overview-label">{lanes[index]}</span>
        <div className="trace-track" style={{ minHeight: Math.max(1, laneEnds.length) * 18 }}>
          {positions.map(({ marker, lane }) => {
            const duration = marker.duration
            const timing = runDuration(0, duration)
            const shape = duration ? 'bar' : index !== 0 && duration === undefined ? 'hollow' : 'point'
            const label = index === 0 ? 'Input' : marker.name + ' · ' + (timing ?? 'No timing')
            return <button key={marker.id} type="button" className="trace-mark" data-shape={shape}
              title={label} aria-label={label} aria-pressed={active === marker.id}
              style={{ left: percent(marker.at! - start!) + '%', width: shape === 'bar' ? percent(duration!) + '%' : undefined, top: lane * 18 + 4 }}
              onClick={() => jump(marker.id)} />
          })}
        </div>
        <div className="trace-unplaced" aria-label="Start times unavailable">
          {unplaced.map(marker => <button type="button" key={marker.id} className="trace-mark" data-shape="hollow"
            aria-pressed={active === marker.id} aria-label={marker.name + ' · No start time'}
            title={marker.name + ' · No timing on axis'} onClick={() => jump(marker.id)} />)}
        </div>
      </div>
    })}
    <div className="trace-overview-axis"><span>{start === undefined ? 'No timing' : '0 ms'}</span>
      <span>{runDuration(0, span || undefined)}</span></div>
  </section>
}
