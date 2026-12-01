export type Workspace = { id: string; label: string }
export type Settings = { configured: boolean; model: string; coding: boolean; workspaces: Workspace[] }
export type Session = { id: number; title: string; workspace: string; model?: string; demo?: boolean }
export type ToolMessage = {
  id: string
  kind: 'tool'
  name: string
  status: 'running' | 'done' | 'error'
  input?: string
  text: string
}
export type Message = ToolMessage | { id: string; kind: 'user' | 'assistant'; text: string }
export type Snapshot = {
  messages: Message[]
  before?: number
  busy: boolean
  partial: string
  failure?: { reason: string; detail?: string }
}

export type ModelChoice = { provider: string; modelId: string }
export type ProviderField = { id: string; label: string; secret?: boolean }
export type ProviderSummary = {
  id: string
  name: string
  configured: boolean
  stored: boolean
  fields: ProviderField[]
  models: { id: string; name: string }[]
}
export type ModelSettings = { selected: ModelChoice; providers: ProviderSummary[] }
export type WorkspaceDetails = Workspace & { path: string }
export type McpConfig = {
  name: string
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
}
export type McpServer = {
  name: string
  source: 'harness' | 'pi'
  transport: 'stdio' | 'http'
  status: 'disconnected' | 'connecting' | 'connected' | 'error'
  enabled: boolean
  tools: string[]
  issue?: string
}
export type Skill = { id: string; name: string; description: string; source: string }
export type AutomationInput = { name: string; workspace: string; prompt: string; intervalMinutes: number }
export type Automation = AutomationInput & {
  id: string
  enabled: boolean
  nextAt: number
  lastSession?: number
  lastError?: string
}
