import { PROFILE_TOOLS } from '../../../packages/protocol/index.ts'
import type { McpServer, PiExtension, ProfileTool, Skill } from '../../../packages/protocol/index.ts'
import { translate } from './i18n/index.ts'
import type { Locale, MessageKey } from './i18n/index.ts'

export type ProfileToolGroupId = 'read' | 'write' | 'discovery' | 'delegation' | 'script' | 'models' | 'governance' | 'automations' | 'system' | 'other'

export type ProfileToolGroup<T extends string = ProfileTool> = {
  id: ProfileToolGroupId
  label: string
  description: string
  tools: T[]
}

type ToolCategoryDefinition = {
  id: Exclude<ProfileToolGroupId, 'other'>
  label: string
  description: string
  tools: readonly ProfileTool[]
}

/**
 * Functional groups for built-in Profile tools.
 *
 * Cross-category rule: each tool is assigned to one primary group based on its main
 * user-facing capability so entries are never duplicated across groups.
 * The five core baseline groups (Read, Write, Skills & MCP, Delegation, Script) appear
 * first, followed by opt-in specialized groups (Models, Governance, System).
 *
 * Uncategorized rule: any tool not matched by an explicit category is collected once
 * into a trailing `Other` group (omitted when empty) so new tools stay discoverable.
 */
export const PROFILE_TOOL_CATEGORIES: readonly ToolCategoryDefinition[] = [
  {
    id: 'read',
    label: 'Read',
    description: 'Read and search workspace files',
    tools: ['read', 'grep', 'find', 'ls', 'list_workspace_files'],
  },
  {
    id: 'write',
    label: 'Write',
    description: 'Create, edit, and publish workspace files',
    tools: ['write', 'edit', 'publish_artifact'],
  },
  {
    id: 'discovery',
    label: 'Skills & MCP',
    description: 'Load skills, discover tools, and inspect MCP servers',
    tools: ['list_skills', 'load_skill', 'search_tools', 'list_mcp_servers'],
  },
  {
    id: 'delegation',
    label: 'Delegation',
    description: 'Delegate subtasks and ask the user for decisions',
    tools: ['delegate_agent', 'list_agents', 'ask_user'],
  },
  {
    id: 'script',
    label: 'Script',
    description: 'Run shell commands and sandbox scripts',
    tools: ['bash', 'codemode'],
  },
  {
    id: 'models',
    label: 'Models',
    description: 'Requires CodeMode and Settings → Models',
    tools: ['generate_image', 'classify_text'],
  },
  {
    id: 'governance',
    label: 'Governance',
    description: 'Audit traces, costs, anomalies, and briefings (opt-in)',
    tools: ['get_project_cost_report', 'inspect_session_trace', 'list_anomaly_sessions', 'list_governance_events', 'publish_governance_briefing'],
  },
  {
    id: 'automations',
    label: 'Automations',
    description: 'Manage scheduled tasks and inspect workspaces (opt-in, writes top-level only)',
    tools: ['list_automations', 'list_automation_runs', 'list_workspaces', 'create_automation', 'update_automation', 'delete_automation', 'run_automation'],
  },
  {
    id: 'system',
    label: 'System',
    description: 'Manage agents and teams (opt-in, top-level only)',
    tools: ['get_agent', 'create_agent', 'update_agent', 'update_team'],
  },
]

const OTHER_GROUP = {
  id: 'other' as const,
  label: 'Other',
  description: 'Additional tools',
}

export const PROFILE_TOOL_LABEL_KEYS: Record<ProfileTool, MessageKey> = {
  read: 'profiles.toolLabelRead',
  grep: 'profiles.toolLabelGrep',
  find: 'profiles.toolLabelFind',
  ls: 'profiles.toolLabelLs',
  list_workspace_files: 'profiles.toolLabelListWorkspaceFiles',
  list_skills: 'profiles.toolLabelListSkills',
  load_skill: 'profiles.toolLabelLoadSkill',
  get_project_cost_report: 'profiles.toolLabelGetProjectCostReport',
  inspect_session_trace: 'profiles.toolLabelInspectSessionTrace',
  list_anomaly_sessions: 'profiles.toolLabelListAnomalySessions',
  list_governance_events: 'profiles.toolLabelListGovernanceEvents',
  write: 'profiles.toolLabelWrite',
  edit: 'profiles.toolLabelEdit',
  publish_artifact: 'profiles.toolLabelPublishArtifact',
  publish_governance_briefing: 'profiles.toolLabelPublishGovernanceBriefing',
  bash: 'profiles.toolLabelBash',
  codemode: 'profiles.toolLabelCodemode',
  delegate_agent: 'profiles.toolLabelDelegateAgent',
  list_agents: 'profiles.toolLabelListAgents',
  ask_user: 'profiles.toolLabelAskUser',
  search_tools: 'profiles.toolLabelSearchTools',
  list_mcp_servers: 'profiles.toolLabelListMcpServers',
  generate_image: 'profiles.toolLabelImage',
  classify_text: 'profiles.toolLabelDecision',
  list_automations: 'profiles.toolLabelListAutomations',
  list_automation_runs: 'profiles.toolLabelListAutomationRuns',
  list_workspaces: 'profiles.toolLabelListWorkspaces',
  create_automation: 'profiles.toolLabelCreateAutomation',
  update_automation: 'profiles.toolLabelUpdateAutomation',
  delete_automation: 'profiles.toolLabelDeleteAutomation',
  run_automation: 'profiles.toolLabelRunAutomation',
  get_agent: 'profiles.toolLabelGetAgent',
  create_agent: 'profiles.toolLabelCreateAgent',
  update_agent: 'profiles.toolLabelUpdateAgent',
  update_team: 'profiles.toolLabelUpdateTeam',
}

export function profileToolLabelKey(tool: ProfileTool): MessageKey {
  return PROFILE_TOOL_LABEL_KEYS[tool]
}

export function profileToolLabel(tool: string, locale: Locale = 'en'): string {
  const key = PROFILE_TOOL_LABEL_KEYS[tool as ProfileTool]
  return key ? translate(locale, key) : tool
}

export function groupProfileTools(): ProfileToolGroup<ProfileTool>[]
export function groupProfileTools<T extends string>(tools: readonly T[]): ProfileToolGroup<T>[]
export function groupProfileTools(tools: readonly string[] = PROFILE_TOOLS): ProfileToolGroup<string>[] {
  const uniqueTools: string[] = []
  const seenInput = new Set<string>()
  for (const tool of tools) {
    if (seenInput.has(tool)) continue
    seenInput.add(tool)
    uniqueTools.push(tool)
  }

  const assigned = new Set<string>()
  const groups: ProfileToolGroup<string>[] = []

  for (const category of PROFILE_TOOL_CATEGORIES) {
    const members: string[] = []
    for (const candidate of category.tools) {
      if (!seenInput.has(candidate) || assigned.has(candidate)) continue
      assigned.add(candidate)
      members.push(candidate)
    }
    if (members.length > 0) {
      groups.push({
        id: category.id,
        label: category.label,
        description: category.description,
        tools: members,
      })
    }
  }

  const uncategorized = uniqueTools.filter(tool => !assigned.has(tool))
  if (uncategorized.length > 0) {
    groups.push({ ...OTHER_GROUP, tools: uncategorized })
  }

  return groups
}

export type ProfileSkillGroupId = 'pi' | 'shared' | 'other'
export type ProfileSkillGroup = {
  id: ProfileSkillGroupId
  label: string
  description: string
  skills: Skill[]
}

const SKILL_GROUPS: readonly { id: Exclude<ProfileSkillGroupId, 'other'>; label: string; description: string; source: string }[] = [
  { id: 'pi', label: 'Pi skills', description: 'From ~/.pi/agent/skills', source: 'Pi' },
  { id: 'shared', label: 'Shared skills', description: 'From ~/.agents/skills and user skill directories', source: 'User' },
]

export function groupProfileSkills(skills: readonly Skill[]): ProfileSkillGroup[] {
  const unique: Skill[] = []
  const seen = new Set<string>()
  for (const skill of skills) {
    if (seen.has(skill.id)) continue
    seen.add(skill.id)
    unique.push(skill)
  }

  const assigned = new Set<string>()
  const groups: ProfileSkillGroup[] = []
  for (const def of SKILL_GROUPS) {
    const members = unique.filter(skill => skill.source === def.source)
    if (members.length > 0) {
      for (const item of members) assigned.add(item.id)
      groups.push({ id: def.id, label: def.label, description: def.description, skills: members })
    }
  }

  const other = unique.filter(skill => !assigned.has(skill.id))
  if (other.length > 0) {
    groups.push({ id: 'other', label: 'Other skills', description: 'Additional skill directories', skills: other })
  }
  return groups
}

export type ProfileExtensionGroupId = 'tools' | 'hooks' | 'incompatible'
export type ProfileExtensionGroup = {
  id: ProfileExtensionGroupId
  label: string
  description: string
  collapsible?: boolean
  extensions: PiExtension[]
}

export function groupProfileExtensions(
  extensions: readonly PiExtension[],
  selectedIds: readonly string[] = [],
): ProfileExtensionGroup[] {
  const selected = new Set(selectedIds)
  const seen = new Set<string>()
  const toolExtensions: PiExtension[] = []
  const hookExtensions: PiExtension[] = []
  const incompatible: PiExtension[] = []

  for (const ext of extensions) {
    if (seen.has(ext.id)) continue
    seen.add(ext.id)
    if (ext.error || ext.compatibility === 'tui-only' || ext.compatibility === 'unsupported') {
      if (selected.has(ext.id)) incompatible.push(ext)
      continue
    }
    if (ext.tools.length > 0) toolExtensions.push(ext)
    else hookExtensions.push(ext)
  }

  const groups: ProfileExtensionGroup[] = []
  if (toolExtensions.length > 0) {
    groups.push({
      id: 'tools',
      label: 'Tool extensions',
      description: 'Provide tools for the agent',
      extensions: toolExtensions,
    })
  }
  if (hookExtensions.length > 0) {
    groups.push({
      id: 'hooks',
      label: 'Hooks & CLI scripts',
      description: 'No agent tools · event hooks or Pi CLI scripts',
      collapsible: true,
      extensions: hookExtensions,
    })
  }
  if (incompatible.length > 0) {
    groups.push({
      id: 'incompatible',
      label: 'Incompatible extensions',
      description: 'Skipped at runtime; uncheck to remove',
      extensions: incompatible,
    })
  }
  return groups
}

export type ProfileMcpGroupId = 'harness' | 'pi'
export type ProfileMcpGroup = {
  id: ProfileMcpGroupId
  label: string
  description: string
  servers: McpServer[]
}

export function groupProfileMcpServers(servers: readonly McpServer[]): ProfileMcpGroup[] {
  const seen = new Set<string>()
  const harness: McpServer[] = []
  const pi: McpServer[] = []

  for (const server of servers) {
    if (seen.has(server.name)) continue
    seen.add(server.name)
    if (server.source === 'pi') pi.push(server)
    else harness.push(server)
  }

  const groups: ProfileMcpGroup[] = []
  if (harness.length > 0) {
    groups.push({
      id: 'harness',
      label: 'Omatelier servers',
      description: 'Configured in Plugins → MCP servers',
      servers: harness,
    })
  }
  if (pi.length > 0) {
    groups.push({
      id: 'pi',
      label: 'Pi configuration',
      description: 'Discovered from ~/.pi/agent/mcp.json',
      servers: pi,
    })
  }
  return groups
}
