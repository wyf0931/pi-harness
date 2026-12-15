import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { eventUntil, fixture, json } from './host.mjs'

test('Qwen settings, workspace creation, Pi skills, MCP tools, and scheduled run persist through restart', { timeout: 150_000 }, async () => {
  const working = await fixture()
  try {
    let host = await working.start()
    const models = await json(host, '/models')
    assert.equal(models.providers[0].id, models.selected.provider)
    assert.match(models.providers[0].name, /qwen/i)
    assert.equal(models.selected.modelId, 'qwen3.8-flash')
    assert.deepEqual(models.managedProviders, [])
    const withDeepseek = await json(host, '/models/provider', { body: { provider: 'deepseek', fields: {}, add: true } })
    assert.deepEqual(withDeepseek.managedProviders, ['deepseek'])
    const unlistedDeepseek = await json(host, '/models/provider', { body: { provider: 'deepseek', unlist: true } })
    assert.deepEqual(unlistedDeepseek.managedProviders, [])
    const managed = await json(host, '/models/provider', { body: { provider: models.selected.provider, fields: {}, add: true } })
    assert.deepEqual(managed.managedProviders, [models.selected.provider])
    assert.ok(models.providers.length > 20)
    assert.equal(models.providers[0].configured, true)
    assert.ok(models.providers[0].fields.some(field => field.id === 'key'))
    assert.ok(models.providers[0].fields.every(field => !('value' in field)))
    await json(host, '/models/default', { body: models.selected })
    assert.equal((await stat(join(working.data, 'preferences.json'))).mode & 0o777, 0o600)

    const path = join(working.projects, 'fresh')
    const workspace = await json(host, '/workspaces', { body: { path, label: 'Fresh project', create: true }, status: 201 })
    assert.ok((await stat(path)).isDirectory())
    await mkdir(join(path, '.agents', 'skills', 'test-skill'), { recursive: true })
    await writeFile(join(path, '.agents', 'skills', 'test-skill', 'SKILL.md'),
      '---\nname: test-skill\ndescription: Work with the example\n---\nDescribe this workspace.')
    const skills = await json(host, `/skills?workspace=${workspace.id}`)
    const skill = skills.find(item => item.name === 'test-skill')
    assert.equal(skill.source, 'Workspace')
    assert.match((await json(host, `/skills/${skill.id}?workspace=${workspace.id}`)).content, /Describe this workspace/)

    const imported = await json(host, '/mcp')
    assert.equal(imported.servers.find(item => item.name === 'installed_files').source, 'pi')
    const file = join(path, 'agent-output.txt')
    const marker = 'OHMYAGENT-MCP-128'
    await writeFile(file, marker)
    await json(host, '/mcp', { body: { name: 'added_files', transport: 'stdio', command: process.execPath,
      args: [working.mcpScript, file], env: {} }, status: 201 })
    const [defaultProfile] = await json(host, '/profiles')
    await json(host, '/profiles/default', { body: {
      description: defaultProfile.description, instructions: defaultProfile.instructions,
      inheritSkills: true, inheritExtensions: true, skillIds: [], extensionIds: [], mcpServers: ['added_files'],
    } })
    const session = await json(host, '/sessions', { body: { workspace: workspace.id }, status: 201 })
    const { servers } = await json(host, '/mcp')
    const mounted = servers.find(item => item.name === 'added_files')
    const [tool] = mounted.tools
    assert.ok(tool?.includes('read_fixture'))
    await json(host, `/sessions/${session.id}/messages`, { body: {
      text: `You must call the ${tool} tool with empty arguments. Then return its exact result text.`, requestId: randomUUID(),
    }, status: 202 })
    const done = await eventUntil(host, session.id, frame => !frame.busy && (frame.failure || frame.messages.some(item => item.kind === 'assistant')))
    assert.equal(done.failure, undefined)
    assert.ok(done.messages.some(item => item.kind === 'tool' && item.name === tool && item.status === 'done' && item.text === marker))
    assert.ok(done.messages.some(item => item.kind === 'assistant' && item.text.includes(marker)))

    const automation = await json(host, '/automations', { body: {
      name: 'Report status', prompt: 'Reply with exactly AUTOMATION_READY.', intervalMinutes: 30, workspace: workspace.id,
    }, status: 201 })
    const scheduled = await json(host, `/automations/${automation.id}`, { body: { action: 'run' } })
    const run = scheduled.find(item => item.id === automation.id)
    assert.ok(run.lastSession)
    const report = await eventUntil(host, run.lastSession, frame => !frame.busy && (frame.failure || frame.messages.some(item => item.kind === 'assistant')))
    assert.match(report.messages.at(-1).text, /AUTOMATION_READY/)
    await json(host, `/automations/${automation.id}`, { body: { action: 'enable', enabled: false } })
    await host.stop()
    host = await working.start()
    const restoredModels = await json(host, '/models')
    assert.deepEqual(restoredModels.selected, models.selected)
    assert.deepEqual(restoredModels.managedProviders, managed.managedProviders)
    assert.equal((await json(host, '/workspaces')).find(item => item.id === workspace.id).label, 'Fresh project')
    const restored = (await json(host, '/automations')).find(item => item.id === automation.id)
    assert.equal(restored.lastSession, run.lastSession)
    assert.equal(restored.enabled, false)
    const [reloadedDefault] = await json(host, '/profiles')
    assert.deepEqual(reloadedDefault.mcpServers, ['added_files'])
    const resumed = await json(host, '/mcp')
    assert.ok(resumed.servers.find(item => item.name === 'added_files').tools.includes(tool))
    const prefs = JSON.parse(await readFile(join(working.data, 'preferences.json'), 'utf8'))
    assert.ok(prefs.defaultProfile.mcpServers.includes('added_files'))
  } finally { await working.close() }
})
