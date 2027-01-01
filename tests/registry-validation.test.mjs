import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { BASELINE_AGENT_TOOLS, REGISTRY_FILES, validateRegistryData } from '../scripts/validate-registry.mjs'

async function loadLiveRegistry() {
  const byKind = {}
  for (const { file, kind } of REGISTRY_FILES) {
    byKind[kind] = JSON.parse(await readFile(resolve(file), 'utf8'))
  }
  return byKind
}

test('live official registry passes all Shift-Left structural invariants (#222)', async () => {
  const byKind = await loadLiveRegistry()
  const counts = validateRegistryData(byKind)
  assert.equal(counts.skill, 44)
  assert.equal(counts.agent, 14)
  assert.equal(counts.command, 3)
  assert.equal(counts.team, 2)
  assert.ok(BASELINE_AGENT_TOOLS.includes('codemode'))
  assert.ok(BASELINE_AGENT_TOOLS.includes('list_mcp_servers'))
})

test('validateRegistryData rejects real past mistake classes (#222)', async () => {
  const base = await loadLiveRegistry()

  // 1. Drifted team.payload.leaderRef
  {
    const copy = structuredClone(base)
    copy.team.entries[0].payload.leaderRef = 'official/agent-chief-of-staff@1.2.0'
    assert.throws(
      () => validateRegistryData(copy),
      /leaderRef drift.*official\/agent-chief-of-staff@1\.2\.0.*expected "official\/agent-chief-of-staff@2\.0\.1"/,
    )
  }

  // 2. Drifted member.agentRef
  {
    const copy = structuredClone(base)
    const coderMember = copy.team.entries[1].payload.members.find(m => m.agent === 'coder')
    coderMember.agentRef = 'official/agent-coder@1.4.0'
    assert.throws(
      () => validateRegistryData(copy),
      /agentRef drift for "coder".*official\/agent-coder@1\.4\.0.*expected "official\/agent-coder@2\.0\.1"/,
    )
  }

  // 3. Unknown tool in agent.payload.tools
  {
    const copy = structuredClone(base)
    copy.agent.entries[0].payload.tools.push('nonexistent_magic_tool')
    assert.throws(
      () => validateRegistryData(copy),
      /unknown tool "nonexistent_magic_tool"/,
    )
  }

  // 4. Duplicate tool in agent.payload.tools
  {
    const copy = structuredClone(base)
    copy.agent.entries[0].payload.tools.push('read')
    assert.throws(
      () => validateRegistryData(copy),
      /duplicate tool "read"/,
    )
  }

  // 5. Missing baseline tool on an official agent
  {
    const copy = structuredClone(base)
    copy.agent.entries[0].payload.tools = copy.agent.entries[0].payload.tools.filter(t => t !== 'list_mcp_servers')
    assert.throws(
      () => validateRegistryData(copy),
      /missing baseline tool "list_mcp_servers"/,
    )
  }

  // 6. Orphaned / mismatched recommendedAgents on team
  {
    const copy = structuredClone(base)
    copy.team.entries[1].payload.recommendedAgents.push('Project Manager')
    assert.throws(
      () => validateRegistryData(copy),
      /recommendedAgents mismatch.*extra: \[Project Manager\]/,
    )
  }

  // 7. Skill missing YAML frontmatter
  {
    const copy = structuredClone(base)
    copy.skill.entries[0].payload.content = '# No frontmatter\nJust markdown.\n'
    assert.throws(
      () => validateRegistryData(copy),
      /YAML frontmatter/,
    )
  }

  // 8. Skill frontmatter name mismatch
  {
    const copy = structuredClone(base)
    copy.skill.entries[0].payload.content = copy.skill.entries[0].payload.content.replace(
      `name: ${copy.skill.entries[0].name}`,
      'name: wrong-skill-name',
    )
    assert.throws(
      () => validateRegistryData(copy),
      /frontmatter name "wrong-skill-name" must match entry\.name/,
    )
  }
})
