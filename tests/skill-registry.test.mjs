import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  fetchSkillRegistryCatalog,
  installRegistrySkill,
  SkillConflictError,
  uninstallRegistrySkill,
} from '../apps/server/skill-registry.ts'
import { DEFAULT_SKILL_DISCOVERY } from '../packages/protocol/index.ts'

test('Official Index, custom registry, conflict protection, and uninstall work end-to-end', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'skill-registry-test-'))
  let skillsShRequests = 0
  const registryServer = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url?.startsWith('/api/search')) {
      skillsShRequests++
      res.end(JSON.stringify({
        skills: [{
          name: 'search-fixture',
          source: 'acme/skills',
          description: 'Search fixture skill.',
        }],
      }))
      return
    }
    res.end(JSON.stringify({
      skills: [
        {
          name: 'custom-audit',
          description: 'Custom security audit skill.',
          maintainer: 'acme',
          installRef: 'acme/custom-audit@1.0.0',
          content: '---\nname: custom-audit\ndescription: Custom security audit skill.\n---\n\n# Custom Audit\n',
        },
      ],
    }))
  })
  await new Promise(resolve => registryServer.listen(0, '127.0.0.1', resolve))
  const { port } = registryServer.address()

  try {
    const policy = {
      ...DEFAULT_SKILL_DISCOVERY,
      installTarget: 'agents-workspace',
      registries: [
        { id: 'official', name: 'Official Index', kind: 'official', enabled: true },
        { id: 'skills-sh-test', name: 'skills.sh', kind: 'skills-sh', url: `http://127.0.0.1:${port}`, enabled: true },
        { id: 'custom-ok', name: 'Team Index', kind: 'custom', url: `http://127.0.0.1:${port}/index.json`, enabled: true },
        { id: 'custom-bad', name: 'Broken Index', kind: 'custom', url: 'http://127.0.0.1:1/unreachable.json', enabled: true },
      ],
    }

    const catalog = await fetchSkillRegistryCatalog(policy, new Set(), '', workspace)
    assert.equal(catalog.installTarget, 'agents-workspace')
    assert.ok(catalog.entries.some(entry => entry.name === 'research-discovery' && entry.sourceKind === 'official'))
    assert.ok(catalog.entries.some(entry => entry.name === 'custom-audit' && entry.sourceKind === 'custom'))
    assert.ok(!catalog.entries.some(entry => entry.sourceKind === 'skills-sh' || entry.name === 'search-fixture'))
    assert.equal(skillsShRequests, 0, 'empty query must not query skills.sh')
    assert.ok(catalog.warnings.some(warning => warning.startsWith('Broken Index:')))

    const searched = await fetchSkillRegistryCatalog(policy, new Set(), 'search', workspace)
    assert.equal(skillsShRequests, 1)
    assert.ok(searched.entries.some(entry => entry.name === 'search-fixture' && entry.sourceKind === 'skills-sh'))

    const customEntry = catalog.entries.find(entry => entry.name === 'custom-audit')
    assert.ok(customEntry)

    const installed = await installRegistrySkill({
      name: customEntry.name,
      sourceKind: customEntry.sourceKind,
      installRef: customEntry.installRef,
      content: customEntry.content,
    }, policy, workspace)
    const skillFile = await readFile(join(installed.installedPath, 'SKILL.md'), 'utf8')
    assert.match(skillFile, /# Custom Audit/)

    // Conflict protection: second install without overwrite must reject with 409 SkillConflictError
    await assert.rejects(
      () => installRegistrySkill({
        name: customEntry.name,
        sourceKind: customEntry.sourceKind,
        installRef: customEntry.installRef,
        content: customEntry.content,
      }, policy, workspace),
      error => error instanceof SkillConflictError && error.statusCode === 409,
    )

    // Installed flag reflects local presence
    const afterInstall = await fetchSkillRegistryCatalog(policy, new Set(['custom-audit']), '', workspace)
    assert.equal(afterInstall.entries.find(entry => entry.name === 'custom-audit')?.installed, true)

    // Uninstall removes the skill directory cleanly
    const removed = await uninstallRegistrySkill('custom-audit', policy, workspace)
    assert.equal(removed.removed, true)
    const removedAgain = await uninstallRegistrySkill('custom-audit', policy, workspace)
    assert.equal(removedAgain.removed, false)
  } finally {
    await new Promise(resolve => registryServer.close(resolve))
    await rm(workspace, { recursive: true, force: true })
  }
})
