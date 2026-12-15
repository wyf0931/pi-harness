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
  requestTimeoutMs: null,
}
export type LiveRetry = {
  attempt: number
  maxRetries: number
  at: number
  error?: string
}
export type Settings = { configured: boolean; model: string; modelChoice: ModelChoice; coding: boolean; workspaces: Workspace[]; defaultWorkspace: string; canChooseWorkspaceFolder: boolean; busyEnter: BusyInputMode; turnLimits: TurnLimits; retryPolicy: RetryPolicy }
export type Session = { team?: ProfileRef; profile?: ProfileRef; id: number; title: string; workspace: string; originalWorkspace?: Workspace; model?: string; modelChoice?: ModelChoice; demo?: boolean; pinnedAt?: number; busy?: boolean }
export type SessionActivity = { running: number[] }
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
}
export type ReplyUsage = { provider: string; model: string; totalTokens: number; input: number; output: number }
export type ReplyVote = 'up' | 'down'
export type ReplyFeedback = { sessionId: number; messageId: string; vote: ReplyVote; timestamp: number }
export type ReplyFeedbackUpdate = { vote: ReplyVote | null }
export type SessionPinUpdate = { pinned: boolean }
export type SessionPin = { pinnedAt?: number }
export type SessionRename = { title: string }
export type AssistantMessage = { id: string; kind: 'assistant'; text: string; createdAt: number; endedAt?: number; interrupted?: true; final?: boolean; usage?: ReplyUsage }
export type Message = (CommandRun & { id: string; kind: 'command' }) | { id: string; kind: 'generated-image'; artifactId: number; title: string } | ToolMessage | { id: string; kind: 'thinking'; text: string } | TeamArtifact | AssistantMessage | { id: string; kind: 'user'; text: string; createdAt?: number; delivery?: BusyInputMode; files?: string[]; command?: CommandRun }
export type QueuedInput = { id: number; mode: BusyInputMode; text: string; attachments: ({ mime: string } | { name: string })[] }
export type QueueAction = { action: 'edit'; text: string } | { action: 'remove' } | { action: 'send' }
export type Snapshot = {
  queue: QueuedInput[]
  messages: Message[]
  before?: number
  busy: boolean
  partial: string
  thinking?: string
  retry?: LiveRetry
  failure?: { reason: string; detail?: string }
}

export type ModelChoice = { provider: string; modelId: string }
export const CUSTOM_PROVIDER_APIS = ['openai-completions', 'openai-responses', 'anthropic-messages'] as const
export type CustomProviderInput = {
  name: string
  baseUrl: string
  api: typeof CUSTOM_PROVIDER_APIS[number]
  models: { id: string; name: string; contextWindow: number; maxTokens: number }[]
  key?: string
  headers?: Record<string, string>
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
  models: { id: string; name: string }[]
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
  transport: 'stdio' | 'http'
  status: 'disconnected' | 'connecting' | 'connected' | 'error'
  enabled: boolean
  tools: string[]
  issue?: string
}
export type Skill = { id: string; name: string; description: string; source: string; hidden?: boolean }
export type AutomationInput = { name: string; workspace: string; prompt: string; intervalMinutes: number }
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
  reason?: 'workspace-unavailable' | 'dispatch-failed' | 'not-admitted' | 'model-unavailable' | 'model-failed'
    | 'turn-limit' | 'context-reset' | 'runtime-failed' | 'restart' | 'no-answer'
  answerCommitted?: boolean
}
export type AutomationRun = RunOutcome & {
  id: string
  automationId: string
  name: string
  workspace: string
  trigger: 'manual' | 'scheduled' | 'legacy'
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
  reconstructed?: boolean
  inputs?: number
}
export type TraceStep = {
  id: string
  kind: 'model' | 'tool' | 'member' | 'handoff'
  name: string
  status: 'starting' | 'running' | 'succeeded' | 'failed' | 'stopped' | 'unknown'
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
}
export type TracePage = {
  runs: TraceRun[]
  next?: string
  selected?: {
    run: TraceRun
    steps: TraceStep[]
    totalTokens?: number
    inputTokens?: number
    outputTokens?: number
    truncated?: boolean
  }
}

export const DEFAULT_PROFILE_TOOLS = ['read', 'write', 'edit', 'bash', 'grep', 'find', 'ls'] as const
export const PROFILE_TOOLS = [...DEFAULT_PROFILE_TOOLS, 'codemode', 'search_tools', 'generate_image', 'classify_text'] as const
export type ProfileTool = typeof PROFILE_TOOLS[number]

export type ProfileRef = { id: string; name: string }
export type ProfileInput = {
  name: string
  description: string
  instructions: string
  skillIds: string[]
  extensionIds?: string[]
  mcpServers: string[]
  tools?: ProfileTool[]
}
export type DefaultProfileInput = Omit<ProfileInput, 'name'> & { inheritSkills: boolean; inheritExtensions?: boolean; inheritMcp: boolean }
export type AgentProfile = ProfileInput & ProfileRef & Partial<Pick<DefaultProfileInput, 'inheritSkills' | 'inheritExtensions' | 'inheritMcp'>>
export const DEFAULT_PROFILE_ID = 'default'

export type TeamMember = { profileId: string; role: string; artifact: string; handoff: string }
export type TeamInput = {
  name: string
  workflow: string
  mode: 'sequential' | 'parallel'
  leaderProfileId: string
  members: TeamMember[]
}
export type AgentTeam = TeamInput & { id: string }
export type TeamArtifact = { id: string; kind: 'team-artifact'; label: string; role: string; text: string; failed: boolean; upstream?: string[] }

export type ArtifactKind = 'markdown' | 'code' | 'csv' | 'text' | 'unsupported' | 'image'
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
  mime: string
  path?: string
  excerpt?: boolean
}
export type ArtifactPreview = ArtifactSummary & { text?: string }

export const MAX_CHAT_FILES = 4
export const MAX_CHAT_FILE_BYTES = 512 * 1024
export type ChatUpload = { name: string; data: string }
export type ChatFile = {
  id: string
  group: 'input' | 'output'
  title: string
  kind: ArtifactKind
  size?: number
  path?: string
  available: boolean
  messageId?: string
}
export type ChatFilePreview = ChatFile & { text?: string; excerpt?: boolean; image?: string }

export type SkillDiscoveryPolicy = {
  includePiHome: boolean
  userPaths: string[]
  workspacePaths: string[]
}
export type SkillDiscoveryDirectories = {
  piHome: string
  agentsUser: string
  separator: '/' | '\\'
}
export const DEFAULT_SKILL_DISCOVERY: SkillDiscoveryPolicy = {
  includePiHome: true,
  userPaths: [],
  workspacePaths: ['.pi/skills', '.agents/skills'],
}

export type PiExtensionSource = 'Pi' | 'Pi package' | 'User' | 'Workspace'
export type PiExtensionCompatibility = 'compatible' | 'partial' | 'tui-only' | 'error'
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
export type CommandExecution = { name: string; args: string; requestId: string; whenBusy?: BusyInputMode }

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
export type EvalGrader = EvalDeterministicGrader | EvalTrajectoryGrader | EvalLlmJudgeGrader

export type EvalCaseSource =
  | { kind: 'manual' }
  | { kind: 'trace'; sessionId: number; runId?: string; messageId?: string; vote?: ReplyVote }
  | { kind: 'import'; origin: string }

export type EvalCaseInput = {
  title: string
  prompt: string
  context?: string
  expectedOutput?: string
  graders: EvalGrader[]
  source?: EvalCaseSource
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

export type EvalCaseResultStatus = 'pending' | 'running' | 'passed' | 'failed' | 'stopped' | 'error'
export type EvalCaseResult = {
  caseId: string
  caseTitle: string
  caseVersion: number
  trialIndex: number
  status: EvalCaseResultStatus
  sessionId?: number
  requestId?: string
  output?: string
  durationMs?: number
  totalTokens?: number
  inputTokens?: number
  outputTokens?: number
  toolCalls?: number
  toolErrors?: number
  turns?: number
  graderResults: EvalGraderResult[]
  error?: string
  startedAt?: number
  endedAt?: number
}

export type EvalRunStatus = 'queued' | 'running' | 'completed' | 'stopped' | 'failed'
export type EvalRunBudget = {
  maxTotalTokens?: number
  maxDurationMs?: number
}
export type EvalRunSummary = {
  total: number
  completed: number
  passed: number
  failed: number
  errored: number
  stopped: number
  passRate: number
  totalTokens: number
  totalDurationMs: number
}
export type EvalRun = {
  id: string
  datasetId: string
  datasetName: string
  datasetVersion: number
  status: EvalRunStatus
  trials: number
  harness: EvalHarnessSnapshot
  budget?: EvalRunBudget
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
  trials?: number
  budget?: EvalRunBudget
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
