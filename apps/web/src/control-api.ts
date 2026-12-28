import type {
  AnomalySessionSummary, GovernanceEvent, SessionDiagnosticReport, UsageDimension, UsageRange, UsageReport,
  ExternalAgentsGlobalUpdateInput, ExternalAgentsOverview, ExternalEngineId, ExternalEngineTestResult, ExternalEngineUpdateInput, ExternalEngineView,
  AuxiliaryModelInput, AuxiliaryModelKind, ArtifactPreview, ArtifactSummary, AgentProfile, AgentTeam, TeamInput, DefaultProfileInput, ProfileInput, Automation, AutomationInput, AutomationRun, EvalBaseline, EvalBenchmarkTemplate, EvalCase, EvalCaseInput, EvalCompareResult, EvalComposeInput, EvalDataset, EvalDatasetInput, EvalFeedbackCandidate, EvalFileImportInput, EvalGraderPreset, EvalGraderPresetInput, EvalHarnessProposal, EvalHarnessReflection, EvalHfImportInput, EvalHfPreview, EvalHfSplit, EvalImportFromSessionInput, EvalMatrixInput, EvalMatrixRun, EvalPairwiseInput, EvalPairwiseResult, EvalRun, EvalRunInput, EvalSettings, FileRevealTarget, EvalSettingsInput, FetchCustomModelsInput, FetchCustomModelsResult, McpInput, McpServer, McpServerDetails, McpUpdateInput, MemoryBackendSettingsInput, MemoryCategory, MemoryEntry, MemoryEntryInput, MemoryHealth, MemoryListResponse, MemorySettingsResponse, CustomProviderInput, ModelChoice, ModelSettings, PiExtension, RegistryCatalogResponse, RegistryInstallRequest, RegistryInstallResult, RegistryInstallScope, RegistryResourceKind, RegistrySource, RegistryUninstallRequest, RegistryUpgradeRequest, Skill, SkillDiscoveryDirectories, SkillDiscoveryPolicy, SkillInstallRequest, SkillRegistryCatalog, TracePage, WorkspaceDetails, WorkspaceFolderSelection, WorkspaceRemoval, WorkspaceRename,
} from '../../../packages/protocol/index.ts'
import { request } from './api.ts'

export const controls = {
  artifacts: () => request<ArtifactSummary[]>('/artifacts'),
  artifact: (id: number) => request<ArtifactPreview>(`/artifacts/${id}`),
  artifactLocation: (id: number) => request<FileRevealTarget>(`/artifacts/${id}/location`),
  teams: () => request<AgentTeam[]>('/teams'),
  addTeam: (team: TeamInput) => request<AgentTeam>('/teams', team),
  saveTeam: (id: string, team: TeamInput) => request<AgentTeam>(`/teams/${encodeURIComponent(id)}`, team),
  removeTeam: (id: string) => request<{ removed: boolean }>(`/teams/${encodeURIComponent(id)}/remove`, {}),
  profiles: () => request<AgentProfile[]>('/profiles', undefined, undefined, { cache: 'no-store' }),
  addProfile: (profile: ProfileInput) => request<AgentProfile>('/profiles', profile),
  saveProfile: (id: string, profile: ProfileInput) => request<AgentProfile>(`/profiles/${encodeURIComponent(id)}`, profile),
  saveDefaultProfile: (profile: DefaultProfileInput) => request<AgentProfile>('/profiles/default', profile),
  removeProfile: (id: string) => request<{ removed: boolean }>(`/profiles/${encodeURIComponent(id)}/remove`, {}),
  models: () => request<ModelSettings>('/models'),
  auxiliary: (kind: AuxiliaryModelKind, input: AuxiliaryModelInput) =>
    request<ModelSettings>('/models/auxiliary', { kind, ...input }),
  saveStageRouting: (input: { plan?: ModelChoice; execute?: ModelChoice; verify?: ModelChoice; maxReplans: number }) =>
    request<ModelSettings>('/models/stage-routing', input),
  model: (choice: ModelChoice) => request<ModelSettings>('/models/default', choice),
  provider: (provider: string, fields?: Record<string, string>) =>
    request<ModelSettings>('/models/provider', { provider, fields, remove: !fields }),
  addProvider: (provider: string, fields: Record<string, string>) => request<ModelSettings>('/models/provider', { provider, fields, add: true }),
  removeModelProvider: (provider: string) => request<ModelSettings>('/models/provider/remove', { provider }),
  addCustomProvider: (input: CustomProviderInput) => request<ModelSettings>('/models/custom-provider', input),
  updateCustomProvider: (provider: string, input: CustomProviderInput) =>
    request<ModelSettings>(`/models/custom-provider/${encodeURIComponent(provider)}/update`, input),
  fetchCustomModels: (input: FetchCustomModelsInput) =>
    request<FetchCustomModelsResult>('/models/custom-provider/fetch-models', input),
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
  automations: () => request<Automation[]>('/automations'),
  automationRuns: (automation: string, before?: string) => {
    const query = new URLSearchParams({ automation })
    if (before) query.set('before', before)
    return request<{ runs: AutomationRun[]; next?: string }>(`/automations/runs?${query}`)
  },
  addAutomation: (input: AutomationInput) => request<Automation>('/automations', input),
  automation: (id: string, command: { action: 'run' | 'delete' } | { action: 'enable'; enabled: boolean } | ({ action: 'update' } & AutomationInput)) =>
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
  evalAnomalies: (workspace?: string, limit = 20) => {
    const query = new URLSearchParams()
    if (workspace) query.set('workspace', workspace)
    query.set('limit', String(limit))
    return request<AnomalySessionSummary[]>(`/evals/anomalies?${query}`)
  },
  sessionDiagnostics: (sessionId: number) => request<SessionDiagnosticReport>(`/sessions/${sessionId}/diagnostics`),
  usage: (options?: { range?: UsageRange; tzOffsetMinutes?: number; dimension?: UsageDimension; filterId?: string }) => {
    const query = new URLSearchParams()
    query.set('range', options?.range ?? '7d')
    query.set('tzOffsetMinutes', String(options?.tzOffsetMinutes ?? new Date().getTimezoneOffset()))
    if (options?.dimension && options?.filterId) {
      query.set('dimension', options.dimension)
      query.set('filterId', options.filterId)
    }
    return request<UsageReport>(`/usage?${query}`, undefined, undefined, { cache: 'no-store' })
  },
  evalRuns: (datasetId?: string) => request<EvalRun[]>(datasetId ? `/evals/runs?datasetId=${encodeURIComponent(datasetId)}` : '/evals/runs'),
  evalRun: (id: string) => request<EvalRun>(`/evals/runs/${encodeURIComponent(id)}`),
  startEvalRun: (input: EvalRunInput) => request<EvalRun>('/evals/runs', input),
  stopEvalRun: (id: string) => request<EvalRun>(`/evals/runs/${encodeURIComponent(id)}/stop`, {}),
  deleteEvalRun: (id: string) => request<{ deleted: boolean }>(`/evals/runs/${encodeURIComponent(id)}/delete`, {}),
  evalCaseTrace: (runId: string, caseId: string, trial = 0) =>
    request<TracePage>(`/evals/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/trace?trial=${trial}`),
  evalSettings: () => request<EvalSettings>('/evals/settings'),
  saveEvalSettings: (input: EvalSettingsInput) => request<EvalSettings>('/evals/settings', input),
  evalTemplates: () => request<EvalBenchmarkTemplate[]>('/evals/templates'),
  evalHfSplits: (dataset: string) => request<EvalHfSplit[]>('/evals/hf/splits', { dataset }),
  evalHfPreview: (body: { dataset: string; config: string; split: string; offset?: number; length?: number }) =>
    request<EvalHfPreview>('/evals/hf/preview', body),
  evalHfImport: (body: EvalHfImportInput) => request<{ dataset: EvalDataset; importedCount: number }>('/evals/hf/import', body),
  evalImportFile: (datasetId: string, body: EvalFileImportInput) =>
    request<{ dataset: EvalDataset; importedCount: number }>(`/evals/datasets/${encodeURIComponent(datasetId)}/import`, body),
  evalExportUrl: (datasetId: string, format: 'jsonl' | 'csv') =>
    `/api/evals/datasets/${encodeURIComponent(datasetId)}/export?format=${format}`,
  evalReviewCase: (runId: string, caseId: string, body: { trialIndex?: number; verdict: 'passed' | 'failed' | null; note?: string }) =>
    request<EvalRun>(`/evals/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/review`, body),
  evalBaselines: () => request<EvalBaseline[]>('/evals/baselines'),
  evalSetBaseline: (datasetId: string, runId: string | null) =>
    request<EvalBaseline[]>(`/evals/datasets/${encodeURIComponent(datasetId)}/baseline`, { runId }),
  evalCompare: (base: string, candidate: string) =>
    request<EvalCompareResult>(`/evals/compare?base=${encodeURIComponent(base)}&candidate=${encodeURIComponent(candidate)}`),
  evalPairwise: (body: EvalPairwiseInput) => request<EvalPairwiseResult>('/evals/compare/pairwise', body),
  evalMatrices: () => request<EvalMatrixRun[]>('/evals/matrices'),
  evalStartMatrix: (body: EvalMatrixInput) => request<{ matrix: EvalMatrixRun; runs: EvalRun[] }>('/evals/matrix', body),
  evalGraderPresets: () => request<EvalGraderPreset[]>('/evals/graders'),
  evalCreateGraderPreset: (body: EvalGraderPresetInput) => request<EvalGraderPreset>('/evals/graders', body),
  evalDeleteGraderPreset: (id: string) => request<{ deleted: boolean }>(`/evals/graders/${encodeURIComponent(id)}/delete`, {}),
  evalProposals: () => request<EvalHarnessProposal[]>('/evals/proposals'),
  evalReflections: () => request<EvalHarnessReflection[]>('/evals/reflections'),
  evalProposeOptimization: (runId: string, judgeModel?: ModelChoice) =>
    request<EvalHarnessProposal>(`/evals/runs/${encodeURIComponent(runId)}/propose`, judgeModel ? { judgeModel } : {}),
  evalProbeProposal: (proposalId: string) =>
    request<{ proposal: EvalHarnessProposal; probeRun: EvalRun }>(`/evals/proposals/${encodeURIComponent(proposalId)}/probe`, {}),
  evalComposeProposal: (proposalId: string, body: EvalComposeInput) =>
    request<{ proposal: EvalHarnessProposal; reflection: EvalHarnessReflection }>(`/evals/proposals/${encodeURIComponent(proposalId)}/compose`, body),
  evalRollbackProposal: (proposalId: string, reason?: string) =>
    request<{ proposal: EvalHarnessProposal; reflection: EvalHarnessReflection }>(`/evals/proposals/${encodeURIComponent(proposalId)}/rollback`, reason ? { reason } : {}),
  evalDismissProposal: (proposalId: string) =>
    request<EvalHarnessProposal>(`/evals/proposals/${encodeURIComponent(proposalId)}/dismiss`, {}),
  governanceEvents: (params?: { targetKind?: string; targetId?: string; kind?: string; status?: string; limit?: number }) => {
    const query = new URLSearchParams()
    if (params?.targetKind) query.set('targetKind', params.targetKind)
    if (params?.targetId) query.set('targetId', params.targetId)
    if (params?.kind) query.set('kind', params.kind)
    if (params?.status) query.set('status', params.status)
    if (params?.limit) query.set('limit', String(params.limit))
    const suffix = query.toString()
    return request<GovernanceEvent[]>(suffix ? `/governance/events?${suffix}` : '/governance/events')
  },
  rollbackGovernanceEvent: (eventId: string, reason?: string) =>
    request<GovernanceEvent>(`/governance/events/${encodeURIComponent(eventId)}/rollback`, reason ? { reason } : {}),
  registrySources: (kind: RegistryResourceKind) =>
    request<{ kind: RegistryResourceKind; sources: RegistrySource[]; installScope: RegistryInstallScope }>(`/registry/${kind}/sources`),
  saveRegistrySources: (kind: RegistryResourceKind, sources: RegistrySource[], installScope?: RegistryInstallScope) =>
    request<{ sources: RegistrySource[]; installScope: RegistryInstallScope }>(`/registry/${kind}/sources`, { sources, ...(installScope ? { installScope } : {}) }),
  registryCatalog: (kind: RegistryResourceKind, q = '', workspace?: string) => {
    const query = new URLSearchParams()
    if (q.trim()) query.set('q', q.trim())
    if (workspace) query.set('workspace', workspace)
    const suffix = query.toString()
    return request<RegistryCatalogResponse>(suffix ? `/registry/${kind}/catalog?${suffix}` : `/registry/${kind}/catalog`)
  },
  registryInstall: (kind: RegistryResourceKind, input: RegistryInstallRequest) =>
    request<RegistryInstallResult>(`/registry/${kind}/install`, input),
  registryUpgrade: (kind: RegistryResourceKind, input: RegistryUpgradeRequest) =>
    request<RegistryInstallResult>(`/registry/${kind}/upgrade`, input),
  registryUninstall: (kind: RegistryResourceKind, input: RegistryUninstallRequest) =>
    request<{ removed: boolean }>(`/registry/${kind}/uninstall`, input),
  externalAgents: (refresh = false) =>
    request<ExternalAgentsOverview>(refresh ? '/external-agents?refresh=1' : '/external-agents', undefined, undefined, { cache: 'no-store' }),
  updateExternalAgentsSettings: (input: ExternalAgentsGlobalUpdateInput) =>
    request<ExternalAgentsOverview>('/external-agents/settings', input),
  updateExternalEngine: (id: ExternalEngineId, input: ExternalEngineUpdateInput) =>
    request<ExternalAgentsOverview>(`/external-agents/${encodeURIComponent(id)}`, input),
  testExternalEngine: (id: ExternalEngineId) =>
    request<ExternalEngineTestResult>(`/external-agents/${encodeURIComponent(id)}/test`, {}),
  refreshExternalEngineModels: (id: ExternalEngineId) =>
    request<ExternalEngineView>(`/external-agents/${encodeURIComponent(id)}/models`, {}),
}

function resourceQuery(workspace: string, includeHidden = false) {
  const params = new URLSearchParams()
  if (workspace) params.set('workspace', workspace)
  if (includeHidden) params.set('includeHidden', '1')
  const query = params.toString()
  return query ? '?' + query : ''
}
