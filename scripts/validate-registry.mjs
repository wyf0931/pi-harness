import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PROFILE_TOOLS } from '../packages/protocol/index.ts'

export const REGISTRY_FILES = [
  { file: 'registry/skills.json', kind: 'skill' },
  { file: 'registry/commands.json', kind: 'command' },
  { file: 'registry/mcp-servers.json', kind: 'mcp' },
  { file: 'registry/extensions.json', kind: 'extension' },
  { file: 'registry/agents.json', kind: 'agent' },
  { file: 'registry/teams.json', kind: 'team' },
]

export const BASELINE_AGENT_TOOLS = [
  'list_skills',
  'load_skill',
  'codemode',
  'search_tools',
  'list_mcp_servers',
]

const TEAM_MODES = new Set(['sequential', 'parallel', 'orchestrator'])
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i
const COMMAND_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/
const MCP_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const ALLOWED_EXT_FILES = new Set(['index.js', 'index.mjs', 'index.ts'])
const NPM_PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i
const NPM_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const SECRET_OR_PATH_RE = /\/Users\/|\/home\/[a-z]|aihot_actor=|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,}/i

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function validateSkillFrontmatter(content, expectedName, prefix) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)
  assert(match, `${prefix}: skill payload.content must start with YAML frontmatter (--- ... ---)`)
  const fm = match[1]
  const nameMatch = /^name:\s*(.+)$/m.exec(fm)
  const fmName = nameMatch?.[1]?.trim().replace(/^['"]|['"]$/g, '')
  assert(fmName === expectedName, `${prefix}: frontmatter name "${fmName ?? ''}" must match entry.name "${expectedName}"`)
  const descMatch = /^description:\s*(.+)$/m.exec(fm)
  const fmDesc = descMatch?.[1]?.trim()
  assert(Boolean(fmDesc), `${prefix}: frontmatter description must be non-empty`)
}

export function validateRegistryData(byKind, options = {}) {
  const profileTools = new Set(options.profileTools ?? PROFILE_TOOLS)
  const baselineTools = options.baselineTools ?? BASELINE_AGENT_TOOLS
  const agentsByName = new Map()
  const counts = {}

  for (const { file, kind } of REGISTRY_FILES) {
    const raw = byKind[kind]
    assert(raw && typeof raw === 'object', `${file}: root must be an object`)
    assert(raw.schemaVersion === 1, `${file}: schemaVersion must be 1`)
    assert(raw.kind === kind, `${file}: kind must be "${kind}"`)
    assert(Array.isArray(raw.entries) && raw.entries.length > 0, `${file}: entries must be a non-empty array`)

    const names = new Set()
    for (const [index, entry] of raw.entries.entries()) {
      const prefix = `${file} entries[${index}]`
      assert(entry && typeof entry === 'object', `${prefix}: must be an object`)
      assert(typeof entry.name === 'string' && entry.name.trim().length > 0, `${prefix}: name is required`)
      const key = entry.name.trim().toLowerCase()
      assert(!names.has(key), `${prefix}: duplicate entry name "${entry.name}"`)
      names.add(key)
      assert(typeof entry.description === 'string' && entry.description.trim().length > 0, `${prefix}: description is required`)
      assert(typeof entry.maintainer === 'string' && entry.maintainer.trim().length > 0, `${prefix}: maintainer is required`)
      assert(typeof entry.version === 'string' && entry.version.trim().length > 0, `${prefix}: version is required`)
      assert(typeof entry.installRef === 'string' && entry.installRef.trim().length > 0, `${prefix}: installRef is required`)
      assert(entry.payload && typeof entry.payload === 'object', `${prefix}: payload is required`)

      const serialized = JSON.stringify(entry)
      assert(!SECRET_OR_PATH_RE.test(serialized), `${prefix}: contains personal path, credential, or private actor parameter`)

      if (kind === 'skill') {
        assert(typeof entry.payload.content === 'string' && entry.payload.content.trim().length > 0, `${prefix}: skill payload.content is required`)
        validateSkillFrontmatter(entry.payload.content, entry.name, prefix)
      } else if (kind === 'command') {
        assert(COMMAND_NAME_RE.test(entry.name), `${prefix}: invalid command name "${entry.name}"`)
        assert(typeof entry.payload.body === 'string' && entry.payload.body.trim().length > 0, `${prefix}: command payload.body is required`)
      } else if (kind === 'mcp') {
        assert(MCP_NAME_RE.test(entry.name), `${prefix}: invalid MCP server name "${entry.name}"`)
        if (entry.payload.transport === 'stdio') {
          assert(typeof entry.payload.command === 'string' && entry.payload.command.trim().length > 0, `${prefix}: stdio command is required`)
          assert(Array.isArray(entry.payload.args), `${prefix}: stdio args must be an array`)
        } else if (entry.payload.transport === 'http') {
          assert(typeof entry.payload.url === 'string' && /^https?:\/\//i.test(entry.payload.url), `${prefix}: http url must be http(s)`)
        } else {
          throw new Error(`${prefix}: mcp transport must be "stdio" or "http"`)
        }
      } else if (kind === 'extension') {
        if (entry.payload.packageName !== undefined) {
          assert(typeof entry.payload.packageName === 'string' && NPM_PACKAGE_NAME_RE.test(entry.payload.packageName.trim()), `${prefix}: extension payload.packageName must be a valid npm package name`)
          if (entry.payload.version !== undefined) {
            assert(typeof entry.payload.version === 'string' && NPM_VERSION_RE.test(entry.payload.version.trim()), `${prefix}: extension payload.version must be a SemVer version`)
          }
        } else {
          assert(ALLOWED_EXT_FILES.has(entry.payload.filename), `${prefix}: extension filename must be one of ${[...ALLOWED_EXT_FILES].join(', ')}`)
          assert(typeof entry.payload.content === 'string' && entry.payload.content.trim().length > 0, `${prefix}: extension payload.content is required`)
        }
      } else if (kind === 'agent') {
        assert(typeof entry.payload.instructions === 'string' && entry.payload.instructions.trim().length > 0, `${prefix}: agent payload.instructions is required`)
        if (entry.payload.tools !== undefined) {
          assert(Array.isArray(entry.payload.tools), `${prefix}: agent payload.tools must be an array`)
          const seenTools = new Set()
          for (const tool of entry.payload.tools) {
            assert(typeof tool === 'string' && profileTools.has(tool), `${prefix}: unknown tool "${tool}" (must be in packages/protocol/index.ts PROFILE_TOOLS)`)
            assert(!seenTools.has(tool), `${prefix}: duplicate tool "${tool}" in agent payload.tools`)
            seenTools.add(tool)
          }
          for (const required of baselineTools) {
            assert(seenTools.has(required), `${prefix}: agent "${entry.name}" missing baseline tool "${required}" (required on all official agents)`)
          }
        }
        agentsByName.set(entry.name.trim(), entry)
      } else if (kind === 'team') {
        assert(TEAM_MODES.has(entry.payload.mode), `${prefix}: team payload.mode must be sequential, parallel, or orchestrator`)
        assert(typeof entry.payload.leader === 'string' && entry.payload.leader.trim().length > 0, `${prefix}: team payload.leader is required`)
        assert(!UUID_RE.test(entry.payload.leader), `${prefix}: team payload.leader must be a portable profile name, not a UUID`)
        assert(typeof entry.payload.workflow === 'string', `${prefix}: team payload.workflow must be a string`)
        assert(Array.isArray(entry.payload.members) && entry.payload.members.length >= 1 && entry.payload.members.length <= 8, `${prefix}: team payload.members must have 1–8 members`)
        const roles = new Set()
        for (const [mIdx, member] of entry.payload.members.entries()) {
          assert(member && typeof member === 'object', `${prefix}.members[${mIdx}]: must be an object`)
          assert(typeof member.agent === 'string' && member.agent.trim().length > 0 && !UUID_RE.test(member.agent), `${prefix}.members[${mIdx}]: portable agent name is required`)
          assert(typeof member.role === 'string' && member.role.trim().length > 0, `${prefix}.members[${mIdx}]: role is required`)
          const roleKey = member.role.trim().toLowerCase()
          assert(!roles.has(roleKey), `${prefix}.members[${mIdx}]: duplicate role "${member.role}"`)
          roles.add(roleKey)
          assert(typeof member.artifact === 'string' && member.artifact.trim().length > 0, `${prefix}.members[${mIdx}]: artifact is required`)
          assert(typeof member.handoff === 'string', `${prefix}.members[${mIdx}]: handoff must be a string`)
        }
        if (entry.payload.budget !== undefined) {
          const b = entry.payload.budget
          assert(b && typeof b === 'object' && !Array.isArray(b), `${prefix}.budget: must be an object`)
          for (const [k, max] of [['maxDurationMs', 86_400_000], ['maxTotalTokens', 100_000_000], ['maxDelegations', 100], ['maxChildTurns', 200]]) {
            if (b[k] !== undefined) {
              assert(Number.isInteger(b[k]) && b[k] >= 1 && b[k] <= max, `${prefix}.budget.${k}: must be integer 1..${max}`)
            }
          }
        }
      }
    }
    counts[kind] = raw.entries.length
  }

  // Cross-file Shift-Left check: teams.json references must match agents.json SSOT.
  const teams = byKind.team?.entries ?? []
  for (const [index, entry] of teams.entries()) {
    const prefix = `registry/teams.json entries[${index}] ("${entry.name}")`
    const leaderName = entry.payload.leader.trim()
    const leaderEntry = agentsByName.get(leaderName)
    assert(leaderEntry, `${prefix}: leader "${leaderName}" not found in registry/agents.json`)
    if (entry.payload.leaderRef !== undefined) {
      assert(
        entry.payload.leaderRef === leaderEntry.installRef,
        `${prefix}: leaderRef drift — got "${entry.payload.leaderRef}", expected "${leaderEntry.installRef}" (update registry/teams.json to match registry/agents.json)`,
      )
    }
    const rosterSet = new Set([leaderName])
    for (const [mIdx, member] of entry.payload.members.entries()) {
      const memberName = member.agent.trim()
      const memberEntry = agentsByName.get(memberName)
      assert(memberEntry, `${prefix}.members[${mIdx}]: agent "${memberName}" not found in registry/agents.json`)
      if (member.agentRef !== undefined) {
        assert(
          member.agentRef === memberEntry.installRef,
          `${prefix}.members[${mIdx}]: agentRef drift for "${memberName}" — got "${member.agentRef}", expected "${memberEntry.installRef}" (update registry/teams.json to match registry/agents.json)`,
        )
      }
      rosterSet.add(memberName)
    }
    if (entry.payload.recommendedAgents !== undefined) {
      assert(Array.isArray(entry.payload.recommendedAgents), `${prefix}: recommendedAgents must be an array`)
      const recSet = new Set(entry.payload.recommendedAgents.map(name => String(name).trim()))
      const missing = [...rosterSet].filter(name => !recSet.has(name))
      const extra = [...recSet].filter(name => !rosterSet.has(name))
      assert(
        missing.length === 0 && extra.length === 0,
        `${prefix}: recommendedAgents mismatch (missing: [${missing.join(', ')}], extra: [${extra.join(', ')}])`,
      )
    }
  }

  return counts
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const byKind = {}
  for (const { file, kind } of REGISTRY_FILES) {
    const fullPath = resolve(file)
    const text = await readFile(fullPath, 'utf8')
    assert(!SECRET_OR_PATH_RE.test(text), `${file}: contains personal path, credential, or private actor parameter`)
    byKind[kind] = JSON.parse(text)
  }
  const counts = validateRegistryData(byKind)
  for (const { file, kind } of REGISTRY_FILES) {
    console.log(`OK ${file} (${counts[kind]} entries)`)
  }
}
