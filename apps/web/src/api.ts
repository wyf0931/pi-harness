import type { BusyInputMode, ChatFile, ChatFilePreview, ChatUpload, CommandCatalog, CommandSave, CustomCommand, CommandExecution, CommandInfo, CreateSessionWorktreeInput, FileRevealTarget, GuardrailPolicy, KeepAwakeSettings, Message, NotificationSettings, SessionBranchSendInput, SessionModelChoice, QueueAction, ReplyFeedback, ReplyFeedbackUpdate, RetryPolicy, SandboxPolicy, SandboxScopeOverride, SandboxSettingsResponse, SandboxTestResult, Session, SessionGitPushResult, SessionGitStatus, SessionPin, SessionPinUpdate, SessionRename, Settings, TeamBudget, TelemetrySettings, TelemetrySettingsInput, ToolApprovalDecisionInput, ToolApprovalDecisionResult, TracePage, TurnLimits, UserQuestionReplyInput, UserQuestionReplyResult, WorkspaceFileList, WorkspaceFilePreview, WorkspaceGitInfo, WorkspaceTreeResponse, WorktreeRemovalResult } from '../../../packages/protocol/index.ts'

export async function request<T>(path: string, body?: object, signal?: AbortSignal, init?: RequestInit): Promise<T> {
  const response = await fetch('/api' + path, body === undefined ? { signal, ...init } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal, ...init,
  })
  const result = await response.json().catch(() => undefined)
  if (!response.ok) {
    if (typeof result?.error === 'string') throw new Error(result.error)
    if (response.status === 404) throw new Error('This action is unavailable on the local Host. Restart the Host and try again.')
    throw new Error(`The local Host returned HTTP ${response.status}.`)
  }
  if (result === undefined) throw new Error('The local Host returned an unreadable response.')
  return result
}

export const api = {
  commands: (workspace: string, session?: number) => request<CommandInfo[]>(session === undefined
    ? '/commands?' + new URLSearchParams({ workspace }) : `/sessions/${session}/commands`),
  commandCatalog: (workspace: string) => request<CommandCatalog>('/commands/catalog?' + new URLSearchParams({ workspace })),
  saveCommand: (body: CommandSave) => request<CustomCommand>('/commands/save', body),
  deleteCommand: (name: string) => request<{ deleted: boolean }>('/commands/delete', { name }),
  runCommand: (command: CommandExecution, sessionId: number) =>
    request<{ accepted: boolean }>('/commands/run', { ...command, sessionId }),
  setBusyEnter: (mode: BusyInputMode) => request<{ mode: BusyInputMode }>('/settings/busy-enter', { mode }),
  setTurnLimits: (limits: TurnLimits) => request<TurnLimits>('/settings/turn-limits', limits),
  setRetryPolicy: (policy: RetryPolicy) => request<RetryPolicy>('/settings/retry-policy', policy),
  setGuardrailPolicy: (policy: GuardrailPolicy) => request<GuardrailPolicy>('/settings/guardrail-policy', policy),
  sandboxSettings: () => request<SandboxSettingsResponse>('/settings/sandbox'),
  setSandboxSettings: (policy: SandboxPolicy) => request<SandboxSettingsResponse>('/settings/sandbox', policy),
  setWorkspaceSandboxOverride: (workspaceId: string, override: SandboxScopeOverride | null) =>
    request<SandboxSettingsResponse>(`/settings/sandbox/workspace/${encodeURIComponent(workspaceId)}`, { override }),
  setProfileSandboxOverride: (profileId: string, override: SandboxScopeOverride | null) =>
    request<SandboxSettingsResponse>(`/settings/sandbox/profile/${encodeURIComponent(profileId)}`, { override }),
  testSandbox: (policy?: SandboxPolicy) => request<SandboxTestResult>('/settings/sandbox/test', policy ?? {}),
  setTelemetry: (telemetry: TelemetrySettingsInput) => request<TelemetrySettings>('/settings/telemetry', telemetry),
  notificationSettings: () => request<NotificationSettings>('/settings/notifications'),
  setNotificationSettings: (settings: NotificationSettings) => request<NotificationSettings>('/settings/notifications', settings),
  keepAwakeSettings: () => request<KeepAwakeSettings>('/settings/keep-awake'),
  setKeepAwakeSettings: (settings: KeepAwakeSettings) => request<KeepAwakeSettings>('/settings/keep-awake', settings),
  settings: () => request<Settings>('/settings'),
  workspaceGit: (workspaceId: string, signal?: AbortSignal) =>
    request<WorkspaceGitInfo>(`/workspaces/${encodeURIComponent(workspaceId)}/git`, undefined, signal),
  workspaceFiles: (workspaceId: string, q = '', limit = 20, signal?: AbortSignal) => {
    const query = new URLSearchParams()
    if (q) query.set('q', q)
    if (limit) query.set('limit', String(limit))
    const suffix = query.toString()
    return request<WorkspaceFileList>(`/workspaces/${encodeURIComponent(workspaceId)}/files${suffix ? '?' + suffix : ''}`, undefined, signal)
  },
  workspaceTree: (workspaceId: string, path = '', signal?: AbortSignal) => {
    const query = new URLSearchParams()
    if (path) query.set('path', path)
    const suffix = query.toString()
    return request<WorkspaceTreeResponse>(`/workspaces/${encodeURIComponent(workspaceId)}/tree${suffix ? '?' + suffix : ''}`, undefined, signal)
  },
  workspaceFilePreview: (workspaceId: string, path: string, signal?: AbortSignal) =>
    request<WorkspaceFilePreview>(`/workspaces/${encodeURIComponent(workspaceId)}/file-preview?${new URLSearchParams({ path })}`, undefined, signal),
  workspaceFileLocation: (workspaceId: string, path: string) =>
    request<FileRevealTarget>(`/workspaces/${encodeURIComponent(workspaceId)}/location?${new URLSearchParams({ path })}`),
  sessions: () => request<Session[]>('/sessions'),
  create: (workspace: string, model?: SessionModelChoice, profile?: string, team?: string, worktree?: CreateSessionWorktreeInput, stageRouting?: { enabled: boolean }, teamBudget?: TeamBudget | null) =>
    request<Session>('/sessions', { workspace, model, profile, team, ...(team && teamBudget !== undefined ? { teamBudget } : {}), ...(worktree ? { worktree } : {}), ...(stageRouting ? { stageRouting } : {}) }),
  deleteSession: (id: number, options?: { removeWorktree?: boolean; forceRemoveWorktree?: boolean }) =>
    request<{ deleted: boolean; worktree?: WorktreeRemovalResult }>(`/sessions/${id}/delete`, options ?? {}),
  sessionGit: (id: number, signal?: AbortSignal) => request<SessionGitStatus>(`/sessions/${id}/git`, undefined, signal),
  pushSessionGit: (id: number, allowMain?: boolean) =>
    request<SessionGitPushResult>(`/sessions/${id}/git/push`, allowMain ? { allowMain: true } : {}),
  removeSessionWorktree: (id: number, force?: boolean) =>
    request<WorktreeRemovalResult>(`/sessions/${id}/worktree/remove`, force ? { force: true } : {}),
  setPinned: (id: number, body: SessionPinUpdate) => request<SessionPin>(`/sessions/${id}/pin`, body),
  renameSession: (id: number, body: SessionRename) => request<Session>(`/sessions/${id}/rename`, body),
  forkSession: (id: number, messageId: string) => request<Session>(`/sessions/${id}/fork`, { messageId }),
  branchAndSend: (id: number, body: SessionBranchSendInput) => request<Session>(`/sessions/${id}/branch-send`, body),
  feedback: (id: number, messageId: string, body?: ReplyFeedbackUpdate) =>
    request<{ feedback: ReplyFeedback | null }>(`/sessions/${id}/messages/${encodeURIComponent(messageId)}/feedback`, body),
  setModel: (id: number, choice: SessionModelChoice) => request<Session>(`/sessions/${id}/model`, choice),
  setStageRouting: (id: number, enabled: boolean) => request<Session>(`/sessions/${id}/stage-routing`, { enabled }),
  setTeamBudget: (id: number, budget: TeamBudget | null) => request<Session>(`/sessions/${id}/team-budget`, { budget }),
  send: (id: number, text: string, requestId: string, whenBusy?: BusyInputMode, files?: ChatUpload[]) =>
    request(`/sessions/${id}/messages`, { text, requestId, whenBusy, files }),
  chatFiles: (id: number, signal?: AbortSignal) => request<ChatFile[]>(`/sessions/${id}/files`, undefined, signal),
  chatFile: (id: number, file: string, signal?: AbortSignal) =>
    request<ChatFilePreview>(`/sessions/${id}/files/${file}`, undefined, signal),
  chatFileDownload: (id: number, file: string) => `/api/sessions/${id}/files/${file}/download`,
  chatFileLocation: (id: number, file: string) => request<FileRevealTarget>(`/sessions/${id}/files/${file}/location`),
  changeQueuedInput: (session: number, item: number, update: QueueAction) =>
    request<{ updated: boolean }>('/sessions/' + session + '/inbox/' + item, update),
  stop: (id: number) => request(`/sessions/${id}/stop`, {}),
  replyUserQuestion: (id: number, questionId: string, body: UserQuestionReplyInput) =>
    request<UserQuestionReplyResult>(`/sessions/${id}/questions/${encodeURIComponent(questionId)}/reply`, body),
  decideToolApproval: (id: number, approvalId: string, body: ToolApprovalDecisionInput) =>
    request<ToolApprovalDecisionResult>(`/sessions/${id}/approvals/${encodeURIComponent(approvalId)}`, body),
  history: (id: number, before: number) => request<{ messages: Message[]; before?: number }>(`/sessions/${id}/history?before=${before}`),
  trace: (id: number, run?: string, before?: string) => {
    const query = new URLSearchParams()
    if (run) query.set('run', run)
    if (before) query.set('before', before)
    return request<TracePage>(`/sessions/${id}/trace?${query}`)
  },
  traceExportUrl: (id: number, run?: string, format: 'jsonl' | 'json' = 'jsonl') => {
    const query = new URLSearchParams({ format })
    if (run) query.set('run', run)
    return `/api/sessions/${id}/trace/export?${query.toString()}`
  },
  sessionEvents: () => new EventSource('/api/sessions/events'),
  notificationEvents: () => new EventSource('/api/notifications/events'),
  events: (id: number) => new EventSource(`/api/sessions/${id}/events`),
}
