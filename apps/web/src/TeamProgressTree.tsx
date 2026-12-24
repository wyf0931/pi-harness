import { CheckCircle2, Circle, FileCode2, FileText, Image as ImageIcon, Loader2, UsersRound, XCircle } from 'lucide-react'
import type { TeamProgress, TeamProgressArtifact, TeamProgressNode } from '../../../packages/protocol/index.ts'
import { useI18n } from './i18n/index.ts'

function formatTokens(total?: number) {
  if (!total) return undefined
  if (total >= 1000) return `${(total / 1000).toFixed(1)}k tok`
  return `${total} tok`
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
}: {
  progress: TeamProgress
  onOpenFiles?: () => void
}) {
  const { t } = useI18n()
  const doneCount = progress.nodes.filter(node => node.status === 'done').length
  const totalCount = progress.nodes.length
  const modeLabel = progress.mode === 'orchestrator'
    ? t('teams.orchestratorMode')
    : progress.mode === 'parallel'
      ? t('teams.modeParallelShort')
      : t('teams.modeSequentialShort')

  return (
    <section className="team-progress-tree" aria-label={t('teams.progressTreeAria', { name: progress.teamName })} data-status={progress.status}>
      <header className="team-progress-head">
        <div className="team-progress-title">
          <UsersRound size={15} aria-hidden="true" />
          <strong>{progress.teamName}</strong>
          <span className="badge badge-sm badge-soft">{modeLabel}</span>
        </div>
        <span className="team-progress-summary">
          {doneCount}/{totalCount}
        </span>
      </header>
      <ul className="team-progress-list" role="list">
        {progress.nodes.map(node => {
          const tokens = formatTokens(node.usage?.totalTokens)
          const pct = node.contextUsage?.contextWindow
            ? `${Math.min(100, Math.round((node.contextUsage.totalTokens / node.contextUsage.contextWindow) * 100))}%`
            : undefined
          return (
            <li key={node.id} className={`team-progress-node is-${node.status}`} data-kind={node.kind} data-status={node.status}>
              <div className="team-progress-row">
                <NodeIcon status={node.status} />
                <span className="team-progress-role">
                  {node.kind === 'leader' ? t('teams.leader') : node.role}
                </span>
                <span className="team-progress-profile">{node.profileName}</span>
                {node.status === 'running' && node.currentTool && (
                  <span className="team-progress-tool">{node.currentTool}</span>
                )}
                <span className="team-progress-meta">
                  {node.steps ? `${node.steps} ${t('teams.stepsShort')}` : null}
                  {tokens ? ` · ${tokens}` : null}
                  {pct ? ` · ${pct}` : null}
                </span>
              </div>
              {node.artifacts && node.artifacts.length > 0 && (
                <div className="team-progress-artifacts">
                  {node.artifacts.map(artifact => (
                    <button
                      key={artifact.id}
                      type="button"
                      className="btn btn-ghost btn-xs team-progress-artifact"
                      title={artifact.path ?? artifact.title}
                      onClick={() => onOpenFiles?.()}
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
