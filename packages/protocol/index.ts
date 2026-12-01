export type Workspace = { id: string; label: string }
export type Settings = { demo: boolean; model: string; coding: boolean; workspaces: Workspace[] }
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
