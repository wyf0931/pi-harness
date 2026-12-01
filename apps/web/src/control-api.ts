import type {
  Automation, AutomationInput, McpServer, ModelChoice, ModelSettings, Skill, WorkspaceDetails,
} from '../../../packages/protocol/index.ts'
import { request } from './api.ts'

export const controls = {
  models: () => request<ModelSettings>('/models'),
  model: (choice: ModelChoice) => request<ModelSettings>('/models/default', choice),
  provider: (provider: string, fields?: Record<string, string>) =>
    request<ModelSettings>('/models/provider', { provider, fields, remove: !fields }),
  refreshModels: (provider: string) => request<ModelSettings>('/models/refresh', { provider }),
  workspaces: () => request<WorkspaceDetails[]>('/workspaces'),
  addWorkspace: (path: string, label: string, create: boolean) => request<WorkspaceDetails>('/workspaces', { path, label, create }),
  skills: (workspace: string) => request<Skill[]>('/skills' + workspaceQuery(workspace)),
  skill: (id: string, workspace: string) => request<Skill & { content: string }>(`/skills/${id}` + workspaceQuery(workspace)),
  mcp: () => request<{ servers: McpServer[]; issue?: string }>('/mcp'),
  addMcp: (configuration: object) => request<{ servers: McpServer[]; issue?: string }>('/mcp', configuration),
  connectMcp: (name: string, enabled: boolean) =>
    request<{ servers: McpServer[]; issue?: string }>('/mcp/connection', { name, enabled }),
  automations: () => request<Automation[]>('/automations'),
  addAutomation: (input: AutomationInput) => request<Automation>('/automations', input),
  automation: (id: string, command: { action: 'run' } | { action: 'enable'; enabled: boolean }) =>
    request<Automation[]>(`/automations/${id}`, command),
}

function workspaceQuery(workspace: string) {
  return workspace ? '?workspace=' + encodeURIComponent(workspace) : ''
}
