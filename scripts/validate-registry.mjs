import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const FILES = [
  { file: 'registry/skills.json', kind: 'skill' },
  { file: 'registry/commands.json', kind: 'command' },
  { file: 'registry/mcp-servers.json', kind: 'mcp' },
  { file: 'registry/extensions.json', kind: 'extension' },
  { file: 'registry/agents.json', kind: 'agent' },
  { file: 'registry/teams.json', kind: 'team' },
]
const TEAM_MODES = new Set(['sequential', 'parallel', 'orchestrator'])
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i

const COMMAND_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/
const MCP_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const ALLOWED_EXT_FILES = new Set(['index.js', 'index.mjs', 'index.ts'])
const NPM_PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i
const NPM_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

for (const { file, kind } of FILES) {
  const fullPath = resolve(file)
  const text = await readFile(fullPath, 'utf8')
  assert(!/\/Users\/|\/home\/[a-z]|aihot_actor=|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,}/i.test(text), `${file}: contains personal path, credential, or private actor parameter`)
  const raw = JSON.parse(text)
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

    if (kind === 'skill') {
      assert(typeof entry.payload.content === 'string' && entry.payload.content.trim().length > 0, `${prefix}: skill payload.content is required`)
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
      }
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
  console.log(`OK ${file} (${raw.entries.length} entries)`)
}
