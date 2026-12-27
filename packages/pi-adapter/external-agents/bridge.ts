import { defineEntry } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { ExternalEngineId, ExternalPermissionMode, TeamProgressStep } from '../../protocol/index.ts'
import type { ExternalAgentUsage } from './types.ts'

export type ExternalAgentRunRecord = {
  phase: 'started' | 'completed'
  engineId: ExternalEngineId
  engineName: string
  role: string
  permissionMode: ExternalPermissionMode
  commandPreview: string
  taskSummary?: string
  status: 'running' | 'done' | 'failed' | 'aborted' | 'timeout'
  startedAt: number
  endedAt?: number
  durationMs?: number
  exitCode?: number | null
  externalSessionId?: string
  model?: string
  usage?: ExternalAgentUsage
  outputPreview?: string
  error?: string
}

export type ExternalAgentStepRecord = {
  kind: 'tool' | 'thinking' | 'file'
  callId: string
  name: string
  status: 'running' | 'done' | 'error'
  summary?: string
  input?: string
  output?: string
  at: number
  durationMs?: number
}

export const ExternalAgentRunEntry = defineEntry<ExternalAgentRunRecord>('app.external-agent-run')
export const ExternalAgentStepEntry = defineEntry<ExternalAgentStepRecord>('app.external-agent-step')

export type LiveExternalChildState = {
  conversationId: ConversationId
  engineId: ExternalEngineId
  engineName: string
  role: string
  status: 'running' | 'done' | 'failed'
  taskSummary?: string
  currentTool?: string
  currentActivity?: string
  steps: number
  startedAt: number
  lastActivityAt: number
  finishedAt?: number
  usage?: ExternalAgentUsage
  recentSteps: TeamProgressStep[]
}

export class ExternalLiveTracker {
  private readonly live = new Map<ConversationId, LiveExternalChildState>()

  set(id: ConversationId, state: LiveExternalChildState): void {
    this.live.set(id, state)
  }

  get(id: ConversationId): LiveExternalChildState | undefined {
    return this.live.get(id)
  }

  delete(id: ConversationId): void {
    this.live.delete(id)
  }

  isRunning(id: ConversationId): boolean {
    return this.live.get(id)?.status === 'running'
  }
}
