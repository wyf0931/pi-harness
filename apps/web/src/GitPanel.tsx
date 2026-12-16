import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Check, Copy, GitBranch, GitCommitHorizontal, RefreshCw, Trash2, Upload } from 'lucide-react'
import type {
  CreateSessionWorktreeInput,
  Session,
  SessionGitStatus,
  WorkspaceGitInfo,
  WorktreeRemovalResult,
} from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { SelectMenu } from './SelectMenu.tsx'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

export type WorktreePickerProps = {
  workspace: string
  disabled?: boolean
  value: CreateSessionWorktreeInput
  onChange: (next: CreateSessionWorktreeInput) => void
  defaultNew?: boolean
}

export function WorktreePicker({ workspace, disabled, value, onChange, defaultNew }: WorktreePickerProps) {
  const { t } = useI18n()
  const [info, setInfo] = useState<WorkspaceGitInfo>()
  const [branchDraft, setBranchDraft] = useState('')
  const [appliedDefaultFor, setAppliedDefaultFor] = useState('')

  useEffect(() => {
    if (!workspace) {
      setInfo(undefined)
      return
    }
    const controller = new AbortController()
    api.workspaceGit(workspace, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setInfo(result)
      })
      .catch(() => {
        if (!controller.signal.aborted) setInfo(undefined)
      })
    return () => controller.abort()
  }, [workspace])

  useEffect(() => {
    const key = `${workspace}:${defaultNew ? 'new' : 'off'}`
    if (!info?.isGitRepo) {
      if (value.mode !== 'main') onChange({ mode: 'main' })
      return
    }
    if (appliedDefaultFor !== key) {
      setAppliedDefaultFor(key)
      if (defaultNew && value.mode === 'main') {
        onChange({ mode: 'new', ...(branchDraft.trim() ? { branch: branchDraft.trim() } : {}) })
      } else if (!defaultNew && value.mode === 'new' && !branchDraft.trim()) {
        onChange({ mode: 'main' })
      }
    }
  }, [info, workspace, defaultNew, appliedDefaultFor, value.mode, branchDraft, onChange])

  if (!info?.isGitRepo) return null

  const linkedWorktrees = info.worktrees.filter(item => !item.isMain && !item.bare && !item.prunable)
  const selectedValue = value.mode === 'existing' ? `existing:${value.path}` : value.mode

  const groups = [
    {
      options: [
        { value: 'main', label: t('git.pickerMain') },
        { value: 'new', label: t('git.pickerNew') },
      ],
    },
    ...(linkedWorktrees.length > 0
      ? [{
          label: t('git.pickerExistingGroup'),
          options: linkedWorktrees.map(item => {
            const name = item.branch || item.path.split('/').pop() || item.path
            const suffix = item.sessionIds?.length ? ` (${t('git.pickerInUse')})` : ''
            return { value: `existing:${item.path}`, label: `${name}${suffix}` }
          }),
        }]
      : []),
  ]

  return <div className="worktree-picker-group">
    <SelectMenu
      className="worktree-picker"
      ariaLabel={t('git.pickerAria')}
      icon={<GitBranch size={15} aria-hidden="true" />}
      value={selectedValue}
      disabled={disabled}
      groups={groups}
      onSelect={next => {
        if (next === 'main') {
          onChange({ mode: 'main' })
        } else if (next === 'new') {
          onChange({ mode: 'new', ...(branchDraft.trim() ? { branch: branchDraft.trim() } : {}) })
        } else if (next.startsWith('existing:')) {
          onChange({ mode: 'existing', path: next.slice('existing:'.length) })
        }
      }}
    />
    {value.mode === 'new' && (
      <input
        className="input input-sm worktree-branch-input"
        type="text"
        maxLength={120}
        disabled={disabled}
        aria-label={t('git.pickerBranchAria')}
        placeholder={t('git.pickerBranchPlaceholder')}
        value={branchDraft}
        onChange={event => {
          const next = event.target.value
          setBranchDraft(next)
          onChange({ mode: 'new', ...(next.trim() ? { branch: next.trim() } : {}) })
        }}
      />
    )}
  </div>
}

export type TopbarGitBadgeProps = {
  session: Session
  onOpenGit: () => void
}

export function TopbarGitBadge({ session, onOpenGit }: TopbarGitBadgeProps) {
  const { t } = useI18n()
  if (!session.worktree) return null
  const invalid = session.worktreeStatus && session.worktreeStatus !== 'ok'
  const label = session.worktree.branch
  const title = invalid
    ? t('git.topbarWorktreeWarning', { branch: label })
    : t('git.topbarWorktreeTitle', { branch: label })
  return <button
    type="button"
    className="btn btn-ghost topbar-meta topbar-git"
    data-invalid={invalid ? 'true' : undefined}
    title={title}
    aria-label={title}
    onClick={onOpenGit}
  >
    {invalid ? <AlertTriangle size={14} aria-hidden="true" /> : <GitBranch size={14} aria-hidden="true" />}
    <span>{label}</span>
  </button>
}

export type GitPanelProps = {
  sessionId: number
  revision: string
  initialStatus?: SessionGitStatus
  onWorktreeChanged?: () => void
}

export function GitPanel({ sessionId, revision, initialStatus, onWorktreeChanged }: GitPanelProps) {
  const { t } = useI18n()
  const [status, setStatus] = useState<SessionGitStatus | undefined>(initialStatus)
  const [loading, setLoading] = useState(!initialStatus)
  const [error, setError] = useState('')
  const [pushing, setPushing] = useState(false)
  const [confirmPushMain, setConfirmPushMain] = useState(false)
  const [pushNotice, setPushNotice] = useState('')
  const [removing, setRemoving] = useState(false)
  const [dirtyRemoval, setDirtyRemoval] = useState<WorktreeRemovalResult>()
  const [removeNotice, setRemoveNotice] = useState('')
  const clipboard = useClipboardFeedback()

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    try {
      const next = await api.sessionGit(sessionId, signal)
      if (!signal?.aborted) {
        setStatus(next)
        setError('')
      }
    } catch (cause) {
      if (!signal?.aborted) setError(errorText(cause))
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [sessionId])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load, revision])

  async function handlePush(allowMain = false) {
    if (!status?.branch) return
    if ((status.branch === 'main' || status.branch === 'master') && !allowMain && !confirmPushMain) {
      setConfirmPushMain(true)
      setPushNotice('')
      setError('')
      return
    }
    setPushing(true)
    setError('')
    setPushNotice('')
    setConfirmPushMain(false)
    try {
      const result = await api.pushSessionGit(sessionId, allowMain || status.branch === 'main' || status.branch === 'master')
      setPushNotice(t('git.pushSuccess', { branch: result.branch, remote: result.remote }))
      await load()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setPushing(false)
    }
  }

  async function handleRemoveWorktree(force = false) {
    setRemoving(true)
    setError('')
    setRemoveNotice('')
    try {
      const result = await api.removeSessionWorktree(sessionId, force)
      if (!result.removed && result.dirty) {
        setDirtyRemoval(result)
      } else if (result.removed) {
        setDirtyRemoval(undefined)
        setRemoveNotice(t('git.worktreeRemoved'))
        await load()
        onWorktreeChanged?.()
      } else {
        setError(result.message)
      }
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setRemoving(false)
    }
  }

  if (loading && !status) {
    return <div className="chat-files-body"><p className="control-muted" role="status">{t('git.loading')}</p></div>
  }

  if (!status?.isGitRepo) {
    return <div className="chat-files-body">
      {error && <p role="alert">{error}</p>}
      <p className="control-muted">{t('git.notRepo')}</p>
    </div>
  }

  const modeLabel = status.mode === 'managed'
    ? t('git.modeManaged')
    : status.mode === 'existing'
      ? t('git.modeExisting')
      : t('git.modeMain')

  const isInvalid = status.status !== 'ok'

  return <div className="chat-files-body git-panel">
    {isInvalid && (
      <div className="git-alert" role="alert">
        <AlertTriangle size={15} aria-hidden="true" />
        <div>
          <strong>{t('git.worktreeMissingBanner')}</strong>
          {status.statusDetail && <p className="control-muted">{status.statusDetail}</p>}
        </div>
      </div>
    )}

    <section className="git-card">
      <div className="git-card-head">
        <span className="git-mode-pill" data-mode={status.mode}>{modeLabel}</span>
        <button
          type="button"
          className="btn btn-ghost icon-button btn-xs"
          aria-label={t('git.refresh')}
          title={t('git.refresh')}
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw size={14} className={loading ? 'spin' : undefined} aria-hidden="true" />
        </button>
      </div>

      <dl className="git-meta-list">
        {status.branch && (
          <div className="git-meta-row">
            <dt>{t('git.branch')}</dt>
            <dd className="git-branch-value">
              <GitBranch size={13} aria-hidden="true" />
              <code>{status.branch}</code>
              {status.headSha && <span className="git-sha">{status.headSha}</span>}
              {(status.ahead !== undefined || status.behind !== undefined) && (
                <span className="git-sync-badge">
                  {t('git.aheadBehind', { ahead: status.ahead ?? 0, behind: status.behind ?? 0 })}
                </span>
              )}
            </dd>
          </div>
        )}
        {status.baseBranch && (
          <div className="git-meta-row">
            <dt>{t('git.baseBranch')}</dt>
            <dd><code>{status.baseBranch}</code></dd>
          </div>
        )}
        {status.upstream && (
          <div className="git-meta-row">
            <dt>{t('git.upstream')}</dt>
            <dd><code>{status.upstream}</code></dd>
          </div>
        )}
        {status.path && (
          <div className="git-meta-row git-path-row">
            <dt>{t('git.path')}</dt>
            <dd>
              <code className="git-path-code" title={status.path}>{status.path}</code>
              <button
                type="button"
                className="btn btn-ghost icon-button btn-xs"
                aria-label={clipboard.status === 'copied' ? t('git.copiedPath') : t('git.copyPath')}
                title={clipboard.status === 'copied' ? t('git.copiedPath') : t('git.copyPath')}
                onClick={() => void clipboard.copy(status.path ?? '')}
              >
                {clipboard.status === 'copied' ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
              </button>
            </dd>
          </div>
        )}
      </dl>

      {!isInvalid && (
        <div className="git-status-line" data-clean={status.clean ? 'true' : 'false'}>
          <span className="git-status-dot" aria-hidden="true" />
          <span>
            {status.clean
              ? t('git.statusClean')
              : t('git.statusDirty', { count: status.uncommittedCount ?? 0 })}
          </span>
        </div>
      )}
    </section>

    {!isInvalid && (status.canPush || status.canRemoveWorktree) && (
      <div className="git-actions">
        {status.canPush && (
          <button
            type="button"
            className={confirmPushMain ? 'btn btn-warning btn-sm' : 'btn btn-primary btn-sm'}
            disabled={pushing || removing}
            onClick={() => void handlePush(confirmPushMain)}
          >
            <Upload size={14} aria-hidden="true" />
            {pushing
              ? t('git.pushing')
              : confirmPushMain && status.branch
                ? t('git.pushMainConfirm', { branch: status.branch })
                : t('git.pushButton')}
          </button>
        )}
        {status.canRemoveWorktree && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={removing || pushing}
            onClick={() => void handleRemoveWorktree(false)}
          >
            <Trash2 size={14} aria-hidden="true" />
            {removing ? t('git.removingWorktree') : t('git.removeWorktree')}
          </button>
        )}
      </div>
    )}

    {dirtyRemoval && (
      <div className="git-alert" role="alert">
        <AlertTriangle size={15} aria-hidden="true" />
        <div className="git-dirty-confirm">
          <p>{dirtyRemoval.message}</p>
          <button
            type="button"
            className="btn btn-error btn-xs"
            disabled={removing}
            onClick={() => void handleRemoveWorktree(true)}
          >
            {t('git.forceRemoveWorktree')}
          </button>
        </div>
      </div>
    )}

    {pushNotice && <p className="git-notice" role="status">{pushNotice}</p>}
    {removeNotice && <p className="git-notice" role="status">{removeNotice}</p>}
    {error && <p className="git-error" role="alert">{error}</p>}

    {!isInvalid && Boolean(status.changedFiles?.length) && (
      <section className="git-section">
        <h3>{t('git.changedFiles')} <span className="chat-files-count">{status.uncommittedCount}</span></h3>
        <ul className="git-file-list">
          {status.changedFiles!.map(file => (
            <li key={`${file.status}:${file.path}`} className="git-file-item">
              <span className="git-file-code" data-code={file.status}>{file.status}</span>
              <span className="git-file-path" title={file.path}>{file.path}</span>
            </li>
          ))}
        </ul>
      </section>
    )}

    {!isInvalid && (
      <section className="git-section">
        <h3>{t('git.recentCommits')}</h3>
        {status.recentCommits?.length ? (
          <ul className="git-commit-list">
            {status.recentCommits.slice(0, 3).map(commit => (
              <li key={commit.sha} className="git-commit-item">
                <GitCommitHorizontal size={13} aria-hidden="true" />
                <code>{commit.sha}</code>
                <span className="git-commit-subject" title={commit.subject}>{commit.subject}</span>
                {commit.authorDate && <span className="git-commit-date">{commit.authorDate}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="control-muted">{t('git.noCommits')}</p>
        )}
      </section>
    )}
  </div>
}
