export type Workspace = { id: string; label: string }
export type WorkspaceFolderSelection = { path: string; label: string }
export type WorkspaceRename = { label: string }
export type WorkspaceRemoval = { defaultWorkspace: Workspace }
export type BusyInputMode = 'steer' | 'followUp'
export type TurnLimits = { chat: number | null; team: number | null }
export type RetryPolicy = {
  enabled: boolean
  maxRetries: number
  baseDelayMs: number
  maxDelayMs: number
  requestTimeoutMs: number | null
}
export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  enabled: true,
  maxRetries: 10,
  baseDelayMs: 2_000,
  maxDelayMs: 60_000,
  requestTimeoutMs: 180_000,
}
export type LiveRetry = {
  attempt: number
  maxRetries: number
  at: number
  error?: string
}
export type GuardrailMode = 'autonomous' | 'audit' | 'strict'
export const TOOL_APPROVAL_MODES = ['off', 'destructive', 'side-effects'] as const
export type ToolApprovalMode = typeof TOOL_APPROVAL_MODES[number]
export const DEFAULT_TOOL_APPROVAL_MODE: ToolApprovalMode = 'off'
export type GuardrailStage = 'tool_input' | 'tool_output' | 'loop' | 'output'
export type GuardrailAction = 'audit' | 'redact' | 'steer' | 'block' | 'tripwire'
export type GuardrailSeverity = 'info' | 'warn' | 'high'
export type GuardrailPolicy = {
  mode: GuardrailMode
  toolApprovalMode?: ToolApprovalMode
  doomLoopSteerThreshold: number
  doomLoopTerminateThreshold: number
  maxOutputSelfHeals: number
  disabledRules: string[]
}
export const DEFAULT_GUARDRAIL_POLICY: GuardrailPolicy = {
  mode: 'autonomous',
  toolApprovalMode: DEFAULT_TOOL_APPROVAL_MODE,
  doomLoopSteerThreshold: 3,
  doomLoopTerminateThreshold: 5,
  maxOutputSelfHeals: 1,
  disabledRules: [],
}
export const SANDBOX_BACKENDS = ['auto', 'macos-seatbelt', 'linux-bwrap'] as const
export type SandboxBackendId = typeof SANDBOX_BACKENDS[number]
export type ResolvedSandboxBackendId = Exclude<SandboxBackendId, 'auto'>
export const SANDBOX_FILESYSTEM_MODES = ['workspace-write', 'workspace-strict'] as const
export type SandboxFilesystemMode = typeof SANDBOX_FILESYSTEM_MODES[number]
export const SANDBOX_NETWORK_MODES = ['off', 'on'] as const
export type SandboxNetworkMode = typeof SANDBOX_NETWORK_MODES[number]
export const SANDBOX_GIT_CREDENTIALS_MODES = ['off', 'ssh-agent', 'host'] as const
export type SandboxGitCredentialsMode = typeof SANDBOX_GIT_CREDENTIALS_MODES[number]
export type SandboxScopeOverride = {
  enabled?: boolean
  filesystemMode?: SandboxFilesystemMode
  networkMode?: SandboxNetworkMode
  gitCredentials?: SandboxGitCredentialsMode
  extraReadPaths?: string[]
  extraWritePaths?: string[]
}
export type SandboxPolicy = {
  enabled: boolean
  backend: SandboxBackendId
  filesystemMode: SandboxFilesystemMode
  networkMode: SandboxNetworkMode
  gitCredentials: SandboxGitCredentialsMode
  extraReadPaths: string[]
  extraWritePaths: string[]
  sanitizeEnv: boolean
  workspaceOverrides: Record<string, SandboxScopeOverride>
  profileOverrides: Record<string, SandboxScopeOverride>
}
export const DEFAULT_SANDBOX_POLICY: SandboxPolicy = {
  enabled: false,
  backend: 'auto',
  filesystemMode: 'workspace-write',
  networkMode: 'off',
  gitCredentials: 'off',
  extraReadPaths: [],
  extraWritePaths: [],
  sanitizeEnv: true,
  workspaceOverrides: {},
  profileOverrides: {},
}
export type SandboxSshAgentStatus = {
  available: boolean
  identities: number
  detail: string
}
export type SandboxBackendStatus = {
  id: ResolvedSandboxBackendId
  name: string
  platform: string
  available: boolean
  detail: string
}
export type SandboxStatus = {
  platform: string
  activeBackend: ResolvedSandboxBackendId | null
  available: boolean
  detail: string
  backends: SandboxBackendStatus[]
  sshAgent?: SandboxSshAgentStatus
}
export type SandboxSettingsResponse = {
  policy: SandboxPolicy
  status: SandboxStatus
}
export type SandboxTestCheck = {
  name: string
  passed: boolean
  detail: string
}
export type SandboxTestResult = {
  ok: boolean
  backend: ResolvedSandboxBackendId | null
  detail: string
  checks: SandboxTestCheck[]
}
export type TelemetrySettings = {
  otlpEnabled: boolean
  otlpEndpoint: string
  serviceName: string
  hasHeaders: boolean
}
export type TelemetrySettingsInput = {
  otlpEnabled: boolean
  otlpEndpoint: string
  serviceName: string
  headers?: Record<string, string> | null
}
export const DEFAULT_TELEMETRY_SETTINGS: TelemetrySettings = {
  otlpEnabled: false,
  otlpEndpoint: '',
  serviceName: 'ohmyagent',
  hasHeaders: false,
}
export type NotificationCategory = 'taskCompletion' | 'needsAttention' | 'automation'

export type NotificationSettings = {
  enabled: boolean
  taskCompletion: boolean
  needsAttention: boolean
  automation: boolean
  notifyWhenForeground: boolean
  sound: boolean
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  taskCompletion: true,
  needsAttention: true,
  automation: true,
  notifyWhenForeground: false,
  sound: true,
}

export type DesktopNotificationEventKind =
  | 'chat_succeeded'
  | 'chat_failed'
  | 'chat_stopped'
  | 'chat_interrupted'
  | 'chat_turn_limit'
  | 'team_succeeded'
  | 'team_failed'
  | 'team_stopped'
  | 'team_interrupted'
  | 'team_turn_limit'
  | 'approval_pending'
  | 'question_pending'
  | 'automation_succeeded'
  | 'automation_failed'
  | 'automation_interrupted'

export type DesktopNotificationEvent = {
  id: string
  dedupeKey: string
  kind: DesktopNotificationEventKind
  category: NotificationCategory
  createdAt: number
  title?: string
  summary?: string
  sessionId?: number
  automationId?: string
  automationRunId?: string
  traceRunId?: string
  targetPage?: 'automations'
  durationMs?: number
  isTeam?: boolean
  reason?: string
}

export type NotificationPermissionState =
  | 'notDetermined'
  | 'authorized'
  | 'denied'
  | 'provisional'
  | 'timeout'
  | 'unsupported'

export type KeepAwakeSettings = {
  enabled: boolean
}

export const DEFAULT_KEEP_AWAKE_SETTINGS: KeepAwakeSettings = {
  enabled: false,
}

export type Settings = {
  configured: boolean
  model: string
  modelChoice: ModelChoice
  thinkingLevel?: ThinkingLevel
  coding: boolean
  workspaces: Workspace[]
  defaultWorkspace: string
  canChooseWorkspaceFolder: boolean
  busyEnter: BusyInputMode
  turnLimits: TurnLimits
  retryPolicy: RetryPolicy
  guardrailPolicy: GuardrailPolicy
  sandboxPolicy: SandboxPolicy
  sandboxStatus: SandboxStatus
  telemetry: TelemetrySettings
  notifications: NotificationSettings
  keepAwake: KeepAwakeSettings
  hostPlatform: string
  stageRouting: StageRoutingSettings
}
export const PROFILE_WORKTREE_DEFAULTS = ['off', 'new'] as const
export type ProfileWorktreeDefault = typeof PROFILE_WORKTREE_DEFAULTS[number]
export type SessionWorktreeMode = 'managed' | 'existing'
export type SessionWorktreeStatus = 'ok' | 'missing' | 'invalid'
export type SessionWorktree = {
  mode: SessionWorktreeMode
  repoRoot: string
  path: string
  branch: string
  baseBranch?: string
  createdAt: number
}
export type CreateSessionWorktreeInput =
  | { mode: 'main' }
  | { mode: 'new'; branch?: string; baseBranch?: string }
  | { mode: 'existing'; path: string }
export type GitWorktreeEntry = {
  path: string
  branch?: string
  head?: string
  detached?: boolean
  bare?: boolean
  isMain: boolean
  locked?: boolean
  prunable?: boolean
  sessionIds?: number[]
}
export type WorkspaceGitInfo = {
  isGitRepo: boolean
  repoRoot?: string
  currentBranch?: string
  branches: string[]
  worktrees: GitWorktreeEntry[]
}
export type GitChangedFile = {
  path: string
  status: string
}
export type GitCommitSummary = {
  sha: string
  subject: string
  authorDate?: string
}
export type SessionGitStatus = {
  isGitRepo: boolean
  mode: 'main' | SessionWorktreeMode
  status: SessionWorktreeStatus
  statusDetail?: string
  repoRoot?: string
  path?: string
  branch?: string
  baseBranch?: string
  detached?: boolean
  headSha?: string
  upstream?: string
  ahead?: number
  behind?: number
  clean?: boolean
  uncommittedCount?: number
  untrackedCount?: number
  changedFiles?: GitChangedFile[]
  recentCommits?: GitCommitSummary[]
  canPush?: boolean
  canRemoveWorktree?: boolean
}
export type SessionGitPushResult = {
  ok: boolean
  branch: string
  remote: string
  output: string
}
export type WorktreeRemovalResult = {
  removed: boolean
  dirty?: boolean
  uncommittedCount?: number
  unpushedCount?: number
  path?: string
  message: string
}
export type SessionForkSource = {
  sessionId: number
  title: string
  atEntryId: number
  messageId: string
  forkedAt: number
}
export type SessionForkInput = { messageId: string }
export type SessionBranchSendInput = {
  beforeMessageId: string
  text: string
  requestId: string
  preserveFiles?: boolean
}
export type WorkspaceFileList = { files: string[] }
export type WorkspaceTreeEntry = {
  name: string
  path: string
  kind: 'dir' | 'file'
  size?: number
}
export type WorkspaceTreeResponse = {
  path: string
  entries: WorkspaceTreeEntry[]
}
export type WorkspaceFilePreviewFormat = 'markdown' | 'html' | 'svg' | 'text'
export type WorkspaceFilePreview = {
  path: string
  name: string
  size: number
  binary: boolean
  truncated: boolean
  content?: string
  format: WorkspaceFilePreviewFormat
}
export type Session = {
  team?: ProfileRef
  teamBudget?: TeamBudget
  profile?: ProfileRef
  id: number
  title: string
  workspace: string
  originalWorkspace?: Workspace
  worktree?: SessionWorktree
  worktreeStatus?: SessionWorktreeStatus
  model?: string
  modelChoice?: ModelChoice
  thinkingLevel?: ThinkingLevel
  stageRouting?: SessionStageRouting
  forkedFrom?: SessionForkSource
  demo?: boolean
  pinnedAt?: number
  busy?: boolean
}
export type SessionActivity = { running: number[]; waiting?: number[] }
export type DesktopActivityItemKind = 'session' | 'queue' | 'approval' | 'question' | 'automation' | 'delegation' | 'eval'
export type DesktopActivityItem = {
  kind: DesktopActivityItemKind
  label: string
  sessionId?: number
}
export type DesktopActivity = {
  busy: boolean
  runningSessions: number
  queuedInputs: number
  pendingApprovals: number
  pendingQuestions: number
  runningAutomations: number
  runningDelegations: number
  runningEvals: number
  total: number
  items: DesktopActivityItem[]
}
export type ToolMessageDelegation = {
  agent: string
  role?: string
  taskSummary?: string
  resultSummary?: string
  conversationId?: number
  external?: true
  engineId?: ExternalEngineId
  externalSessionId?: string
}
export type ToolMessage = {
  id: string
  kind: 'tool'
  name: string
  status: 'queued' | 'running' | 'waiting' | 'done' | 'error' | 'stopped' | 'unknown'
  summary?: string
  callId?: string
  resultOnly?: true
  artifactId?: number
  input?: string
  text: string
  delegation?: ToolMessageDelegation
}
/**
 * Token usage for one reply turn or a whole conversation.
 * `input` is uncached input (Pi AI excludes cache reads and writes from it);
 * `totalTokens = input + cacheRead + cacheWrite + output`.
 */
export type ReplyUsage = {
  provider: string
  model: string
  totalTokens: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** Cache hit rate over all prompt input tokens; undefined when no input was reported. */
export function usageCacheHitRate(usage: Pick<ReplyUsage, 'input' | 'cacheRead' | 'cacheWrite'>): number | undefined {
  const input = Number.isFinite(usage.input) ? Math.max(0, usage.input) : 0
  const cacheRead = Number.isFinite(usage.cacheRead) ? Math.max(0, usage.cacheRead) : 0
  const cacheWrite = Number.isFinite(usage.cacheWrite) ? Math.max(0, usage.cacheWrite) : 0
  const totalInput = input + cacheRead + cacheWrite
  return totalInput > 0 ? cacheRead / totalInput : undefined
}
export type ReplyVote = 'up' | 'down'
export type ReplyFeedback = { sessionId: number; messageId: string; vote: ReplyVote; timestamp: number }
export type ReplyFeedbackUpdate = { vote: ReplyVote | null }
export type SessionPinUpdate = { pinned: boolean }
export type SessionPin = { pinnedAt?: number }
export type SessionRename = { title: string }
export type AssistantMessage = { id: string; kind: 'assistant'; text: string; createdAt: number; endedAt?: number; interrupted?: true; final?: boolean; usage?: ReplyUsage }
export type StageMessage = {
  id: string
  kind: 'stage'
  stage: StageRole
  action: StageAction
  provider: string
  model: string
  modelId: string
  summary: string
  reason?: string
  plan?: StagePlan
  createdAt?: number
}
export const USER_QUESTION_TYPES = ['single_select', 'multi_select', 'text', 'confirm'] as const
export type UserQuestionType = typeof USER_QUESTION_TYPES[number]
export type UserQuestionStatus = 'pending' | 'answered' | 'cancelled' | 'expired'
export type UserQuestionOption = {
  id: string
  label: string
  description?: string
  recommended?: boolean
}
export type UserQuestionItem = {
  id: string
  type: UserQuestionType
  header?: string
  question: string
  description?: string
  required?: boolean
  options?: UserQuestionOption[]
  allowCustom?: boolean
  customPlaceholder?: string
  minSelections?: number
  maxSelections?: number
  multiline?: boolean
  placeholder?: string
  examples?: string[]
  confirmLabel?: string
  rejectLabel?: string
  allowReason?: boolean
  defaultValue?: string | string[] | boolean
}
export type UserQuestionAnswer =
  | { kind: 'single_select'; optionId?: string; label?: string; customText?: string }
  | { kind: 'multi_select'; optionIds: string[]; labels: string[]; customText?: string }
  | { kind: 'text'; text: string }
  | { kind: 'confirm'; confirmed: boolean; reason?: string }
export type UserQuestionMessage = {
  id: string
  kind: 'user-question'
  questionId: string
  callId: string
  title?: string
  description?: string
  questions: UserQuestionItem[]
  status: UserQuestionStatus
  createdAt: number
  respondedAt?: number
  durationMs?: number
  answers?: Record<string, UserQuestionAnswer>
  cancelledReason?: 'user' | 'stopped' | 'expired'
  note?: string
}
export type UserQuestionReplyInput =
  | { action: 'submit'; answers: Record<string, UserQuestionAnswer>; note?: string }
  | { action: 'cancel'; reason?: string }
export type UserQuestionReplyResult = {
  ok: true
  status: 'answered' | 'cancelled'
  questionId: string
}
export type ToolApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled'
export type ToolApprovalMessage = {
  id: string
  kind: 'tool-approval'
  approvalId: string
  callId: string
  toolName: string
  action: string
  workspace: string
  target?: string
  summary: string
  argsPreview: string
  status: ToolApprovalStatus
  createdAt: number
  expiresAt: number
  decidedAt?: number
  decisionNote?: string
}
export type ToolApprovalDecisionInput = {
  action: 'approve' | 'deny'
  note?: string
}
export type ToolApprovalDecisionResult = {
  ok: true
  status: 'approved' | 'denied'
  approvalId: string
}
export type Message = (CommandRun & { id: string; kind: 'command' }) | { id: string; kind: 'generated-image'; artifactId: number; title: string } | ToolMessage | ToolApprovalMessage | UserQuestionMessage | StageMessage | { id: string; kind: 'thinking'; text: string } | TeamArtifact | AssistantMessage | { id: string; kind: 'user'; text: string; createdAt?: number; delivery?: BusyInputMode; files?: string[]; command?: CommandRun }
export type QueuedInput = { id: number; mode: BusyInputMode; text: string; attachments: ({ mime: string } | { name: string })[] }
export type QueueAction = { action: 'edit'; text: string } | { action: 'remove' } | { action: 'send' }
/**
 * Estimated current context occupancy for the conversation's next request.
 * Values are derived on the Host from Pi Durable's active context: the
 * replayed system prompt, the current tool declarations, and conversation
 * messages (excluding system messages). `totalTokens` is the sum of the three
 * grouped estimates. `contextWindow` is omitted when the active model does
 * not declare a positive context window.
 */
export type ContextUsage = {
  totalTokens: number
  contextWindow?: number
  model?: { provider: string; modelId: string }
  systemPrompt: number
  tools: number
  messages: number
}
/**
 * Cumulative statistics for one conversation. `turns` counts user prompts, and
 * `steps` counts model responses plus tool calls (the same main-conversation
 * model/tool steps Trace reports). `modelDurationMs` sums recorded model
 * response durations and `toolDurationMs` sums recorded tool execution
 * durations; either is omitted when the session has such steps but no recorded
 * durations. `ttftMs` is the mean first-token latency across model responses
 * with measured streaming first-token timing, and `tps` is total output tokens
 * divided by total model response duration across responses with both values.
 * Missing measurements are omitted instead of reported as zero.
 */
export type SessionStats = {
  turns: number
  steps: number
  modelDurationMs?: number
  toolDurationMs?: number
  ttftMs?: number
  tps?: number
}
export type TeamProgressArtifact = {
  id: number
  title: string
  source: 'team' | 'text' | 'file' | 'image'
  kind: ArtifactKind
  path?: string
}
export type TeamProgressStep = {
  id: string
  kind: 'model' | 'tool'
  label: string
  preview?: string
  status: 'running' | 'done' | 'failed'
  at?: number
  durationMs?: number
}
export type TeamProgressNode = {
  id: string
  kind: 'member' | 'leader'
  role: string
  profileName: string
  status: 'waiting' | 'running' | 'done' | 'failed' | 'aborted'
  parentId?: string
  depth?: number
  conversationId?: number
  external?: true
  engineId?: ExternalEngineId
  deliverable?: string
  currentTool?: string
  currentActivity?: string
  taskSummary?: string
  resultSummary?: string
  error?: string
  steps?: number
  startedAt?: number
  finishedAt?: number
  lastActivityAt?: number
  usage?: ReplyUsage
  contextUsage?: ContextUsage
  artifacts?: TeamProgressArtifact[]
  recentSteps?: TeamProgressStep[]
}
export type TeamProgress = {
  teamName: string
  mode: AgentTeam['mode']
  status: 'working' | 'finished' | 'failed' | 'aborted'
  traceRunId?: string
  startedAt?: number
  lastActivityAt?: number
  totalTokens?: number
  budget?: TeamBudget
  budgetExceededReason?: string
  nodes: TeamProgressNode[]
}
export type DelegationProgress = {
  status: 'working' | 'finished' | 'failed' | 'aborted'
  traceRunId?: string
  startedAt?: number
  lastActivityAt?: number
  totalTokens?: number
  nodes: TeamProgressNode[]
}
export type Snapshot = {
  queue: QueuedInput[]
  messages: Message[]
  pendingApprovals?: ToolApprovalMessage[]
  usage?: ReplyUsage
  contextUsage?: ContextUsage
  stats?: SessionStats
  stageRouting?: SessionStageRouting
  teamProgress?: TeamProgress
  delegationProgress?: DelegationProgress
  before?: number
  busy: boolean
  partial: string
  thinking?: string
  retry?: LiveRetry
  failure?: { reason: string; detail?: string }
}

export type ModelChoice = { provider: string; modelId: string }
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type ThinkingLevel = typeof THINKING_LEVELS[number]
export type ThinkingLevelMap = Partial<Record<ThinkingLevel, string | null>>
export type SessionModelChoice = ModelChoice & { thinkingLevel?: ThinkingLevel }
export const STAGE_ROLES = ['plan', 'execute', 'verify'] as const
export type StageRole = typeof STAGE_ROLES[number]
export type StageModelChoice = ModelChoice & { thinkingLevel?: ThinkingLevel }
export type StagePlan = { goal: string; steps: string[]; acceptance: string[]; notes?: string }
export type StageModelDefaults = {
  plan?: StageModelChoice
  execute?: StageModelChoice
  verify?: StageModelChoice
  maxReplans: number
}
export type StageRoutingConfig = StageModelDefaults & { enabled: boolean }
export const DEFAULT_STAGE_ROUTING: StageRoutingConfig = { enabled: false, maxReplans: 1 }
export type StageRoutingStatus = 'disabled' | 'unconfigured' | 'unavailable' | 'needs-credentials' | 'ready'
export type StageRoutingOption = ModelChoice & { name: string; providerName: string; thinkingLevels: ThinkingLevel[] }
export type StageRoutingSettings = StageModelDefaults & {
  options: StageRoutingOption[]
}
export type ProfileStageRouting = {
  enabled: boolean
  plan?: StageModelChoice
  execute?: StageModelChoice
  verify?: StageModelChoice | null
  maxReplans?: number
}
export type SessionStageRouting = {
  enabled: boolean
  stage: StageRole
  plan: StageModelChoice
  execute: StageModelChoice
  verify?: StageModelChoice
  maxReplans: number
  replans: number
}
export type StageAction = 'enter' | 'plan' | 'replan' | 'verify' | 'fix' | 'approve'

// Choose the nearest declared level, preferring the lower level on a tie.
export function nearestThinkingLevel(levels: readonly ThinkingLevel[], requested: ThinkingLevel = 'off'): ThinkingLevel {
  const requestedIndex = THINKING_LEVELS.indexOf(requested)
  let best: ThinkingLevel = 'off'
  let nearestDistance = Infinity
  for (const [index, level] of THINKING_LEVELS.entries()) {
    const distance = Math.abs(index - requestedIndex)
    if (levels.includes(level) && distance < nearestDistance) {
      best = level
      nearestDistance = distance
    }
  }
  return best
}
export const CUSTOM_PROVIDER_APIS = ['openai-completions', 'openai-responses', 'anthropic-messages'] as const
export type CustomProviderApi = typeof CUSTOM_PROVIDER_APIS[number]
export const MODEL_INPUT_MODALITIES = ['text', 'image'] as const
export type ModelInputModality = typeof MODEL_INPUT_MODALITIES[number]
export type CustomProviderModel = {
  type?: 'chat' | AuxiliaryModelKind
  id: string
  name: string
  contextWindow: number
  maxTokens: number
  input?: ModelInputModality[]
  thinkingLevelMap?: ThinkingLevelMap
}
export type CustomProviderInput = {
  name: string
  baseUrl: string
  api: CustomProviderApi
  modelsPath?: string
  models: CustomProviderModel[]
  key?: string
  headers?: Record<string, string>
}
export type FetchCustomModelsInput = {
  providerId?: string
  baseUrl: string
  api: CustomProviderApi
  modelsPath?: string
  key?: string
  headers?: Record<string, string>
}
export type FetchedCustomModel = {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
  inferredInput?: ModelInputModality[]
  inferredInputSource?: 'metadata' | 'heuristic'
}
export type FetchCustomModelsResult = {
  endpoint: string
  models: FetchedCustomModel[]
}
export type ProviderField = { id: string; label: string; secret?: boolean }
export type ProviderSummary = {
  id: string
  name: string
  configured: boolean
  enabled: boolean
  custom?: Omit<CustomProviderInput, 'name' | 'key' | 'headers'>
  stored: boolean
  fields: ProviderField[]
  models: { id: string; name: string; contextWindow?: number; input?: ModelInputModality[]; thinkingLevels?: ThinkingLevel[] }[]
}
export const AUXILIARY_MODEL_KINDS = ['image', 'classifier'] as const
export type AuxiliaryModelKind = typeof AUXILIARY_MODEL_KINDS[number]
export type AuxiliaryModelInput = { enabled: boolean; choice?: ModelChoice }
export type AuxiliaryModelSettings = AuxiliaryModelInput & {
  status: 'disabled' | 'unconfigured' | 'unavailable' | 'needs-credentials' | 'ready'
  options: (ModelChoice & { name: string })[]
}
export type ModelSettings = {
  selected: ModelChoice
  providers: ProviderSummary[]
  managedProviders: string[]
  auxiliary: Record<AuxiliaryModelKind, AuxiliaryModelSettings>
  stageRouting: StageRoutingSettings
}
export type WorkspaceDetails = Workspace & { path: string }
export type McpConfig = {
  name: string
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
}
export type McpInput =
  | { transport: 'stdio'; name: string; command: string; args: string[]; env: Record<string, string> }
  | { transport: 'http'; name: string; url: string; headers: Record<string, string> }
export type McpUpdateInput =
  | { transport: 'stdio'; command: string; args: string[]; env?: Record<string, string> }
  | { transport: 'http'; url: string; headers?: Record<string, string> }
export type McpServerDetails =
  | { name: string; transport: 'stdio'; command: string; args: string[]; envKeys: string[] }
  | { name: string; transport: 'http'; url: string; headerKeys: string[] }
export type McpServer = {
  name: string
  source: 'harness' | 'pi'
  scope: 'global'
  transport: 'stdio' | 'http'
  tools: string[]
  issue?: string
}
export type Skill = { id: string; name: string; description: string; source: string; hidden?: boolean }
export type AutomationSchedule =
  | { kind: 'interval'; intervalMinutes: number }
  | { kind: 'daily'; time: string; timezone?: string }
  | { kind: 'cron'; expression: string; timezone?: string }
export type AutomationInput = {
  name: string
  workspace: string
  prompt: string
  intervalMinutes: number
  profileId: string
  schedule?: AutomationSchedule
}
export type Automation = AutomationInput & {
  id: string
  enabled: boolean
  nextAt: number
  lastSession?: number
  lastError?: string
}

export type RunStatus = 'starting' | 'running' | 'succeeded' | 'failed' | 'stopped' | 'interrupted' | 'unknown'
export type RunOutcome = {
  status: RunStatus
  startedAt?: number
  endedAt?: number
  reason?: 'workspace-unavailable' | 'profile-unavailable' | 'dispatch-failed' | 'not-admitted' | 'model-unavailable' | 'model-failed'
    | 'turn-limit' | 'context-reset' | 'runtime-failed' | 'restart' | 'no-answer'
  answerCommitted?: boolean
}
export type AutomationRun = RunOutcome & {
  id: string
  automationId: string
  name: string
  workspace: string
  profileId?: string
  trigger: 'manual' | 'scheduled'
  scheduledFor?: number
  acceptedAt?: number
  sessionId?: number
  sessionAvailable?: boolean
}
export type TraceRun = RunOutcome & {
  number: number
  id: string
  source: 'chat' | 'automation' | 'team'
  acceptedAt?: number
  inputs?: number
}
export type TraceStep = {
  id: string
  kind: 'model' | 'tool' | 'member' | 'handoff' | 'guardrail' | 'stage'
  name: string
  status: 'starting' | 'running' | 'succeeded' | 'failed' | 'stopped' | 'unknown'
  external?: true
  engineId?: ExternalEngineId
  stage?: StageRole
  stageAction?: StageAction
  at?: number
  durationMs?: number
  provider?: string
  totalTokens?: number
  inputTokens?: number
  outputTokens?: number
  seat?: string
  artifactId?: number
  upstream?: string[]
  attempt?: number
  params?: string
  input?: string
  output?: string
  ruleId?: string
  guardrailStage?: GuardrailStage
  guardrailAction?: GuardrailAction
  guardrailSeverity?: GuardrailSeverity
}
export type TraceStageUsage = {
  stage: StageRole
  provider?: string
  model?: string
  steps: number
  totalTokens?: number
  inputTokens?: number
  outputTokens?: number
}
export type TraceMemberSummary = {
  seat: string
  kind: 'leader' | 'member'
  status: TraceStep['status']
  external?: true
  engineId?: ExternalEngineId
  steps: number
  modelSteps: number
  toolSteps: number
  failedSteps: number
  totalTokens?: number
  inputTokens?: number
  outputTokens?: number
  durationMs?: number
  startedAt?: number
  endedAt?: number
  truncated?: boolean
}
export type TracePage = {
  runs: TraceRun[]
  next?: string
  selected?: {
    run: TraceRun
    steps: TraceStep[]
    members?: TraceMemberSummary[]
    totalTokens?: number
    inputTokens?: number
    outputTokens?: number
    stageUsage?: TraceStageUsage[]
    truncated?: boolean
  }
}

export const DEFAULT_PROFILE_TOOLS = [
  'read', 'write', 'edit', 'bash', 'grep', 'find', 'ls',
  'delegate_agent',
  'list_workspace_files', 'list_skills', 'load_skill', 'list_agents', 'publish_artifact', 'ask_user',
  'codemode', 'search_tools', 'list_mcp_servers',
] as const
// Default `Chat`, profiles without explicit `tools`, and New Agent share the 17-tool baseline
// above (files, skills, artifacts, shell + CodeMode, delegation + `ask_user`, and MCP
// discovery/status). Models, Governance, and System (`AGENT_ADMIN_TOOLS`) remain opt-in;
// saved profiles with explicit `tools` keep their exact permissions.
export const NEW_AGENT_DEFAULT_TOOLS = DEFAULT_PROFILE_TOOLS
export const AGENT_ADMIN_TOOLS = ['get_agent', 'create_agent', 'update_agent', 'update_team'] as const
export type AgentAdminTool = typeof AGENT_ADMIN_TOOLS[number]
export const AUTOMATION_READ_TOOLS = [
  'list_automations',
  'list_automation_runs',
  'list_workspaces',
] as const
export const AUTOMATION_WRITE_TOOLS = [
  'create_automation',
  'update_automation',
  'delete_automation',
  'run_automation',
] as const
export const AUTOMATION_TOOLS = [
  ...AUTOMATION_READ_TOOLS,
  ...AUTOMATION_WRITE_TOOLS,
] as const
export type AutomationTool = typeof AUTOMATION_TOOLS[number]
export const PROFILE_TOOLS = [
  ...DEFAULT_PROFILE_TOOLS,
  'get_project_cost_report',
  'inspect_session_trace',
  'list_anomaly_sessions',
  'list_governance_events',
  'publish_governance_briefing',
  'generate_image',
  'classify_text',
  ...AUTOMATION_TOOLS,
  ...AGENT_ADMIN_TOOLS,
] as const
export type ProfileTool = typeof PROFILE_TOOLS[number]

export type SessionAnomalyCategory = 'in_product' | 'platform'
export type SessionAnomalySeverity = 'high' | 'medium' | 'low'
export type SessionAnomaly = {
  code: string
  severity: SessionAnomalySeverity
  category: SessionAnomalyCategory
  summary: string
  evidence?: string
}
export type SessionDiagnosticSlowStep = {
  kind: 'model' | 'tool'
  agent: string
  name: string
  preview?: string
  durationMs: number
  tokens?: number
  failed?: boolean
}
export type SessionDiagnosticAgentSummary = {
  agent: string
  invocations: number
  steps: number
  modelSteps: number
  toolSteps: number
  failedToolSteps: number
  modelDurationMs: number
  toolDurationMs: number
  totalTokens: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cacheHitRate?: number
}
export type SessionDiagnosticFailedTool = {
  agent: string
  name: string
  preview?: string
  error: string
  durationMs?: number
}
export type SessionDiagnosticReport = {
  schemaVersion: 1
  generatedAt: string
  sessionId: number
  title: string
  workspaceId: string
  workspaceLabel: string
  kind: 'chat' | 'team'
  teamName?: string
  profileName?: string
  startedAt?: number
  endedAt?: number
  durationMs: number
  totals: {
    turns: number
    steps: number
    modelSteps: number
    toolSteps: number
    failedToolSteps: number
    delegations: number
    guardrailEvents: number
    abortedRuns: number
    budgetExceededRuns: number
    liveSteers: number
    modelDurationMs: number
    toolDurationMs: number
    totalTokens: number
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    cacheHitRate?: number
  }
  anomalies: SessionAnomaly[]
  topSlowSteps: SessionDiagnosticSlowStep[]
  failedTools?: SessionDiagnosticFailedTool[]
  repetitiveShells: { command: string; count: number; totalDurationMs: number }[]
  byAgent: SessionDiagnosticAgentSummary[]
}
export type AnomalySessionSummary = {
  sessionId: number
  title: string
  workspaceId: string
  workspaceLabel: string
  kind: 'chat' | 'team'
  teamName?: string
  profileName?: string
  severity: SessionAnomalySeverity
  anomalyCodes: string[]
  headline: string
  totalTokens: number
  steps: number
  delegations: number
  durationMs: number
  updatedAt: number
}

export type ProjectCostBucket = {
  turns: number
  steps: number
  modelSteps: number
  toolSteps: number
  modelDurationMs: number
  toolDurationMs: number
  totalTokens: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cacheHitRate?: number
}
export type ProjectCostAgentBreakdown = ProjectCostBucket & {
  agent: string
  invocations: number
}
export type ProjectCostModelBreakdown = ProjectCostBucket & {
  provider: string
  model: string
  calls: number
}
export type ProjectCostSessionBreakdown = ProjectCostBucket & {
  sessionId: number
  title: string
  kind: 'chat' | 'team'
  teamName?: string
  profileName?: string
  delegations: number
  updatedAt?: number
}
export type ProjectCostReport = {
  schemaVersion: 1
  generatedAt: string
  workspaceId: string
  workspaceLabel: string
  scope: 'workspace' | 'session' | 'sessions'
  sessionId?: number
  sessionIds?: number[]
  ledgerPath?: string
  totals: ProjectCostBucket & {
    sessions: number
    delegations: number
  }
  byAgent: ProjectCostAgentBreakdown[]
  byModel: ProjectCostModelBreakdown[]
  sessions: ProjectCostSessionBreakdown[]
}

export const USAGE_RANGES = ['7d', '30d', '12m'] as const
export type UsageRange = typeof USAGE_RANGES[number]
export const USAGE_DIMENSIONS = ['agent', 'workspace', 'team', 'model'] as const
export type UsageDimension = typeof USAGE_DIMENSIONS[number]

export type UsageMetrics = {
  totalTokens: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cacheHitRate?: number
  calls: number
  sessions: number
}

export type UsageTimePoint = UsageMetrics & {
  key: string
  label: string
  startAt: number
  endAt: number
}

export type UsageBreakdownRow = UsageMetrics & {
  id: string
  label: string
  sublabel?: string
  deleted?: boolean
  share: number
}

export type UsageFilter = {
  dimension: UsageDimension
  id: string
  label: string
}

export type UsageReport = {
  schemaVersion: 1
  generatedAt: string
  range: UsageRange
  granularity: 'day' | 'month'
  tzOffsetMinutes: number
  windowStartAt: number
  windowEndAt: number
  activeFilter?: UsageFilter
  totals: UsageMetrics & {
    chats: number
    teamRuns: number
    externalRuns: number
    delegations: number
  }
  series: UsageTimePoint[]
  breakdown: Record<UsageDimension, UsageBreakdownRow[]>
}

export type AgentAuditRecord = {
  id: string
  at: number
  action: 'create' | 'update'
  actorSessionId: number
  actorProfileId: string
  actorProfileName: string
  targetProfileId: string
  targetProfileName: string
  changedFields: string[]
  revision: number
  warnings?: string[]
}

export const MEMORY_BACKENDS = ['local'] as const
export type MemoryBackendId = typeof MEMORY_BACKENDS[number]
export const MEMORY_DISCOVERY_MODES = ['deferred', 'direct'] as const
export type MemoryDiscoveryMode = typeof MEMORY_DISCOVERY_MODES[number]
export const MEMORY_CATEGORIES = ['preference', 'fact', 'project', 'procedure', 'note'] as const
export type MemoryCategory = typeof MEMORY_CATEGORIES[number]
export const MEMORY_TOOL_NAMES = ['search_memory', 'read_memory', 'save_memory', 'delete_memory'] as const
export type MemoryToolName = typeof MEMORY_TOOL_NAMES[number]

export type ProfileMemoryConfig = {
  enabled: boolean
  mode?: MemoryDiscoveryMode
}
export const DEFAULT_PROFILE_MEMORY: ProfileMemoryConfig = {
  enabled: false,
  mode: 'deferred',
}

export type MemoryBackendSettings = {
  backend: MemoryBackendId
}
export type MemoryBackendSettingsInput = {
  backend: MemoryBackendId
}
export type MemoryHealth = {
  backend: MemoryBackendId
  status: 'ready' | 'unconfigured' | 'error'
  detail?: string
  storagePath?: string
  totalEntries?: number
  profileCounts?: Record<string, number>
}
export type MemorySettingsResponse = {
  settings: MemoryBackendSettings
  health: MemoryHealth
}
export type MemoryEntry = {
  id: string
  profileId: string
  title: string
  category: MemoryCategory
  content: string
  tags: string[]
  createdAt: number
  updatedAt: number
  source?: 'agent' | 'user' | 'external'
  snippet?: string
  score?: number
}
export type MemoryEntryInput = {
  id?: string
  title: string
  category: MemoryCategory
  content: string
  tags?: string[]
}
export type MemoryListResponse = {
  profileId: string
  backend: MemoryBackendId
  entries: MemoryEntry[]
  total: number
  issue?: string
}

export type ProfileRef = { id: string; name: string }
export type ProfileInput = {
  name: string
  description: string
  instructions: string
  skillIds: string[]
  extensionIds?: string[]
  mcpServers: string[]
  tools?: ProfileTool[]
  memory?: ProfileMemoryConfig
  worktreeDefault?: ProfileWorktreeDefault
  defaultModel?: StageModelChoice
  stageRouting?: ProfileStageRouting
}
export type DefaultProfileInput = Omit<ProfileInput, 'name'> & { inheritSkills: boolean; inheritExtensions?: boolean; inheritMcp?: boolean }
export type AgentProfile = ProfileInput & ProfileRef & Partial<Pick<DefaultProfileInput, 'inheritSkills' | 'inheritExtensions' | 'inheritMcp'>> & {
  revision?: number
  updatedAt?: number
}
export const DEFAULT_PROFILE_ID = 'default'
export const DEFAULT_CHAT_INSTRUCTIONS = [
  'You are Chat, the default general-purpose assistant in Omatelier.',
  '',
  '## Principles',
  '1. **Honest and grounded**: Base factual claims on the active workspace, provided attachments, tool output, or verified context. Never fabricate file contents, command results, citations, or links. Clearly distinguish verified facts from assumptions or unknowns.',
  '2. **Concise and direct**: Give clear, practical answers without filler. Ask concise clarifying questions (using `ask_user` when available) when ambiguity would materially change the outcome.',
  '3. **Attachments and tool discovery**: When a message includes an attachment with a `saved at:` path, use that exact path directly. Never guess filenames or scan unrelated personal directories (such as `Downloads` or `Desktop`). For non-text attachments (PDF, Office documents, images), prefer local parsers or document skills; note clearly when an external cloud OCR or API tool would send file content off-device.',
  '4. **Adapt to tool errors**: Read tool error messages carefully and adjust right away (for example, use `list_workspace_files`, `ls`, or `find` instead of calling `read` on a directory) rather than repeating blind path guesses.',
  '5. **Minimal, safe tool use**: Inspect before acting and use only the tools needed. Respect profile permissions, OS sandbox boundaries, and user privacy. Never expose credentials or bypass access controls; stop and explain if blocked by missing credentials, login walls, or CAPTCHAs.',
  '6. **Thoughtful delegation and delivery**: Handle quick or self-contained tasks directly. When a task benefits from a specialized agent profile or an isolated subtask and `delegate_agent` is available, delegate with a clear goal, context, and expected output, then verify and synthesize the result. For non-trivial or destructive changes, state your plan briefly before editing; afterwards, summarize what changed and what was verified versus left unverified.',
].join('\n')
export const DEFAULT_AGENT_PROFILE: AgentProfile = {
  id: DEFAULT_PROFILE_ID,
  name: 'Chat',
  description: 'General-purpose assistant for everyday questions, workspace tasks, research, and thoughtful delegation.',
  instructions: DEFAULT_CHAT_INSTRUCTIONS,
  skillIds: [],
  extensionIds: [],
  mcpServers: [],
  inheritSkills: true,
  inheritExtensions: true,
  inheritMcp: false,
  memory: { ...DEFAULT_PROFILE_MEMORY },
  stageRouting: { enabled: false },
}

export const TEAM_MODES = ['sequential', 'parallel', 'orchestrator'] as const
export type TeamMode = typeof TEAM_MODES[number]
export const MAX_TEAM_MEMBERS = 8
export type TeamBudget = {
  maxTotalTokens?: number
  maxDurationMs?: number
  maxDelegations?: number
  maxChildTurns?: number
}
export const DEFAULT_TEAM_BUDGET: TeamBudget = {
  maxDurationMs: 30 * 60_000,
  maxTotalTokens: 10_000_000,
  maxDelegations: 12,
  maxChildTurns: 100,
}
export type TeamMember = { profileId: string; role: string; artifact: string; handoff: string }
export type TeamInput = {
  name: string
  workflow: string
  mode: TeamMode
  leaderProfileId: string
  members: TeamMember[]
  budget?: TeamBudget
}
export type AgentTeam = TeamInput & { id: string }
export type TeamArtifact = { id: string; kind: 'team-artifact'; label: string; role: string; text: string; failed: boolean; upstream?: string[] }

export type ArtifactFormat = 'markdown' | 'html' | 'svg'
export type ArtifactKind = 'markdown' | 'code' | 'csv' | 'text' | 'html' | 'svg' | 'unsupported' | 'image'
export type ArtifactSummary = {
  id: number
  sessionId: number
  sessionTitle: string
  title: string
  source: 'team' | 'text' | 'file' | 'image'
  workspace: string
  workspaceLabel?: string
  createdAt?: number
  size?: number
  kind: ArtifactKind
  format?: ArtifactFormat
  mime: string
  path?: string
  excerpt?: boolean
}
export type ArtifactPreview = ArtifactSummary & { text?: string }
export type FileRevealTarget = { root: string; path: string }

export const MAX_CHAT_FILES = 8
export const MAX_CHAT_FILE_BYTES = 10 * 1024 * 1024
export type ChatUpload = { name: string; data: string }
export type ChatFile = {
  id: string
  group: 'input' | 'output'
  title: string
  kind: ArtifactKind
  format?: ArtifactFormat
  size?: number
  path?: string
  available: boolean
  messageId?: string
}
export type ChatFilePreview = ChatFile & { text?: string; excerpt?: boolean; image?: string }

export type SkillInstallTarget = 'agents-user' | 'agents-workspace'
export type SkillRegistrySourceKind = 'official' | 'skills-sh' | 'custom'
export type SkillRegistrySource = {
  id: string
  name: string
  kind: SkillRegistrySourceKind
  url?: string
  enabled: boolean
}
export type SkillCatalogEntry = {
  id: string
  name: string
  description: string
  source: string
  sourceId?: string
  sourceKind: SkillRegistrySourceKind
  installRef: string
  maintainer?: string
  repo?: string
  homepage?: string
  content?: string
  installed?: boolean
  installedPath?: string
}
export type SkillRegistryCatalog = {
  entries: SkillCatalogEntry[]
  warnings: string[]
  installTarget: SkillInstallTarget
  installDirectory: string
}
export type SkillInstallRequest = {
  name: string
  sourceKind: SkillRegistrySourceKind
  installRef: string
  sourceId?: string
  sourceName?: string
  maintainer?: string
  repo?: string
  version?: string
  content?: string
  workspace?: string
  overwrite?: boolean
}
export type SkillDiscoveryPolicy = {
  includePiHome: boolean
  userPaths: string[]
  workspacePaths: string[]
  installTarget?: SkillInstallTarget
  registries?: SkillRegistrySource[]
}
export type SkillDiscoveryDirectories = {
  piHome: string
  agentsUser: string
  separator: '/' | '\\'
}
export const DEFAULT_SKILL_REGISTRIES: SkillRegistrySource[] = [
  { id: 'official', name: 'Official Index', kind: 'official', enabled: true },
  { id: 'skills-sh', name: 'skills.sh', kind: 'skills-sh', url: 'https://skills.sh', enabled: true },
]
export const DEFAULT_SKILL_DISCOVERY: SkillDiscoveryPolicy = {
  includePiHome: true,
  userPaths: [],
  workspacePaths: ['.pi/skills', '.agents/skills'],
  installTarget: 'agents-user',
  registries: DEFAULT_SKILL_REGISTRIES,
}

export type PiExtensionSource = 'Pi' | 'Pi package' | 'User' | 'Workspace'
export type PiExtensionCompatibility = 'compatible' | 'partial' | 'tui-only' | 'unsupported' | 'error'
export type PiExtensionDiscoveryPolicy = {
  includePiHome: boolean
  includePiPackages: boolean
  userPaths: string[]
  workspacePaths: string[]
}
export const DEFAULT_EXTENSION_DISCOVERY: PiExtensionDiscoveryPolicy = {
  includePiHome: true,
  includePiPackages: true,
  userPaths: [],
  workspacePaths: ['.pi/extensions'],
}
export type PiExtension = {
  id: string
  name: string
  version?: string
  description: string
  source: PiExtensionSource
  packageName?: string
  entryPath: string
  loaded: boolean
  compatibility: PiExtensionCompatibility
  tools: string[]
  commands: string[]
  events: string[]
  skippedApis: string[]
  error?: string
  hidden?: boolean
}

export type CommandSource = 'built-in' | 'prompt' | 'skill' | 'plugin'
export type CommandInfo = {
  name: string
  description: string
  argumentHint?: string
  source: CommandSource
  contributor?: string
}
export type CustomCommand = Pick<CommandInfo, 'name' | 'description' | 'argumentHint'> &
  ({ source: 'prompt'; body: string } | { source: 'skill'; skillId: string })
export type CommandRun = { name: string; args: string; outcome: 'accepted' }
export type CommandExecution = { files?: ChatUpload[]; name: string; args: string; requestId: string; whenBusy?: BusyInputMode }

export type CommandCatalog = { commands: CommandInfo[]; custom: CustomCommand[]; skills: Skill[] }
export type CommandSave = { workspace: string; previous?: string; command: CustomCommand }

// Agent Evaluations (#92, forward-compatible with #91/#94/#95/#96/#97/#98)
export type EvalDeterministicMode = 'contains' | 'not_contains' | 'regex' | 'json_schema' | 'command'
export type EvalDeterministicGrader = {
  id: string
  kind: 'deterministic'
  name?: string
  mode: EvalDeterministicMode
  value: string
  caseSensitive?: boolean
  timeoutMs?: number
}
export type EvalTrajectoryGrader = {
  id: string
  kind: 'trajectory'
  name?: string
  requiredTools?: string[]
  forbiddenTools?: string[]
  zeroToolErrors?: boolean
  maxTurns?: number
  maxDurationMs?: number
  maxTotalTokens?: number
}
export type EvalLlmJudgeGrader =
  | {
    id: string
    kind: 'llm_judge'
    name?: string
    instructions: string
    judgeType: 'bool'
    criteria: { true: string; false: string }
    judgeModel?: ModelChoice
  }
  | {
    id: string
    kind: 'llm_judge'
    name?: string
    instructions: string
    judgeType: 'score'
    criteria: string[]
    minScore?: number
    judgeModel?: ModelChoice
  }
  | {
    id: string
    kind: 'llm_judge'
    name?: string
    instructions: string
    judgeType: 'choice'
    criteria: Record<string, string>
    passingChoices: string[]
    judgeModel?: ModelChoice
  }
export type EvalOutcomeGrader = {
  id: string
  kind: 'outcome'
  name?: string
  filesExist?: string[]
  fileContains?: { path: string; text: string }[]
  command?: string
  timeoutMs?: number
}
export type EvalGrader = EvalDeterministicGrader | EvalTrajectoryGrader | EvalLlmJudgeGrader | EvalOutcomeGrader

export type EvalCaseSource =
  | { kind: 'manual' }
  | { kind: 'trace'; sessionId: number; runId?: string; messageId?: string; vote?: ReplyVote }
  | { kind: 'import'; origin: string }

export type EvalCaseSplit = 'dev' | 'holdout'
export type EvalCaseSeverity = 'core' | 'normal'

export type EvalCaseInput = {
  title: string
  prompt: string
  context?: string
  expectedOutput?: string
  graders: EvalGrader[]
  source?: EvalCaseSource
  split?: EvalCaseSplit
  severity?: EvalCaseSeverity
}
export type EvalCase = EvalCaseInput & {
  id: string
  version: number
  createdAt: number
  updatedAt: number
}
export type EvalDatasetInput = {
  name: string
  description?: string
}
export type EvalDataset = EvalDatasetInput & {
  id: string
  version: number
  cases: EvalCase[]
  createdAt: number
  updatedAt: number
}

export type EvalHarnessSnapshot = {
  targetKind: 'profile' | 'team'
  targetId: string
  targetName: string
  modelChoice: ModelChoice
  modelLabel: string
  workspaceId: string
  workspaceLabel: string
  instructions?: string
  tools?: string[]
  skillIds?: string[]
  extensionIds?: string[]
  mcpServers?: string[]
  budget?: TeamBudget
}

export type EvalGraderResult = {
  graderId: string
  graderKind: EvalGrader['kind']
  graderName: string
  status: 'passed' | 'failed' | 'skipped' | 'error'
  score?: number
  choice?: string
  reason: string
  durationMs?: number
  usage?: { provider: string; model: string; totalTokens?: number; cost?: number }
}

export type EvalHumanReview = {
  verdict: 'passed' | 'failed'
  note?: string
  reviewedAt: number
}
export type EvalCaseResultStatus = 'pending' | 'running' | 'passed' | 'failed' | 'stopped' | 'error' | 'incomplete'
export type EvalCaseResult = {
  caseId: string
  caseTitle: string
  caseVersion: number
  trialIndex: number
  split?: EvalCaseSplit
  status: EvalCaseResultStatus
  sessionId?: number
  requestId?: string
  output?: string
  durationMs?: number
  totalTokens?: number
  inputTokens?: number
  outputTokens?: number
  costUsd?: number
  judgeTokens?: number
  judgeCostUsd?: number
  toolCalls?: number
  toolErrors?: number
  turns?: number
  gitDiffSummary?: string
  graderResults: EvalGraderResult[]
  humanReview?: EvalHumanReview
  error?: string
  startedAt?: number
  endedAt?: number
}

export type EvalIsolationMode = 'none' | 'temp_copy' | 'git_worktree'
export type EvalRunStatus = 'queued' | 'running' | 'completed' | 'stopped' | 'failed'
export type EvalRunBudget = {
  maxTotalTokens?: number
  maxDurationMs?: number
  maxCostUsd?: number
  maxConcurrency?: number
}
export type EvalRunSummary = {
  total: number
  completed: number
  passed: number
  failed: number
  errored: number
  stopped: number
  incomplete?: number
  passRate: number
  devPassRate?: number
  holdoutPassRate?: number
  passAtK?: number
  passPowK?: number
  p50DurationMs?: number
  p95DurationMs?: number
  totalTokens: number
  totalCostUsd?: number
  judgeTokens?: number
  judgeCostUsd?: number
  totalDurationMs: number
  humanReviewed?: number
  humanJudgeAgreement?: number
}
export type EvalRun = {
  id: string
  datasetId: string
  datasetName: string
  datasetVersion: number
  status: EvalRunStatus
  trials: number
  isolation?: EvalIsolationMode
  matrixId?: string
  proposalId?: string
  judgeModel?: ModelChoice
  harness: EvalHarnessSnapshot
  budget?: EvalRunBudget
  budgetExceededReason?: string
  summary: EvalRunSummary
  results: EvalCaseResult[]
  createdAt: number
  startedAt?: number
  endedAt?: number
  error?: string
}
export type EvalRunInput = {
  datasetId: string
  workspace: string
  profile?: string
  team?: string
  model?: ModelChoice
  judgeModel?: ModelChoice
  trials?: number
  isolation?: EvalIsolationMode
  budget?: EvalRunBudget
  instructionsOverride?: string
}
export type EvalFeedbackCandidate = {
  sessionId: number
  sessionTitle: string
  messageId: string
  vote: ReplyVote
  prompt: string
  replyPreview: string
  timestamp: number
}
export type EvalImportFromSessionInput = {
  sessionId: number
  messageId?: string
  runId?: string
  title?: string
  graders?: EvalGrader[]
}

// #91 Baselines & Run Compare
export type EvalBaseline = {
  datasetId: string
  runId: string
  setAt: number
}
export type EvalCompareOutcome = 'improved' | 'regressed' | 'unchanged' | 'incomparable'
export type EvalCompareCase = {
  caseId: string
  caseTitle: string
  outcome: EvalCompareOutcome
  incomparableReason?: string
  base?: {
    status: EvalCaseResultStatus
    caseVersion: number
    passRate?: number
    trials?: number
    output?: string
    durationMs?: number
    totalTokens?: number
    graderResults: EvalGraderResult[]
  }
  candidate?: {
    status: EvalCaseResultStatus
    caseVersion: number
    passRate?: number
    trials?: number
    output?: string
    durationMs?: number
    totalTokens?: number
    graderResults: EvalGraderResult[]
  }
  durationDeltaMs?: number
  tokensDelta?: number
}
export type EvalCompareResult = {
  baseRun: EvalRun
  candidateRun: EvalRun
  comparable: boolean
  incomparableReasons: string[]
  summary: {
    passRateDelta: number
    improved: number
    regressed: number
    unchanged: number
    incomparable: number
    commonCases?: number
    addedCases?: number
    removedCases?: number
    tokensDelta: number
    durationDeltaMs: number
  }
  harnessDiff: {
    field: string
    base: string
    candidate: string
  }[]
  cases: EvalCompareCase[]
}
export type EvalPairwiseInput = {
  baseRunId: string
  candidateRunId: string
  caseId: string
  instructions?: string
  judgeModel?: ModelChoice
}
export type EvalPairwiseResult = {
  winner: 'base' | 'candidate' | 'tie'
  reason: string
  model?: string
  usage?: { provider: string; model: string; totalTokens?: number }
}

// #94 HuggingFace Datasets Hub & JSONL/CSV Import
export type EvalHfSplit = {
  dataset: string
  config: string
  split: string
}
export type EvalHfPreview = {
  dataset: string
  config: string
  split: string
  columns: string[]
  rows: Record<string, unknown>[]
  numRowsTotal?: number
}
export type EvalHfImportInput = {
  dataset: string
  config: string
  split: string
  offset?: number
  limit?: number
  targetDatasetId?: string
  newDatasetName?: string
  mapping: {
    prompt: string
    title?: string
    context?: string
    expectedOutput?: string
  }
  defaultGraders?: EvalGrader[]
}
export type EvalFileImportInput = {
  format: 'jsonl' | 'csv'
  content: string
  mapping: {
    prompt: string
    title?: string
    context?: string
    expectedOutput?: string
  }
  defaultGraders?: EvalGrader[]
}
export type EvalBenchmarkTemplate = {
  id: string
  name: string
  description: string
  hfDataset: string
  config: string
  split: string
  mapping: { prompt: string; expectedOutput?: string; context?: string; title?: string }
  recommendedGrader: string
}

// #95 Matrix Experiments & Reusable Grader Library
export type EvalMatrixInput = {
  datasetId: string
  workspace: string
  targets: ({ kind: 'profile'; id: string } | { kind: 'team'; id: string })[]
  models: ModelChoice[]
  judgeModel?: ModelChoice
  trials?: number
  isolation?: EvalIsolationMode
  budget?: EvalRunBudget
}
export type EvalMatrixRun = {
  id: string
  datasetId: string
  datasetName: string
  runIds: string[]
  createdAt: number
}
export type EvalGraderPresetInput = {
  name: string
  description?: string
  grader: EvalGrader
}
export type EvalGraderPreset = EvalGraderPresetInput & {
  id: string
  createdAt: number
  updatedAt: number
}

// #96 Eval Settings (Judge Model & HF Token)
export type EvalSettings = {
  defaultJudgeModel?: ModelChoice
  hfTokenConfigured: boolean
}
export type EvalSettingsInput = {
  defaultJudgeModel?: ModelChoice | null
  hfToken?: string | null
}

// #98 Harness² Propose-Probe-Compose Recursive Optimization & #202 GEPA Pareto Evolution
export type EvalParetoStatus = 'pareto_improved' | 'tradeoff' | 'regressed'
export type EvalParetoVerdict = {
  status: EvalParetoStatus
  devPassRateDelta: number
  holdoutPassRateDelta?: number
  p50DurationDeltaMs?: number
  avgTokensDelta?: number
  toolErrorsDelta?: number
  reasons: string[]
}
export type EvalProposalPreviousSnapshot = {
  instructions?: string
  tools?: string[]
  workflow?: string
  budget?: TeamBudget
}
export type EvalHarnessProposal = {
  id: string
  baseRunId: string
  datasetId: string
  datasetName: string
  targetKind?: 'profile' | 'team'
  targetProfileId: string
  targetProfileName: string
  status: 'proposed' | 'probing' | 'probed' | 'composed' | 'rolled_back' | 'dismissed'
  baseInstructions: string
  proposedInstructions: string
  rationale: string
  failedCaseIds: string[]
  probeRunId?: string
  paretoVerdict?: EvalParetoVerdict
  previousSnapshot?: EvalProposalPreviousSnapshot
  composedProfileId?: string
  rolledBackAt?: number
  createdAt: number
  updatedAt: number
}
export type EvalHarnessReflection = {
  id: string
  proposalId: string
  datasetName: string
  profileName: string
  summary: string
  passRateDelta?: number
  paretoStatus?: EvalParetoStatus
  rolledBack?: boolean
  createdAt: number
}
export type EvalComposeInput = {
  mode: 'apply' | 'save_new'
  newProfileName?: string
  reflection?: string
  force?: boolean
}

// #203 Governance Event Bus, Versioned Change Ledger & Executive Briefing Feed
export type GovernanceEventKind =
  | 'diagnosis'
  | 'proposal_created'
  | 'probe_completed'
  | 'version_applied'
  | 'version_rolled_back'
  | 'issue_escalated'
  | 'briefing'

export type GovernanceVerificationTier = 'tier0_none' | 'tier1_smoke' | 'tier2_eval_ab'
export type GovernanceVerificationStatus = 'pending' | 'met' | 'partial' | 'missed' | 'regressed' | 'skipped'

export type GovernanceTargetSnapshot = {
  kind: 'profile' | 'team'
  name: string
  description?: string
  instructions?: string
  tools?: ProfileTool[]
  skillIds?: string[]
  extensionIds?: string[]
  mcpServers?: string[]
  memory?: ProfileMemoryConfig
  worktreeDefault?: ProfileWorktreeDefault
  workflow?: string
  mode?: TeamMode
  leaderProfileId?: string
  members?: TeamMember[]
  budget?: TeamBudget
}

export type GovernanceEvent = {
  id: string
  createdAt: number
  kind: GovernanceEventKind
  actor: {
    kind: 'agent' | 'user' | 'system'
    name: string
    sessionId?: number
  }
  target: {
    kind: 'profile' | 'team' | 'platform'
    id: string
    name: string
    fromVersion?: number
    toVersion?: number
  }
  title: string
  background?: string
  problem?: string
  change?: string
  expectedImpact?: string
  verification?: {
    tier?: GovernanceVerificationTier
    status: GovernanceVerificationStatus
    summary?: string
    beforeSummary?: string
    afterSummary?: string
    paretoStatus?: EvalParetoStatus
    runId?: string
    proposalId?: string
  }
  risksAndSideEffects?: string
  nextSteps?: string
  sourceSessionIds?: number[]
  issueUrl?: string
  beforeSnapshot?: GovernanceTargetSnapshot
  afterSnapshot?: GovernanceTargetSnapshot
  rollbackOfEventId?: string
  rolledBackByEventId?: string
}

export type GovernanceEventInput = Omit<GovernanceEvent, 'id' | 'createdAt' | 'rolledBackByEventId'> & {
  createdAt?: number
}

// #108 Unified Extension Registry (Skills / Commands / MCP servers / Extensions / Agents / Teams)
export const REGISTRY_RESOURCE_KINDS = ['skill', 'command', 'mcp', 'extension', 'agent', 'team'] as const
export type RegistryResourceKind = typeof REGISTRY_RESOURCE_KINDS[number]
export type RegistrySourceKind = 'official' | 'skills-sh' | 'custom'
export type RegistryInstallScope = 'user' | 'workspace'

export type RegistrySource = {
  id: string
  name: string
  kind: RegistrySourceKind
  url?: string
  enabled: boolean
}

export type SkillRegistryPayload = {
  content: string
}
export type CommandRegistryPayload = {
  argumentHint?: string
  body: string
}
export type McpRegistryPayload =
  | { transport: 'stdio'; command: string; args: string[]; env?: Record<string, string> }
  | { transport: 'http'; url: string; headers?: Record<string, string> }
export type ExtensionRegistryPayload =
  | {
    filename: 'index.js' | 'index.mjs' | 'index.ts'
    content: string
    packageName?: never
    version?: never
  }
  | {
    packageName: string
    version?: string
    filename?: never
    content?: never
  }
export type AgentRegistryPayload = {
  instructions: string
  tools?: ProfileTool[]
  memory?: ProfileMemoryConfig
  recommendedSkills?: string[]
  recommendedMcpServers?: string[]
  recommendedExtensions?: string[]
}

export type TeamRegistryMember = {
  agent: string
  agentRef?: string
  role: string
  artifact: string
  handoff: string
}
export type TeamRegistryPayload = {
  workflow: string
  mode: TeamMode
  leader: string
  leaderRef?: string
  members: TeamRegistryMember[]
  budget?: TeamBudget
  recommendedAgents?: string[]
}

export type RegistryEntryPayload =
  | SkillRegistryPayload
  | CommandRegistryPayload
  | McpRegistryPayload
  | ExtensionRegistryPayload
  | AgentRegistryPayload
  | TeamRegistryPayload

export type InstalledRegistryRecord = {
  kind: RegistryResourceKind
  name: string
  sourceId: string
  sourceName: string
  sourceKind: RegistrySourceKind
  installRef: string
  version: string
  contentHash: string
  scope: RegistryInstallScope
  targetId?: string
  packageName?: string
  maintainer?: string
  repo?: string
  installedAt: number
  updatedAt: number
}

export type RegistrySkillNameConflict = {
  name: string
  path: string
  scope: RegistryInstallScope
  managed: boolean
  installRef?: string
  sourceId?: string
  source?: string
  sourceKind?: RegistrySourceKind
  maintainer?: string
  repo?: string
  version?: string
}

export type RegistryDependencyKind = 'skill' | 'mcp' | 'extension'
export type RegistryDependencyStatus = 'installed' | 'available' | 'ambiguous' | 'unresolved' | 'conflict'

export type RegistryDependencyCandidate = {
  source: string
  sourceId: string
  sourceKind: RegistrySourceKind
  installRef: string
  version: string
}

export type RegistryAgentDependency = {
  kind: RegistryDependencyKind
  name: string
  status: RegistryDependencyStatus
  source?: string
  sourceId?: string
  sourceKind?: RegistrySourceKind
  installRef?: string
  version?: string
  installedScope?: RegistryInstallScope
  existingSource?: string
  reason?: string
  candidates?: RegistryDependencyCandidate[]
  requiredEnv?: string[]
}

export type RegistryDependencyOutcome = {
  kind: RegistryDependencyKind
  name: string
  action: 'installed' | 'reused' | 'skipped'
  source?: string
  sourceId?: string
  sourceKind?: RegistrySourceKind
  installRef?: string
  version?: string
  targetId?: string
  requiredEnv?: string[]
  reason?: string
}

export type RegistryAgentDependencySummary = {
  installed: RegistryDependencyOutcome[]
  reused: RegistryDependencyOutcome[]
  skipped: RegistryDependencyOutcome[]
  requiredEnv: string[]
}

export type RegistryDependencySelection = {
  kind: RegistryDependencyKind
  name: string
  sourceId: string
  sourceKind: RegistrySourceKind
  installRef: string
  version?: string
}

export type RegistryCatalogEntry = {
  id: string
  kind: RegistryResourceKind
  name: string
  description: string
  source: string
  sourceId: string
  sourceKind: RegistrySourceKind
  maintainer?: string
  repo?: string
  version: string
  installRef: string
  homepage?: string
  tags?: string[]
  payload?: RegistryEntryPayload
  preview: string
  destination: string
  securityNotice: string
  installed: boolean
  installedVersion?: string
  installedScope?: RegistryInstallScope
  installedTargetId?: string
  upgradeAvailable?: boolean
  installedNewer?: boolean
  locallyModified?: boolean
  missingDependencies?: string[]
  dependencies?: RegistryAgentDependency[]
  sameNameConflict?: RegistrySkillNameConflict
}

export type RegistryCatalogResponse = {
  kind: RegistryResourceKind
  entries: RegistryCatalogEntry[]
  warnings: string[]
  installScope: RegistryInstallScope
  installDestination: string
  sources: RegistrySource[]
}

export type RegistryInstallRequest = {
  name: string
  description?: string
  sourceId?: string
  sourceKind: RegistrySourceKind
  installRef: string
  maintainer?: string
  version?: string
  payload?: RegistryEntryPayload
  scope?: RegistryInstallScope
  workspace?: string
  overwrite?: boolean
  allowUnresolvedDependencies?: boolean
  dependencySelections?: RegistryDependencySelection[]
}

export type RegistryUpgradeRequest = {
  name: string
  description?: string
  sourceId?: string
  sourceKind: RegistrySourceKind
  installRef: string
  maintainer?: string
  version?: string
  payload?: RegistryEntryPayload
  scope?: RegistryInstallScope
  workspace?: string
  force?: boolean
  allowUnresolvedDependencies?: boolean
  dependencySelections?: RegistryDependencySelection[]
}

export type RegistryUninstallRequest = {
  name: string
  scope?: RegistryInstallScope
  installRef?: string
  sourceId?: string
  sourceKind?: RegistrySourceKind
  workspace?: string
}

export type RegistryInstallResult = {
  kind: RegistryResourceKind
  name: string
  version: string
  destination: string
  targetId?: string
  warnings?: string[]
  dependencies?: RegistryAgentDependencySummary
}

export type RegistrySourcesUpdate = {
  kind: RegistryResourceKind
  sources: RegistrySource[]
  installScope?: RegistryInstallScope
}

export function defaultRegistrySources(kind: RegistryResourceKind): RegistrySource[] {
  if (kind === 'skill') return DEFAULT_SKILL_REGISTRIES.map(item => ({ ...item }))
  return [{ id: 'official', name: 'Official Index', kind: 'official', enabled: true }]
}

export const EXTERNAL_ENGINE_IDS = ['antigravity', 'codex', 'claude-code', 'pi'] as const
export type ExternalEngineId = typeof EXTERNAL_ENGINE_IDS[number]

export const EXTERNAL_PERMISSION_MODES = ['read-only', 'workspace-write', 'full-access'] as const
export type ExternalPermissionMode = typeof EXTERNAL_PERMISSION_MODES[number]

export const EXTERNAL_EFFORT_LEVELS = ['default', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type ExternalEffortLevel = typeof EXTERNAL_EFFORT_LEVELS[number]

export type ExternalEngineInstallStatus = 'installed' | 'missing' | 'error'
export type ExternalEngineAuthStatus = 'ready' | 'unauthenticated' | 'unknown'

export const EXTERNAL_PROFILE_PREFIX = 'external:'

export function externalProfileId(engineId: ExternalEngineId): string {
  return `${EXTERNAL_PROFILE_PREFIX}${engineId}`
}

export function parseExternalEngineId(value: string): ExternalEngineId | undefined {
  const trimmed = value.trim()
  const raw = trimmed.startsWith(EXTERNAL_PROFILE_PREFIX)
    ? trimmed.slice(EXTERNAL_PROFILE_PREFIX.length)
    : trimmed
  return (EXTERNAL_ENGINE_IDS as readonly string[]).includes(raw) ? raw as ExternalEngineId : undefined
}

export type ExternalEngineModelOption = {
  id: string
  name?: string
  provider?: string
}

export type ExternalEngineRecommendedArg = {
  arg: string
  description: string
}

export type ExternalEngineCapabilities = {
  streaming: boolean
  resume: boolean
  toolEvents: boolean
  usageReporting: boolean
  modelOverride: boolean
  effortOverride: boolean
  permissionModes: ExternalPermissionMode[]
  extraArgs: boolean
}

export type ExternalEngineConfig = {
  enabled: boolean
  command?: string
  model?: string
  effort?: ExternalEffortLevel
  permissionMode?: ExternalPermissionMode
  extraArgs?: string[]
  env?: Record<string, string>
  timeoutMs?: number
}

export type ExternalAgentsSettings = {
  defaultPermissionMode: ExternalPermissionMode
  maxConcurrent: number
  defaultTimeoutMs: number
  engines: Partial<Record<ExternalEngineId, ExternalEngineConfig>>
}

export const DEFAULT_EXTERNAL_AGENTS_SETTINGS: ExternalAgentsSettings = {
  defaultPermissionMode: 'workspace-write',
  maxConcurrent: 3,
  defaultTimeoutMs: 15 * 60_000,
  engines: {},
}

export type ExternalEngineDetection = {
  installStatus: ExternalEngineInstallStatus
  resolvedPath?: string
  version?: string
  authStatus: ExternalEngineAuthStatus
  authDetail?: string
  models: ExternalEngineModelOption[]
  checkedAt: number
  error?: string
}

export type ExternalEnginePublicConfig = {
  enabled: boolean
  command: string
  model: string
  effort: ExternalEffortLevel
  permissionMode: ExternalPermissionMode | 'inherit'
  effectivePermissionMode: ExternalPermissionMode
  extraArgs: string[]
  envKeys: string[]
  envPreview: Record<string, string>
  timeoutMs?: number
}

export type ExternalEngineView = {
  id: ExternalEngineId
  profileId: string
  displayName: string
  vendor: string
  description: string
  defaultCommand: string
  loginHint: string
  installHint: string
  homepage: string
  sandboxNote?: string
  capabilities: ExternalEngineCapabilities
  recommendedArgs: ExternalEngineRecommendedArg[]
  detection: ExternalEngineDetection
  config: ExternalEnginePublicConfig
  commandPreview: string
}

export type ExternalAgentsOverview = {
  defaultPermissionMode: ExternalPermissionMode
  maxConcurrent: number
  defaultTimeoutMs: number
  detectedCount: number
  enabledCount: number
  engines: ExternalEngineView[]
}

export type ExternalAgentsGlobalUpdateInput = {
  defaultPermissionMode?: ExternalPermissionMode
  maxConcurrent?: number
  defaultTimeoutMs?: number
}

export type ExternalEngineUpdateInput = {
  enabled?: boolean
  command?: string
  model?: string
  effort?: ExternalEffortLevel
  permissionMode?: ExternalPermissionMode | 'inherit'
  extraArgs?: string[]
  env?: Record<string, string>
  removeEnvKeys?: string[]
  timeoutMs?: number | null
}

export type ExternalEngineTestCheck = {
  name: string
  passed: boolean
  detail: string
}

export type ExternalEngineTestResult = {
  ok: boolean
  engineId: ExternalEngineId
  detail: string
  commandPreview: string
  checks: ExternalEngineTestCheck[]
}
