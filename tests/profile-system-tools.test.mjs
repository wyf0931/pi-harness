import { strict as assert } from 'node:assert'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import { manageProfiles } from '../apps/server/profiles.ts'

test('system built-in tools are strictly gated per profile and reflected accurately in instructions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-system-tools-'))
  const wsPath = join(dir, 'ws')
  await mkdtemp(join(dir, 'ws-'))
  const { mkdir } = await import('node:fs/promises')
  await mkdir(wsPath, { recursive: true })
  await writeFile(join(wsPath, 'hello.txt'), 'hi\n')

  const store = await openPreferences(join(dir, 'preferences.json'))
  const workspace = { id: 'ws1', label: 'WS1', path: wsPath }
  await store.update(draft => {
    draft.workspaces = [workspace]
    draft.defaultWorkspace = workspace.id
  })
  const profiles = manageProfiles(store)
  const modelManager = await configureModels(store)
  const pi = await openPi(
    join(dir, 'state.sqlite'),
    () => [workspace],
    true,
    modelManager,
    store,
    async () => [],
    () => workspace.id,
  )

  try {
    const inspectAgent = async (name, tools) => {
      const profile = await profiles.add({
        name,
        description: `${name} profile`,
        instructions: 'BASE_INSTRUCTIONS',
        skillIds: [],
        extensionIds: [],
        mcpServers: [],
        tools,
      })
      assert.ok(profile)
      const session = await pi.create(workspace, profile)
      const conv = await pi.find(session.id)
      assert.ok(conv)
      const agent = await conv.agent(BACKGROUND_CONTEXT)
      return {
        callable: agent.callable.map(tool => tool.name),
        instructions: agent.instructions ?? '',
      }
    }

    // 1. Minimal profile with only `read` must NOT expose any of the 5 system tools or their guidance.
    const minimal = await inspectAgent('Minimal', ['read'])
    assert.deepEqual(minimal.callable, ['read'])
    assert.doesNotMatch(minimal.instructions, /list_skills|load_skill|list_agents|delegate_agent/)

    // 2. Empty tools profile exposes zero built-in tools.
    const empty = await inspectAgent('Empty', [])
    assert.deepEqual(empty.callable, [])
    assert.equal(empty.instructions, 'BASE_INSTRUCTIONS')

    // 3. `list_skills` alone exposes list_skills but NOT load_skill, and instructions mention only list_skills.
    const skillsListOnly = await inspectAgent('SkillsListOnly', ['list_skills'])
    assert.deepEqual(skillsListOnly.callable, ['list_skills'])
    assert.match(skillsListOnly.instructions, /list_skills/)
    assert.doesNotMatch(skillsListOnly.instructions, /load_skill/)

    // 4. `load_skill` alone exposes load_skill but NOT list_skills, and instructions mention only load_skill.
    const skillsLoadOnly = await inspectAgent('SkillsLoadOnly', ['load_skill'])
    assert.deepEqual(skillsLoadOnly.callable, ['load_skill'])
    assert.match(skillsLoadOnly.instructions, /load_skill/)
    assert.doesNotMatch(skillsLoadOnly.instructions, /list_skills/)

    // 5. `list_agents` alone exposes list_agents but NOT delegate_agent, and instructions mention only list_agents.
    const agentsListOnly = await inspectAgent('AgentsListOnly', ['list_agents'])
    assert.deepEqual(agentsListOnly.callable, ['list_agents'])
    assert.match(agentsListOnly.instructions, /list_agents/)
    assert.doesNotMatch(agentsListOnly.instructions, /delegate_agent/)

    // 6. `delegate_agent` alone exposes delegate_agent but NOT list_agents, and instructions mention only delegate_agent.
    const delegateOnly = await inspectAgent('DelegateOnly', ['delegate_agent'])
    assert.deepEqual(delegateOnly.callable, ['delegate_agent'])
    assert.match(delegateOnly.instructions, /delegate_agent/)
    assert.doesNotMatch(delegateOnly.instructions, /list_agents/)

    // 7. `list_workspace_files` and `publish_artifact` can be enabled independently.
    const workspaceOnly = await inspectAgent('WorkspaceOnly', ['list_workspace_files'])
    assert.deepEqual(workspaceOnly.callable, ['list_workspace_files'])

    const publishOnly = await inspectAgent('PublishOnly', ['publish_artifact'])
    assert.deepEqual(publishOnly.callable, ['publish_artifact'])
  } finally {
    await pi.close()
    await rm(dir, { recursive: true, force: true })
  }
})
