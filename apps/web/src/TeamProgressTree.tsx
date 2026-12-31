import { useEffect, useState } from 'react'
import { Activity, CheckCircle2, ChevronDown, ChevronRight, Circle, CircleSlash, FileCode2, FileText, GitFork, Image as ImageIcon, Loader2, UsersRound, XCircle } from 'lucide-react'
import type { DelegationProgress, TeamProgress, TeamProgressArtifact, TeamProgressNode } from '../../../packages/protocol/index.ts'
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
  if (status === 'aborted') return <CircleSlash size={14} className="team-tree-icon is-aborted" aria-hidden="true" />
  return <Circle size={14} className="team-tree-icon is-waiting" aria-hidden="true" />
}

function ArtifactIcon({ kind }: { kind: TeamProgressArtifact['kind'] }) {
  if (kind === 'image') return <ImageIcon size={12} aria-hidden="true" />
  if (kind === 'code' || kind === 'html') return <FileCode2 size={12} aria-hidden="true" />
  return <FileText size={12} aria-hidden="true" />
}

type SharedProgressTreeProps = {
  variant: 'team' | 'delegation'
  title: string
  ariaLabel: string
  status: 'working' | 'finished' | 'failed' | 'aborted'
  badge?: string
  traceRunId?: string
  startedAt?: number
  lastActivityAt?: number
  totalTokens?: number
  budgetExceededReason?: string
  nodes: TeamProgressNode[]
  collapsible?: boolean
  onOpenFiles?: (artifact?: TeamProgressArtifact) => void
  onOpenTrace?: (runId?: string) => void
}

function ProgressTreeView({
  variant,
  title,
  ariaLabel,
  status,
  badge,
  traceRunId,
  startedAt,
  lastActivityAt,
  totalTokens,
  budgetExceededReason,
  nodes,
  collapsible = false,
  onOpenFiles,
  onOpenTrace,
}: SharedProgressTreeProps) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [collapsed, setCollapsed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const isWorking = status === 'working'

  useEffect(() => {
    if (!isWorking) return
    const timer = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(timer)
  }, [isWorking])

  const doneCount = nodes.filter(node => node.status === 'done').length
  const failedCount = nodes.filter(node => node.status === 'failed').length
  const abortedCount = nodes.filter(node => node.status === 'aborted').length
  const totalCount = nodes.length
  const totalElapsed = startedAt !== undefined
    ? formatDuration((isWorking ? now : (lastActivityAt ?? now)) - startedAt)
    : undefined
  const lastActiveAgo = isWorking && lastActivityAt !== undefined
    ? formatDuration(Math.max(0, now - lastActivityAt))
    : undefined
  const formattedTotalTokens = variant === 'delegation' ? formatTokens(totalTokens) : undefined
  const HeaderIcon = variant === 'delegation' ? GitFork : UsersRound
  const statusLabel = status === 'working'
    ? t('chat.toolRunning')
    : status === 'aborted'
      ? t('chat.toolStopped')
      : status === 'failed'
        ? t('chat.toolError')
        : undefined
  const liveAnnouncement = variant === 'delegation'
    ? t('delegation.liveStatus', { done: doneCount, total: totalCount })
    : undefined

  return (
    <section
      className={`team-progress-tree${variant === 'delegation' ? ' is-delegation' : ''}`}
      aria-label={ariaLabel}
      data-status={status}
      data-variant={variant}
    >
      {liveAnnouncement && (
        <span className="sr-only" role="status" aria-live="polite">
          {liveAnnouncement}
          {failedCount > 0 ? `, ${failedCount} ${t('chat.toolError').toLowerCase()}` : ''}
          {abortedCount > 0 ? `, ${abortedCount} ${t('chat.toolStopped').toLowerCase()}` : ''}
        </span>
      )}
      <header className="team-progress-head">
        <div className="team-progress-title">
          <HeaderIcon size={15} aria-hidden="true" />
          <strong>{title}</strong>
          {badge && <span className="badge badge-sm badge-soft">{badge}</span>}
          {variant === 'delegation' && statusLabel && (
            <span className={`badge badge-sm badge-soft team-progress-status-badge is-${status}`}>
              {statusLabel}
            </span>
          )}
          {totalElapsed && <span className="team-progress-time">{totalElapsed}</span>}
          {formattedTotalTokens && <span className="team-progress-time">{formattedTotalTokens}</span>}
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
              onClick={() => onOpenTrace(traceRunId)}
            >
              <Activity size={13} aria-hidden="true" />
              <span>{t('teams.viewTrace')}</span>
            </button>
          )}
          {collapsible && (
            <button
              type="button"
              className="btn btn-ghost btn-xs btn-square team-progress-toggle"
              aria-expanded={!collapsed}
              aria-label={t('delegation.toggleTree')}
              onClick={() => setCollapsed(current => !current)}
            >
              {collapsed ? <ChevronRight size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
            </button>
          )}
        </div>
      </header>
      {budgetExceededReason && (
        <p className="team-progress-budget-alert" role="status">
          {t('teams.budgetExceededNotice', { reason: budgetExceededReason })}
        </p>
      )}
      {!collapsed && (
        <ul className="team-progress-list" role="list">
          {nodes.map(node => {
            const tokens = formatTokens(node.usage?.totalTokens)
            const pct = node.contextUsage?.contextWindow
              ? `${Math.min(100, Math.round((node.contextUsage.totalTokens / node.contextUsage.contextWindow) * 100))}%`
              : undefined
            const nodeElapsed = node.startedAt !== undefined
              ? formatDuration((node.status === 'running' ? now : (node.finishedAt ?? node.lastActivityAt ?? now)) - node.startedAt)
              : undefined
            const displayRole = node.kind === 'leader' ? t('teams.leader') : node.role
            const showProfile = node.kind === 'leader' || node.profileName !== node.role
            const depth = Math.min(Math.max(0, node.depth ?? 0), 3)
            const hasDetails = Boolean(node.taskSummary || node.error || node.resultSummary || node.recentSteps?.length)
            const isOpen = Boolean(expanded[node.id])
            const showInlineTask = Boolean(node.taskSummary && !isOpen && (node.status === 'running' || node.status === 'waiting' || variant === 'delegation'))
            const showInlineError = Boolean((node.status === 'failed' || node.status === 'aborted') && node.error && !isOpen)
            const showInlineResult = Boolean(variant === 'delegation' && node.status === 'done' && node.resultSummary && !isOpen)
            return (
              <li
                key={node.id}
                className={`team-progress-node is-${node.status}${depth > 0 ? ' is-nested' : ''}`}
                data-kind={node.kind}
                data-status={node.status}
                data-depth={depth}
                style={depth > 0 ? { marginInlineStart: `${depth * 18}px` } : undefined}
              >
                <div className="team-progress-row">
                  <div className="team-progress-main">
                    <NodeIcon status={node.status} />
                    <span className="team-progress-role">{displayRole}</span>
                    {showProfile && <span className="team-progress-profile">{node.profileName}</span>}
                    {node.external && (
                      <span className="badge badge-xs badge-soft team-progress-ext-badge">{t('externalAgents.cliBadge')}</span>
                    )}
                    {node.status === 'running' && (node.currentActivity || node.currentTool) && (
                      <span className="team-progress-tool" title={node.currentActivity ?? node.currentTool}>
                        {node.currentActivity ?? node.currentTool}
                      </span>
                    )}
                    {node.status === 'waiting' && variant === 'delegation' && (
                      <span className="team-progress-waiting-pill">{t('chat.toolWaiting')}</span>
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
                {showInlineTask && (
                  <p className="team-progress-task" title={node.taskSummary}>{node.taskSummary}</p>
                )}
                {showInlineError && (
                  <p className={`team-progress-error is-${node.status}`} title={node.error}>{node.error}</p>
                )}
                {showInlineResult && (
                  <p className="team-progress-result" title={node.resultSummary}>{node.resultSummary}</p>
                )}
                {isOpen && hasDetails && (
                  <div className="team-progress-details">
                    {node.taskSummary && (
                      <p className="team-progress-task-full">{node.taskSummary}</p>
                    )}
                    {(node.status === 'failed' || node.status === 'aborted') && node.error && (
                      <p className={`team-progress-error-full is-${node.status}`}>{node.error}</p>
                    )}
                    {node.status === 'done' && node.resultSummary && (
                      <p className="team-progress-result-full">{node.resultSummary}</p>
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
      )}
    </section>
  )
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
  const modeLabel = progress.mode === 'orchestrator'
    ? t('teams.orchestratorMode')
    : progress.mode === 'parallel'
      ? t('teams.modeParallelShort')
      : t('teams.modeSequentialShort')
  return (
    <ProgressTreeView
      variant="team"
      title={progress.teamName}
      ariaLabel={t('teams.progressTreeAria', { name: progress.teamName })}
      status={progress.status}
      badge={modeLabel}
      traceRunId={progress.traceRunId}
      startedAt={progress.startedAt}
      lastActivityAt={progress.lastActivityAt}
      totalTokens={progress.totalTokens}
      budgetExceededReason={progress.budgetExceededReason}
      nodes={progress.nodes}
      onOpenFiles={onOpenFiles}
      onOpenTrace={onOpenTrace}
    />
  )
}

export function DelegationProgressTree({
  progress,
  onOpenFiles,
  onOpenTrace,
}: {
  progress: DelegationProgress
  onOpenFiles?: (artifact?: TeamProgressArtifact) => void
  onOpenTrace?: (runId?: string) => void
}) {
  const { t } = useI18n()
  const topLevelCount = progress.nodes.filter(node => (node.depth ?? 0) === 0).length
  const badge = topLevelCount > 1 ? t('teams.modeParallelShort') : undefined
  return (
    <ProgressTreeView
      variant="delegation"
      title={t('delegation.panelTitle')}
      ariaLabel={t('delegation.panelAria')}
      status={progress.status}
      badge={badge}
      traceRunId={progress.traceRunId}
      startedAt={progress.startedAt}
      lastActivityAt={progress.lastActivityAt}
      totalTokens={progress.totalTokens}
      nodes={progress.nodes}
      collapsible
      onOpenFiles={onOpenFiles}
      onOpenTrace={onOpenTrace}
    />
  )
}
