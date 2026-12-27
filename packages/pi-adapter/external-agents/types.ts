import type {
  ExternalEffortLevel,
  ExternalEngineCapabilities,
  ExternalEngineDetection,
  ExternalEngineId,
  ExternalEngineModelOption,
  ExternalEngineRecommendedArg,
  ExternalPermissionMode,
} from '../../protocol/index.ts'

export type ExternalAgentUsage = {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  totalTokens?: number
  costUsd?: number
}

export type ExternalAgentEvent =
  | { type: 'session_started'; externalSessionId?: string; model?: string; provider?: string; at: number }
  | { type: 'thinking'; text: string; at: number }
  | { type: 'text'; text: string; isFinal?: boolean; at: number }
  | { type: 'tool_start'; callId: string; toolName: string; summary?: string; input?: string; at: number }
  | { type: 'tool_end'; callId: string; toolName?: string; status: 'done' | 'error'; output?: string; durationMs?: number; at: number }
  | { type: 'file_touched'; path: string; action: 'create' | 'edit' | 'delete'; at: number }
  | { type: 'usage'; usage: ExternalAgentUsage; at: number }
  | { type: 'finished'; finalText?: string; externalSessionId?: string; usage?: ExternalAgentUsage; at: number }
  | { type: 'failed'; message: string; code?: string; retryable?: boolean; at: number }

export type ResolvedEngineConfig = {
  id: ExternalEngineId
  enabled: boolean
  command: string
  model?: string
  effort?: ExternalEffortLevel
  permissionMode: ExternalPermissionMode
  extraArgs: string[]
  env: Record<string, string>
  timeoutMs: number
}

export type ExternalExecutionRequest = {
  runId: string
  cwd: string
  prompt: string
  role?: string
  resumeSessionId?: string
  timeoutMs?: number
  signal?: AbortSignal
  onEvent?: (event: ExternalAgentEvent) => void
}

export type DriverInvocation = {
  command: string
  args: string[]
  stdin?: string
  env?: Record<string, string>
}

export type DriverDetectContext = {
  command: string
  env?: NodeJS.ProcessEnv
  homeDir?: string
  includeModels?: boolean
  timeoutMs?: number
}

export interface DriverStreamParser {
  pushLine(line: string, now?: number): ExternalAgentEvent[]
  flush(now?: number): ExternalAgentEvent[]
}

export interface ExternalAgentDriver {
  readonly id: ExternalEngineId
  readonly displayName: string
  readonly vendor: string
  readonly description: string
  readonly defaultCommand: string
  readonly loginHint: string
  readonly installHint: string
  readonly homepage: string
  readonly sandboxNote?: string
  readonly capabilities: ExternalEngineCapabilities
  readonly recommendedArgs: readonly ExternalEngineRecommendedArg[]

  detect(ctx: DriverDetectContext): Promise<ExternalEngineDetection>
  listModels?(ctx: DriverDetectContext): Promise<ExternalEngineModelOption[]>
  buildInvocation(req: ExternalExecutionRequest, cfg: ResolvedEngineConfig): DriverInvocation
  formatCommandPreview(cfg: ResolvedEngineConfig): string
  createParser(): DriverStreamParser
}

export type ExternalExecutionResult = {
  ok: boolean
  status: 'done' | 'failed' | 'aborted' | 'timeout'
  engineId: ExternalEngineId
  engineName: string
  text: string
  error?: string
  exitCode: number | null
  signal?: NodeJS.Signals | null
  externalSessionId?: string
  model?: string
  usage?: ExternalAgentUsage
  durationMs: number
  commandPreview: string
}
