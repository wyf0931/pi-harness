import { useEffect, useState } from 'react'
import { Activity, CheckCircle2, ChevronDown, ChevronRight, Circle, FileCode2, FileText, Image as ImageIcon, Loader2, UsersRound, XCircle } from 'lucide-react'
import type { TeamProgress, TeamProgressArtifact, TeamProgressNode } from '../../../packages/protocol/index.ts'
import { useI18n } from './i18n/index.ts'

function formatTokens(total?: number) {
  if (!total) return undefined
  if (total >= 1000) return `${(total / 1000).toFixed(1)}k tok`
  return `${total} tok`
}

function formatDuration(ms?: number) {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const remSeconds = seconds % 60
  if (minutes < 60) return remSeconds > 0 ? `${minutes}m ${remSeconds}s` : `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remMinutes = minutes % 60
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`
}

function NodeIcon({ status }: { status: TeamProgressNode['status'] }) {
  if (status === 'running') return <Loader2 size={14} className="team-tree-icon is-running" aria-hidden="true" />
  if (status === 'done') return <CheckCircle2 size={14} className="team-tree-icon is-done" aria-hidden="true" />
  if (status === 'failed') return <XCircle size={14} className="team-tree-icon is-failed" aria-hidden="true" />
  return <Circle size={14} className="team-tree-icon is-waiting" aria-hidden="true" />
}

function ArtifactIcon({ kind }: { kind: TeamProgressArtifact['kind'] }) {
  if (kind === 'image') return <ImageIcon size={12} aria-hidden="true" />
  if (kind === 'code' || kind === 'html') return <FileCode2 size={12} aria-hidden="true" />
  return <FileText size={12} aria-hidden="true" />
}

export function TeamProgressTree({
  progress,
  onOpenFiles,
  onOpenTrace,
}: {
  progress: TeamProgress
  onOpenFiles?: (artifact?: TeamProgressArtifact) => void
  onOpenTrace?: (runId?: string) => void
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [now, setNow] = useState(() => Date.now())
  const isWorking = progress.status === 'working'

  useEffect(() => {
    if (!isWorking) return
    const timer = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(timer)
  }, [isWorking])

  const doneCount = progress.nodes.filter(node => node.status === 'done').length
  const totalCount = progress.nodes.length
  const modeLabel = progress.mode === 'orchestrator'
    ? t('teams.orchestratorMode')
    : progress.mode === 'parallel'
      ? t('teams.modeParallelShort')
      : t('teams.modeSequentialShort')
  const totalElapsed = progress.startedAt !== undefined
    ? formatDuration((isWorking ? now : (progress.lastActivityAt ?? now)) - progress.startedAt)
    : undefined
  const lastActiveAgo = isWorking && progress.lastActivityAt !== undefined
    ? formatDuration(Math.max(0, now - progress.lastActivityAt))
    : undefined

  return (
    <section className="team-progress-tree" aria-label={t('teams.progressTreeAria', { name: progress.teamName })} data-status={progress.status}>
      <header className="team-progress-head">
        <div className="team-progress-title">
          <UsersRound size={15} aria-hidden="true" />
          <strong>{progress.teamName}</strong>
          <span className="badge badge-sm badge-soft">{modeLabel}</span>
          {totalElapsed && <span className="team-progress-time">{totalElapsed}</span>}
          {lastActiveAgo && (
            <span className="team-progress-heartbeat">
              {t('teams.lastActiveAgo', { duration: lastActiveAgo })}
            </span>
          )}
        </div>
        <div className="team-progress-actions">
          <span className="team-progress-summary">
            {doneCount}/{totalCount}
          </span>
          {onOpenTrace && (
            <button
              type="button"
              className="btn btn-ghost btn-xs team-progress-trace-btn"
              onClick={() => onOpenTrace(progress.traceRunId)}
            >
              <Activity size={13} aria-hidden="true" />
              <span>{t('teams.viewTrace')}</span>
            </button>
          )}
        </div>
      </header>
      {progress.budgetExceededReason && (
        <p className="team-progress-budget-alert" role="status">
          {t('teams.budgetExceededNotice', { reason: progress.budgetExceededReason })}
        </p>
      )}
      <ul className="team-progress-list" role="list">
        {progress.nodes.map(node => {
          const tokens = formatTokens(node.usage?.totalTokens)
          const pct = node.contextUsage?.contextWindow
            ? `${Math.min(100, Math.round((node.contextUsage.totalTokens / node.contextUsage.contextWindow) * 100))}%`
            : undefined
          const nodeElapsed = node.startedAt !== undefined
            ? formatDuration((node.status === 'running' ? now : (node.finishedAt ?? node.lastActivityAt ?? now)) - node.startedAt)
            : undefined
          const hasDetails = Boolean(node.taskSummary || node.recentSteps?.length)
          const isOpen = Boolean(expanded[node.id])
          return (
            <li key={node.id} className={`team-progress-node is-${node.status}`} data-kind={node.kind} data-status={node.status}>
              <div className="team-progress-row">
                <div className="team-progress-main">
                  <NodeIcon status={node.status} />
                  <span className="team-progress-role">
                    {node.kind === 'leader' ? t('teams.leader') : node.role}
                  </span>
                  <span className="team-progress-profile">{node.profileName}</span>
                  {node.external && (
                    <span className="badge badge-xs badge-soft team-progress-ext-badge">{t('externalAgents.cliBadge')}</span>
                  )}
                  {node.status === 'running' && (node.currentActivity || node.currentTool) && (
                    <span className="team-progress-tool" title={node.currentActivity ?? node.currentTool}>
                      {node.currentActivity ?? node.currentTool}
                    </span>
                  )}
                </div>
                <div className="team-progress-end">
                  <span className="team-progress-meta">
                    {nodeElapsed ? nodeElapsed : null}
                    {node.steps ? `${nodeElapsed ? ' · ' : ''}${node.steps} ${t('teams.stepsShort')}` : null}
                    {tokens ? ` · ${tokens}` : null}
                    {pct ? ` · ${pct}` : null}
                  </span>
                  {hasDetails && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs btn-square team-progress-toggle"
                      aria-expanded={isOpen}
                      aria-label={t('teams.toggleMemberDetails', { name: node.role })}
                      onClick={() => setExpanded(current => ({ ...current, [node.id]: !current[node.id] }))}
                    >
                      {isOpen ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
                    </button>
                  )}
                </div>
              </div>
              {node.taskSummary && !isOpen && node.status === 'running' && (
                <p className="team-progress-task" title={node.taskSummary}>{node.taskSummary}</p>
              )}
              {isOpen && hasDetails && (
                <div className="team-progress-details">
                  {node.taskSummary && (
                    <p className="team-progress-task-full">{node.taskSummary}</p>
                  )}
                  {node.recentSteps && node.recentSteps.length > 0 && (
                    <ul className="team-progress-steps" role="list">
                      {node.recentSteps.map(step => (
                        <li key={step.id} className={`team-progress-step is-${step.status}`}>
                          <span className="team-progress-step-label">{step.label}</span>
                          {step.preview && (
                            <span className="team-progress-step-preview" title={step.preview}>{step.preview}</span>
                          )}
                          {step.durationMs !== undefined && (
                            <span className="team-progress-step-dur">{formatDuration(step.durationMs)}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {node.artifacts && node.artifacts.length > 0 && (
                <div className="team-progress-artifacts">
                  {node.artifacts.map(artifact => (
                    <button
                      key={artifact.id}
                      type="button"
                      className="btn btn-ghost btn-xs team-progress-artifact"
                      title={artifact.path ?? artifact.title}
                      onClick={() => onOpenFiles?.(artifact)}
                    >
                      <ArtifactIcon kind={artifact.kind} />
                      <span>{artifact.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
