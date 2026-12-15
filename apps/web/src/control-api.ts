import type {
  AuxiliaryModelInput, AuxiliaryModelKind, ArtifactPreview, ArtifactSummary, AgentProfile, AgentTeam, TeamInput, DefaultProfileInput, ProfileInput, Automation, AutomationInput, AutomationRun, EvalCase, EvalCaseInput, EvalDataset, EvalDatasetInput, EvalFeedbackCandidate, EvalImportFromSessionInput, EvalRun, EvalRunInput, McpInput, McpServer, McpServerDetails, McpUpdateInput, MemoryBackendSettingsInput, MemoryCategory, MemoryEntry, MemoryEntryInput, MemoryHealth, MemoryListResponse, MemorySettingsResponse, CustomProviderInput, ModelChoice, ModelSettings, PiExtension, Skill, SkillDiscoveryDirectories, SkillDiscoveryPolicy, SkillInstallRequest, SkillRegistryCatalog, TracePage, WorkspaceDetails, WorkspaceFolderSelection, WorkspaceRemoval, WorkspaceRename,
} from '../../../packages/protocol/index.ts'
import { request } from './api.ts'

export const controls = {
  artifacts: () => request<ArtifactSummary[]>('/artifacts'),
  artifact: (id: number) => request<ArtifactPreview>(`/artifacts/${id}`),
  teams: () => request<AgentTeam[]>('/teams'),
  addTeam: (team: TeamInput) => request<AgentTeam>('/teams', team),
  profiles: () => request<AgentProfile[]>('/profiles'),
  addProfile: (profile: ProfileInput) => request<AgentProfile>('/profiles', profile),
  saveProfile: (id: string, profile: ProfileInput) => request<AgentProfile>(`/profiles/${encodeURIComponent(id)}`, profile),
  saveDefaultProfile: (profile: DefaultProfileInput) => request<AgentProfile>('/profiles/default', profile),
  models: () => request<ModelSettings>('/models'),
  auxiliary: (kind: AuxiliaryModelKind, input: AuxiliaryModelInput) =>
    request<ModelSettings>('/models/auxiliary', { kind, ...input }),
  model: (choice: ModelChoice) => request<ModelSettings>('/models/default', choice),
  provider: (provider: string, fields?: Record<string, string>) =>
    request<ModelSettings>('/models/provider', { provider, fields, remove: !fields }),
  addProvider: (provider: string, fields: Record<string, string>) => request<ModelSettings>('/models/provider', { provider, fields, add: true }),
  unlistProvider: (provider: string) => request<ModelSettings>('/models/provider', { provider, unlist: true }),
  addCustomProvider: (input: CustomProviderInput) => request<ModelSettings>('/models/custom-provider', input),
  updateCustomProvider: (provider: string, input: CustomProviderInput) =>
    request<ModelSettings>(`/models/custom-provider/${encodeURIComponent(provider)}/update`, input),
  removeCustomProvider: (provider: string) => request<ModelSettings>('/models/custom-provider/remove', { provider }),
  refreshModels: (provider: string) => request<ModelSettings>('/models/refresh', { provider }),
  defaultWorkspace: () => request<WorkspaceDetails>('/workspaces/default'),
  setDefaultWorkspace: (path: string) => request<WorkspaceDetails>('/workspaces/default', { path }),
  workspaces: () => request<WorkspaceDetails[]>('/workspaces'),
  chooseWorkspaceFolder: (signal: AbortSignal) => request<{ selection: WorkspaceFolderSelection | null }>('/workspaces/choose-folder', {}, signal),
  addWorkspace: (path: string, label: string, create: boolean) => request<WorkspaceDetails>('/workspaces', { path, label, create }),
  renameWorkspace: (id: string, body: WorkspaceRename) => request<WorkspaceDetails>(`/workspaces/${encodeURIComponent(id)}/rename`, body),
  removeWorkspace: (id: string) => request<WorkspaceRemoval>(`/workspaces/${encodeURIComponent(id)}/remove`, {}),
  skillDiscovery: () => request<SkillDiscoveryPolicy>('/skills/discovery'),
  skillDiscoveryDirectories: () => request<SkillDiscoveryDirectories>('/skills/discovery/directories'),
  saveSkillDiscovery: (policy: SkillDiscoveryPolicy) => request<SkillDiscoveryPolicy>('/skills/discovery', policy),
  skillRegistry: (q = '', workspace?: string) => {
    const query = new URLSearchParams()
    if (q.trim()) query.set('q', q.trim())
    if (workspace) query.set('workspace', workspace)
    const suffix = query.toString()
    return request<SkillRegistryCatalog>(suffix ? `/skills/registry?${suffix}` : '/skills/registry')
  },
  installSkill: (input: SkillInstallRequest) => request<{ name: string; installedPath: string }>('/skills/registry/install', input),
  uninstallSkill: (name: string, workspace?: string) => request<{ removed: boolean }>('/skills/registry/uninstall', { name, workspace }),
  skills: (workspace: string, includeHidden = false) => request<Skill[]>('/skills' + resourceQuery(workspace, includeHidden)),
  skill: (id: string, workspace: string) => request<Skill & { content: string }>(`/skills/${id}` + resourceQuery(workspace)),
  setSkillHidden: (id: string, hidden: boolean) => request<{ id: string; hidden: boolean }>('/skills/visibility', { id, hidden }),
  extensions: (workspace: string, includeHidden = false) => request<PiExtension[]>('/extensions' + resourceQuery(workspace, includeHidden)),
  setExtensionHidden: (id: string, hidden: boolean) => request<{ id: string; hidden: boolean }>('/extensions/visibility', { id, hidden }),
  reloadExtensions: (workspace: string, includeHidden = false) =>
    request<PiExtension[]>('/extensions/reload', { ...(workspace ? { workspace } : {}), ...(includeHidden ? { includeHidden: true } : {}) }),
  mcp: () => request<{ servers: McpServer[]; issue?: string }>('/mcp'),
  mcpServer: (name: string) => request<McpServerDetails>(`/mcp/${encodeURIComponent(name)}`),
  addMcp: (configuration: McpInput) => request<{ servers: McpServer[]; issue?: string }>('/mcp', configuration),
  updateMcp: (name: string, configuration: McpUpdateInput) =>
    request<{ servers: McpServer[]; issue?: string }>(`/mcp/${encodeURIComponent(name)}/update`, configuration),
  removeMcp: (name: string) =>
    request<{ servers: McpServer[]; issue?: string }>(`/mcp/${encodeURIComponent(name)}/remove`, {}),
  connectMcp: (name: string, enabled: boolean) =>
    request<{ servers: McpServer[]; issue?: string }>('/mcp/connection', { name, enabled }),
  automations: () => request<Automation[]>('/automations'),
  automationRuns: (automation: string, before?: string) => {
    const query = new URLSearchParams({ automation })
    if (before) query.set('before', before)
    return request<{ runs: AutomationRun[]; next?: string }>(`/automations/runs?${query}`)
  },
  addAutomation: (input: AutomationInput) => request<Automation>('/automations', input),
  automation: (id: string, command: { action: 'run' | 'delete' } | { action: 'enable'; enabled: boolean }) =>
    request<Automation[]>(`/automations/${id}`, command),
  memorySettings: () => request<MemorySettingsResponse>('/memory/settings'),
  saveMemorySettings: (input: MemoryBackendSettingsInput) => request<MemorySettingsResponse>('/memory/settings', input),
  testMemory: (input?: MemoryBackendSettingsInput) => request<MemoryHealth>('/memory/test', input ?? {}),
  memoryEntries: (profileId: string, query?: { q?: string; category?: MemoryCategory; limit?: number }) => {
    const params = new URLSearchParams()
    if (query?.q) params.set('q', query.q)
    if (query?.category) params.set('category', query.category)
    if (query?.limit) params.set('limit', String(query.limit))
    const suffix = params.toString()
    return request<MemoryListResponse>(`/memory/profiles/${encodeURIComponent(profileId)}/entries${suffix ? '?' + suffix : ''}`)
  },
  saveMemoryEntry: (profileId: string, input: MemoryEntryInput) =>
    request<MemoryEntry>(`/memory/profiles/${encodeURIComponent(profileId)}/entries`, input),
  deleteMemoryEntry: (profileId: string, entryId: string) =>
    request<{ deleted: boolean }>(`/memory/profiles/${encodeURIComponent(profileId)}/entries/${encodeURIComponent(entryId)}/delete`, {}),
  clearProfileMemory: (profileId: string) =>
    request<{ removed: number }>(`/memory/profiles/${encodeURIComponent(profileId)}/clear`, {}),
  evalDatasets: () => request<EvalDataset[]>('/evals/datasets'),
  evalDataset: (id: string) => request<EvalDataset>(`/evals/datasets/${encodeURIComponent(id)}`),
  createEvalDataset: (input: EvalDatasetInput) => request<EvalDataset>('/evals/datasets', input),
  updateEvalDataset: (id: string, input: EvalDatasetInput) => request<EvalDataset>(`/evals/datasets/${encodeURIComponent(id)}`, input),
  deleteEvalDataset: (id: string) => request<{ deleted: boolean }>(`/evals/datasets/${encodeURIComponent(id)}/delete`, {}),
  addEvalCase: (datasetId: string, input: EvalCaseInput) =>
    request<EvalCase>(`/evals/datasets/${encodeURIComponent(datasetId)}/cases`, input),
  updateEvalCase: (datasetId: string, caseId: string, input: EvalCaseInput) =>
    request<EvalCase>(`/evals/datasets/${encodeURIComponent(datasetId)}/cases/${encodeURIComponent(caseId)}`, input),
  deleteEvalCase: (datasetId: string, caseId: string) =>
    request<{ deleted: boolean }>(`/evals/datasets/${encodeURIComponent(datasetId)}/cases/${encodeURIComponent(caseId)}/delete`, {}),
  importEvalCaseFromSession: (datasetId: string, input: EvalImportFromSessionInput) =>
    request<EvalCase>(`/evals/datasets/${encodeURIComponent(datasetId)}/cases/from-session`, input),
  evalFeedbackCandidates: () => request<EvalFeedbackCandidate[]>('/evals/feedback-candidates'),
  evalRuns: (datasetId?: string) => request<EvalRun[]>(datasetId ? `/evals/runs?datasetId=${encodeURIComponent(datasetId)}` : '/evals/runs'),
  evalRun: (id: string) => request<EvalRun>(`/evals/runs/${encodeURIComponent(id)}`),
  startEvalRun: (input: EvalRunInput) => request<EvalRun>('/evals/runs', input),
  stopEvalRun: (id: string) => request<EvalRun>(`/evals/runs/${encodeURIComponent(id)}/stop`, {}),
  deleteEvalRun: (id: string) => request<{ deleted: boolean }>(`/evals/runs/${encodeURIComponent(id)}/delete`, {}),
  evalCaseTrace: (runId: string, caseId: string, trial = 0) =>
    request<TracePage>(`/evals/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/trace?trial=${trial}`),
}

function resourceQuery(workspace: string, includeHidden = false) {
  const params = new URLSearchParams()
  if (workspace) params.set('workspace', workspace)
  if (includeHidden) params.set('includeHidden', '1')
  const query = params.toString()
  return query ? '?' + query : ''
}
