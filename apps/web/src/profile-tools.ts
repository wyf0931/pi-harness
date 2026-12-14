import { PROFILE_TOOLS } from '../../../packages/protocol/index.ts'
import type { ProfileTool } from '../../../packages/protocol/index.ts'

export type ProfileToolGroupId = 'read' | 'write' | 'script' | 'discovery' | 'models' | 'other'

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
 * user-facing capability so entries are never duplicated across groups (`codemode` in
 * Script, `search_tools` in Discovery, `generate_image` and `classify_text` in Models).
 *
 * Uncategorized rule: any tool not matched by an explicit category is collected once
 * into a trailing `Other` group (omitted when empty) so new tools stay discoverable.
 */
export const PROFILE_TOOL_CATEGORIES: readonly ToolCategoryDefinition[] = [
  {
    id: 'read',
    label: 'Read',
    description: 'Read files and search the workspace',
    tools: ['read', 'grep', 'find', 'ls'],
  },
  {
    id: 'write',
    label: 'Write',
    description: 'Create and edit workspace files',
    tools: ['write', 'edit'],
  },
  {
    id: 'script',
    label: 'Script',
    description: 'Run shell commands and sandbox scripts',
    tools: ['bash', 'codemode'],
  },
  {
    id: 'discovery',
    label: 'Discovery',
    description: 'Find and load MCP tools on demand',
    tools: ['search_tools'],
  },
  {
    id: 'models',
    label: 'Models',
    description: 'Requires CodeMode and Settings → Models',
    tools: ['generate_image', 'classify_text'],
  },
]

const OTHER_GROUP = {
  id: 'other' as const,
  label: 'Other',
  description: 'Additional tools',
}

const TOOL_LABELS: Partial<Record<ProfileTool, string>> = {
  generate_image: 'Image generation',
  classify_text: 'Decision model',
}

export function profileToolLabel(tool: string): string {
  return TOOL_LABELS[tool as ProfileTool] ?? tool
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
