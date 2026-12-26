import type { TraceMemberSummary, TracePage, TraceStep } from '../../../packages/protocol/index.ts'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { runDuration } from './RunStatus.tsx'

export type TraceOverviewMode = 'agents' | 'details'

type Marker = { id: string; name: string; at?: number; duration?: number; status?: TraceStep['status'] }
type AgentBurst = {
  id: string
  start: number
  end: number
  count: number
  failed: boolean
  running: boolean
  jumpId: string
}

const lanes: readonly { key: 'input' | 'model' | 'tool'; labelKey: MessageKey }[] = [
  { key: 'input', labelKey: 'trace.laneInput' },
  { key: 'model', labelKey: 'trace.laneModel' },
  { key: 'tool', labelKey: 'trace.laneTool' },
] as const

const seatSuffix = /\s*\(#\d+\)$/

export function shortSeatLabel(seat: string) {
  const match = seat.match(seatSuffix)
  const suffix = match ? match[0] : ''
  const base = suffix ? seat.slice(0, -suffix.length) : seat
  const sep = base.indexOf(' · ')
  const primary = sep > 0 ? base.slice(0, sep).trim() : base.trim()
  return (primary || base) + suffix
}

export function traceBounds(
  selected: NonNullable<TracePage['selected']>,
  options?: { steps?: TraceStep[]; startHint?: number; endHint?: number; includeRun?: boolean },
) {
  const { run, members } = selected
  const steps = options?.steps ?? selected.steps
  const includeRun = options?.includeRun ?? true
  const inputAt = includeRun ? (run.acceptedAt ?? run.startedAt) : undefined
  const timedSteps = steps.filter(step => (step.kind === 'model' || step.kind === 'tool' || step.kind === 'member') && step.at !== undefined)
  const memberStarts = includeRun ? (members ?? []).map(member => member.startedAt).filter((value): value is number => value !== undefined) : []
  const memberEnds = includeRun ? (members ?? []).map(member => member.endedAt).filter((value): value is number => value !== undefined) : []
  const starts = [
    ...(includeRun ? [run.startedAt, inputAt] : []),
    options?.startHint,
    ...memberStarts,
    ...timedSteps.map(step => step.at),
  ].filter((value): value is number => value !== undefined)
  const start = starts.length ? Math.min(...starts) : undefined
  const ends = [
    ...(inputAt === undefined ? [] : [inputAt]),
    ...(options?.endHint === undefined ? [] : [options.endHint]),
    ...memberEnds,
    ...timedSteps.flatMap(step => step.at === undefined ? [] : [step.at + (step.durationMs ?? 0)]),
  ]
  const end = start === undefined
    ? undefined
    : Math.max(start, includeRun ? (run.endedAt ?? start) : start, ...ends)
  const span = start === undefined || end === undefined ? 0 : end - start
  return { start, end, span }
}

function buildAgentBursts(steps: TraceStep[], mergeGapMs: number): AgentBurst[] {
  const timed = steps
    .filter(step => (step.kind === 'model' || step.kind === 'tool') && step.at !== undefined)
    .map(step => ({
      id: step.id,
      start: step.at!,
      end: step.at! + Math.max(step.durationMs ?? 0, 0),
      failed: step.status === 'failed',
      running: step.status === 'running' || step.status === 'starting',
    }))
    .sort((a, b) => a.start - b.start)

  const bursts: AgentBurst[] = []
  for (const item of timed) {
    const prev = bursts.at(-1)
    if (prev && item.start <= prev.end + mergeGapMs) {
      prev.end = Math.max(prev.end, item.end)
      prev.count += 1
      if (item.failed && !prev.failed) prev.jumpId = item.id
      prev.failed ||= item.failed
      prev.running ||= item.running
    } else {
      bursts.push({
        id: item.id,
        start: item.start,
        end: item.end,
        count: 1,
        failed: item.failed,
        running: item.running,
        jumpId: item.id,
      })
    }
  }
  return bursts
}

function orderedMembers(members: TraceMemberSummary[], steps: TraceStep[]) {
  const firstStepBySeat = new Map<string, number>()
  for (const step of steps) {
    if (!step.seat || step.at === undefined) continue
    const prev = firstStepBySeat.get(step.seat)
    if (prev === undefined || step.at < prev) firstStepBySeat.set(step.seat, step.at)
  }
  return members.map((member, index) => ({
    member,
    index,
    sortAt: member.startedAt ?? firstStepBySeat.get(member.seat) ?? Number.POSITIVE_INFINITY,
  })).sort((a, b) => {
    if (a.sortAt !== b.sortAt) return a.sortAt - b.sortAt
    if (a.member.kind !== b.member.kind) return a.member.kind === 'leader' ? -1 : 1
    return a.index - b.index
  }).map(entry => entry.member)
}

export function memberLaneIndices(members: TraceMemberSummary[], steps: TraceStep[]): Map<string, number> {
  const sorted = orderedMembers(members, steps)
  const map = new Map<string, number>()
  let workerSlot = 0
  for (const member of sorted) {
    if (member.kind === 'leader') {
      map.set(member.seat, 0)
    } else {
      map.set(member.seat, (workerSlot % 5) + 1)
      workerSlot += 1
    }
  }
  return map
}

export function TraceOverview({
  selected,
  active,
  jump,
  mode = 'details',
  onModeChange,
  selectedSeat,
  onSelectSeat,
}: {
  selected: NonNullable<TracePage['selected']>
  active?: string
  jump: (id: string) => void
  mode?: TraceOverviewMode
  onModeChange?: (mode: TraceOverviewMode) => void
  selectedSeat?: string
  onSelectSeat?: (seat: string) => void
}) {
  const { t, formatNumber } = useI18n()
  const { run, steps, members } = selected
  const hasMultipleSeats = Boolean(members && members.length > 1)
  const effectiveMode: TraceOverviewMode = hasMultipleSeats ? mode : 'details'

  const header = hasMultipleSeats && onModeChange ? (
    <div className="trace-overview-head">
      <div className="trace-overview-head-left">
        <span className="trace-overview-title">{t('trace.timingOverview')}</span>
        {effectiveMode === 'details' && selectedSeat && (
          <span className="trace-overview-scope" title={selectedSeat}>
            {t('trace.overviewScopedSeat', { seat: shortSeatLabel(selectedSeat) })}
            {onSelectSeat && (
              <button type="button" className="trace-overview-scope-clear" onClick={() => onSelectSeat(selectedSeat)}>
                {t('trace.overviewShowAll')}
              </button>
            )}
          </span>
        )}
      </div>
      <div className="trace-filter-group trace-overview-switch" role="group" aria-label={t('trace.overviewViewAria')}>
        <button type="button" className="trace-filter-btn"
          data-active={effectiveMode === 'agents'} aria-pressed={effectiveMode === 'agents'}
          onClick={() => onModeChange('agents')}>
          {t('trace.overviewAgents')}
        </button>
        <button type="button" className="trace-filter-btn"
          data-active={effectiveMode === 'details'} aria-pressed={effectiveMode === 'details'}
          onClick={() => onModeChange('details')}>
          {t('trace.overviewDetails')}
        </button>
      </div>
    </div>
  ) : null

  if (effectiveMode === 'agents' && members?.length) {
    const sorted = orderedMembers(members, steps)
    const laneMap = memberLaneIndices(members, steps)
    const { start, end, span } = traceBounds(selected)
    const percent = (ms: number) => span ? Math.min(100, Math.max(0, 100 * ms / span)) : 0
    const mergeGapMs = Math.max(1500, span * 0.012)
    const midLabel = span > 0 ? runDuration(0, Math.round(span / 2)) : undefined
    const endLabel = span > 0 ? runDuration(0, span) : undefined

    return <section className="trace-overview trace-overview-agents" aria-label={t('trace.timingOverview')}>
      {header}
      <div className="trace-agent-lanes">
        {sorted.map((member, index) => {
          const scopedSteps = steps.filter(step => step.seat === member.seat && step.kind !== 'member')
          const bursts = start !== undefined ? buildAgentBursts(scopedSteps, mergeGapMs) : []
          const timedEnds = scopedSteps
            .filter(step => step.at !== undefined)
            .map(step => step.at! + (step.durationMs ?? 0))
          const lastStepEnd = timedEnds.length ? Math.max(...timedEnds) : undefined
          const agentStart = member.startedAt ?? (bursts.length ? bursts[0].start : undefined)
          const isRunning = member.status === 'running' || member.status === 'starting'
          const agentEnd = member.endedAt !== undefined
            ? member.endedAt
            : isRunning
              ? Math.max(lastStepEnd ?? agentStart ?? 0, end ?? agentStart ?? 0)
              : lastStepEnd ?? agentStart
          const spanMs = agentStart !== undefined && agentEnd !== undefined && agentEnd >= agentStart
            ? agentEnd - agentStart
            : undefined
          const displayDur = runDuration(0, member.durationMs ?? spanMs)
          const isSelected = selectedSeat === member.seat
          const shortName = shortSeatLabel(member.seat)
          const colorIndex = laneMap.get(member.seat) ?? (member.kind === 'leader' ? 0 : ((index % 5) + 1))
          const hasSpan = start !== undefined && span > 0 && agentStart !== undefined && agentEnd !== undefined

          return <div key={member.seat} className="trace-agent-row"
            data-kind={member.kind}
            data-status={member.status}
            data-active={isSelected}
            data-lane={colorIndex}>
            <button type="button" className="trace-agent-trigger"
              aria-pressed={isSelected}
              aria-label={t('trace.agentLaneAria', { seat: member.seat, steps: member.steps })}
              title={member.seat}
              onClick={() => onSelectSeat?.(member.seat)}>
              <span className="trace-member-dot" data-status={member.status} aria-hidden="true" />
              <span className="trace-agent-name">{shortName}</span>
              {member.failedSteps > 0 && <span className="trace-agent-fail">{member.failedSteps}!</span>}
            </button>
            <div className="trace-agent-track">
              {hasSpan && <div className="trace-agent-span" data-status={member.status}
                style={{
                  left: percent(agentStart - start) + '%',
                  width: Math.max(percent(Math.max(0, agentEnd - agentStart)), 0.75) + '%',
                }} />}
              {start !== undefined && span > 0 && bursts.map(burst => {
                const durLabel = runDuration(0, Math.max(0, burst.end - burst.start)) ?? t('trace.noTiming')
                const label = t(burst.failed ? 'trace.agentBurstFailedAria' : 'trace.agentBurstAria', {
                  seat: shortName,
                  count: burst.count,
                  duration: durLabel,
                })
                const burstStatus = burst.failed ? 'failed' : burst.running ? 'running' : 'succeeded'
                return <button key={burst.id} type="button" className="trace-agent-burst"
                  data-status={burstStatus}
                  data-active={active === burst.jumpId}
                  aria-label={label}
                  title={label}
                  style={{
                    left: percent(burst.start - start) + '%',
                    width: Math.max(percent(Math.max(0, burst.end - burst.start)), 0.6) + '%',
                  }}
                  onClick={() => jump(burst.jumpId)} />
              })}
            </div>
            <div className="trace-agent-meta" title={member.seat}>
              <span>{displayDur ?? '—'}</span>
              <span className="trace-agent-steps">{formatNumber(member.steps)}</span>
            </div>
          </div>
        })}
      </div>
      {span > 0 && (
        <div className="trace-agent-axis" aria-hidden="true">
          <span />
          <div className="trace-agent-axis-ticks">
            <span>{t('trace.axisStart')}</span>
            {midLabel && <span>{midLabel}</span>}
            {endLabel && <span>{endLabel}</span>}
          </div>
          <span />
        </div>
      )}
    </section>
  }

  const scopedMember = selectedSeat ? members?.find(member => member.seat === selectedSeat) : undefined
  const scopedSteps = selectedSeat ? steps.filter(step => step.seat === selectedSeat) : steps
  const inputLabel = t('trace.laneInput')
  const input: Marker = {
    id: 'input',
    name: selectedSeat ? shortSeatLabel(selectedSeat) : inputLabel,
    at: selectedSeat ? (scopedMember?.startedAt ?? scopedSteps.find(step => step.at !== undefined)?.at) : (run.acceptedAt ?? run.startedAt),
  }
  const tracks: Marker[][] = [[input], [], []]
  for (const step of scopedSteps) {
    if (step.kind === 'model' || step.kind === 'tool') tracks[step.kind === 'model' ? 1 : 2].push({
      id: step.id, name: step.name, at: step.at, duration: step.durationMs, status: step.status,
    })
  }
  const { start, span } = selectedSeat
    ? traceBounds(selected, {
        steps: scopedSteps,
        startHint: scopedMember?.startedAt,
        endHint: scopedMember?.endedAt,
        includeRun: false,
      })
    : traceBounds(selected)
  const percent = (ms: number) => span ? 100 * ms / span : 0
  const hasUnplaced = tracks.some(track => track.some(marker => marker.at === undefined))

  return <section className="trace-overview" data-has-unplaced={hasUnplaced} aria-label={t('trace.timingOverview')}>
    {header}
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
