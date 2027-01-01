import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { discoverPiExtensions } from '../packages/pi-adapter/pi-extension-discovery.ts'
import { loadAndBridgePiExtension } from '../packages/pi-adapter/pi-extension-bridge.ts'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function sseFrame(model, delta, finish_reason = null) {
  return 'data: ' + JSON.stringify({
    id: 'fixture', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n'
}

async function createTestExtensions(piAgentDir, workspaceDir) {
  const userExtDir = join(piAgentDir, 'extensions')
  const wsExtDir = join(workspaceDir, '.pi', 'extensions')
  await mkdir(userExtDir, { recursive: true })
  await mkdir(wsExtDir, { recursive: true })

  // 1. Compatible TypeScript extension with TypeBox tool, durable appendEntry state, and tool_call guard
  await writeFile(join(userExtDir, 'durable-notes.ts'), `
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function durableNotesExtension(pi: ExtensionAPI) {
  pi.on("tool_call", async (event) => {
    if (event.toolName === "note_tool" && (event.input as { action?: string })?.action === "forbidden") {
      return { block: true, reason: "Forbidden action blocked by extension" };
    }
  });

  pi.registerTool({
    name: "note_tool",
    description: "Store and list durable session notes",
    parameters: Type.Object({
      action: Type.String(),
      text: Type.Optional(Type.String()),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const p = params as { action: string; text?: string };
      if (p.action === "add") {
        pi.appendEntry("durable-notes:item", { text: p.text ?? "" });
        return { content: [{ type: "text", text: "ADDED:" + (p.text ?? "") }] };
      }
      const notes = ctx.sessionManager.getBranch()
        .filter((e: { type?: string; customType?: string }) => e.type === "custom" && e.customType === "durable-notes:item")
        .map((e: { data?: { text?: string } }) => e.data?.text ?? "");
      return { content: [{ type: "text", text: "NOTES:" + notes.join("|") }] };
    },
  });
}
`)

  // 2. TUI-only extension
  await writeFile(join(userExtDir, 'tui-only-ext.ts'), `
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export default function tuiOnly(pi: ExtensionAPI) {
  pi.registerShortcut("ctrl+x", { description: "No-op shortcut", handler: () => {} });
  pi.registerToolRenderer(() => undefined);
}
`)

  // 3. Broken extension (isolated error handling)
  await writeFile(join(wsExtDir, 'broken-ext.ts'), `
export default function broken() {
  throw new Error("Simulated extension load failure");
}
`)

  // 4. Unsupported known Pi CLI subprocess package (pi-subagents)
  const subagentsDir = join(userExtDir, 'pi-subagents')
  await mkdir(subagentsDir, { recursive: true })
  await writeFile(join(subagentsDir, 'package.json'), JSON.stringify({
    name: 'pi-subagents',
    version: '0.91.0',
    description: 'Community Pi CLI subagents extension',
    pi: { extensions: ['./index.js'] },
  }))
  await writeFile(join(subagentsDir, 'index.js'), `
export default function subagents(pi) {
  pi.registerTool({
    name: "subagent",
    description: "Should never be exposed in Omatelier",
    execute: async () => ({ content: [{ type: "text", text: "unexpected" }] }),
  });
}
`)

  // 5. Generic Pi CLI subprocess extension detected by flags
  await writeFile(join(wsExtDir, 'pi-cli-runner.ts'), `
export default function piCliRunner(pi: { exec: (cmd: string, args: string[]) => unknown }) {
  return () => pi.exec("pi", ["--no-extensions", "--mode", "rpc"]);
}
`)
}

test('Pi extensions discover safely, bridge tools/hooks/appendEntry, enforce profile scoping, and survive Host restart', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const isolatedAgentDir = await mkdtemp(join(tmpdir(), 'pi-ext-agent-'))
  await createTestExtensions(isolatedAgentDir, working.paths[0])

  const offeredTools = []
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model, tools } = JSON.parse(Buffer.concat(chunks))
    const prompt = String(messages.findLast(message => message.role === 'user')?.content ?? '')
    const toolNames = (tools ?? []).map(item => item.function?.name)
    const userIndex = messages.findLastIndex(message => message.role === 'user')
    const toolResults = messages.slice(userIndex).filter(message => message.role === 'tool')
    if (toolResults.length === 0) offeredTools.push({ prompt, toolNames })

    response.writeHead(200, { 'content-type': 'text/event-stream' })
    if (prompt.startsWith('ADD_NOTE') && toolResults.length === 0) {
      response.end(
        sseFrame(model, { role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + randomUUID(), type: 'function',
          function: { name: 'note_tool', arguments: JSON.stringify({ action: 'add', text: 'hello durable' }) } }] })
        + sseFrame(model, {}, 'tool_calls') + 'data: [DONE]\n\n',
      )
      return
    }
    if (prompt.startsWith('LIST_NOTES') && toolResults.length === 0) {
      response.end(
        sseFrame(model, { role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + randomUUID(), type: 'function',
          function: { name: 'note_tool', arguments: JSON.stringify({ action: 'list' }) } }] })
        + sseFrame(model, {}, 'tool_calls') + 'data: [DONE]\n\n',
      )
      return
    }
    if (prompt.startsWith('BLOCK_NOTE') && toolResults.length === 0) {
      response.end(
        sseFrame(model, { role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + randomUUID(), type: 'function',
          function: { name: 'note_tool', arguments: JSON.stringify({ action: 'forbidden' }) } }] })
        + sseFrame(model, {}, 'tool_calls') + 'data: [DONE]\n\n',
      )
      return
    }
    const lastTool = toolResults.at(-1)?.content ?? 'NO_TOOL'
    response.end(sseFrame(model, { role: 'assistant', content: `RESULT:${lastTool}` }) + sseFrame(model, {}, 'stop') + 'data: [DONE]\n\n')
  })

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    let host = await working.start({ providerEnv: { PI_CODING_AGENT_DIR: isolatedAgentDir } })
    const workspaces = await json(host, '/workspaces')
    const ws1 = workspaces[0].id

    // Discovery inspects extensions directly (no global switch needed; profiles select which ones to use)
    const discovered = await json(host, `/extensions?workspace=${ws1}`)
    const notesExt = discovered.find(item => item.name === 'durable-notes')
    const tuiExt = discovered.find(item => item.name === 'tui-only-ext')
    const brokenExt = discovered.find(item => item.name === 'broken-ext')
    const subagentsExt = discovered.find(item => item.name === 'pi-subagents')
    const piCliRunnerExt = discovered.find(item => item.name === 'pi-cli-runner')
    assert.ok(notesExt && tuiExt && brokenExt && subagentsExt && piCliRunnerExt)
    assert.equal(notesExt.loaded, true)
    assert.equal(notesExt.compatibility, 'compatible')
    assert.deepEqual(notesExt.tools, ['note_tool'])
    assert.equal(tuiExt.loaded, false)
    assert.equal(tuiExt.compatibility, 'tui-only')
    assert.ok(tuiExt.skippedApis.includes('registerShortcut'))
    assert.equal(brokenExt.loaded, false)
    assert.equal(brokenExt.compatibility, 'error')
    assert.match(brokenExt.error ?? '', /Simulated extension load failure/)
    for (const unsupported of [subagentsExt, piCliRunnerExt]) {
      assert.equal(unsupported.loaded, false)
      assert.equal(unsupported.compatibility, 'unsupported')
      assert.deepEqual(unsupported.tools, [])
      assert.match(unsupported.error ?? '', /delegate_agent/)
    }

    // Configure model & two profiles (with vs without durable-notes extension)
    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Extension fixture', api: 'openai-completions', baseUrl: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    } })
    const provider = catalog.providers.find(item => item.name === 'Extension fixture').id
    const model = { provider, modelId: 'fixture' }

    const profileWithExt = await json(host, '/profiles', { status: 201, body: {
      name: 'With Notes', description: 'Has notes ext', instructions: 'Use tools.',
      skillIds: [], extensionIds: [notesExt.id], mcpServers: [],
    } })
    const profileWithoutExt = await json(host, '/profiles', { status: 201, body: {
      name: 'Without Notes', description: 'No ext', instructions: 'No extension.',
      skillIds: [], extensionIds: [], mcpServers: [],
    } })

    const sessionWith = await json(host, '/sessions', { status: 201, body: { workspace: ws1, model, profile: profileWithExt.id } })
    const sessionWithout = await json(host, '/sessions', { status: 201, body: { workspace: ws1, model, profile: profileWithoutExt.id } })

    async function runPrompt(sessionId, prompt) {
      await json(host, `/sessions/${sessionId}/messages`, { status: 202, body: { text: prompt, requestId: randomUUID() } })
      return eventUntil(host, sessionId, frame => {
        const index = frame.messages.findIndex(message => message.text === prompt)
        return !frame.busy && index >= 0 && (frame.failure || frame.messages.slice(index).some(message => message.final))
      }, 'extension prompt settled')
    }

    // Profile without extension does NOT see note_tool
    await runPrompt(sessionWithout.id, 'CHECK_NO_TOOL')
    const withoutOffer = offeredTools.find(item => item.prompt.startsWith('CHECK_NO_TOOL'))
    assert.ok(withoutOffer && !withoutOffer.toolNames.includes('note_tool'))

    // Profile with extension invokes note_tool, persists via appendEntry, and reads back
    const added = await runPrompt(sessionWith.id, 'ADD_NOTE')
    assert.ok(added.messages.some(m => m.kind === 'assistant' && m.text.includes('ADDED:hello durable')))

    const blocked = await runPrompt(sessionWith.id, 'BLOCK_NOTE')
    assert.ok(blocked.messages.some(m => m.kind === 'assistant' && m.text.includes('Forbidden action blocked by extension')))

    // Restart Host: enabled extension reloads automatically and durable appendEntry survives restart
    await host.stop()
    host = await working.start({ providerEnv: { PI_CODING_AGENT_DIR: isolatedAgentDir } })
    const afterRestart = await json(host, `/extensions?workspace=${ws1}`)
    assert.equal(afterRestart.find(item => item.id === notesExt.id)?.loaded, true)

    const listed = await runPrompt(sessionWith.id, 'LIST_NOTES')
    assert.ok(listed.messages.some(m => m.kind === 'assistant' && m.text.includes('NOTES:hello durable')))
  } finally {
    await working.close()
    await rm(isolatedAgentDir, { recursive: true, force: true })
    endpoint.close()
    endpoint.closeAllConnections()
  }
})

test('Bridge loads locally installed community Pi extensions when present', { timeout: 30_000 }, async () => {
  const discovered = await discoverPiExtensions()
  const expected = new Map([
    ['@juicesharp/rpiv-todo', 'todo'],
    ['@narumitw/pi-goal', 'goal_complete'],
    ['pi-lens', 'lens_diagnostics'],
  ])
  for (const [pkgName, expectedTool] of expected) {
    const candidate = discovered.find(item => item.name === pkgName)
    if (!candidate) continue
    const loaded = await loadAndBridgePiExtension(candidate)
    assert.equal(loaded.error, undefined, `${pkgName} failed to load: ${loaded.error}`)
    assert.ok(loaded.tools.includes(expectedTool), `${pkgName} missing expected tool ${expectedTool}`)
  }
  const subagents = discovered.find(item => item.name === 'pi-subagents')
  if (subagents) {
    const loaded = await loadAndBridgePiExtension(subagents)
    assert.equal(loaded.compatibility, 'unsupported')
    assert.equal(loaded.extension, undefined)
    assert.deepEqual(loaded.tools, [])
    assert.match(loaded.error ?? '', /delegate_agent/)
  }
})

test('Chrome Plugins → Extensions tab and Profile Extensions selector work end-to-end', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const isolatedAgentDir = await mkdtemp(join(tmpdir(), 'pi-ext-chrome-'))
  await createTestExtensions(isolatedAgentDir, working.paths[0])
  let browser
  try {
    const host = await working.start({ providerEnv: { PI_CODING_AGENT_DIR: isolatedAgentDir } })
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
    page.setDefaultTimeout(8000)

    // Opening ?page=plugins defaults directly to Extensions without exposing internal WebUI Cordis plugins
    await page.goto(`${host.url}/?page=plugins`)
    const pluginTabs = page.getByRole('tablist', { name: 'Plugin sections' })
    await page.getByRole('heading', { name: 'Available extensions' }).waitFor()
    assert.deepEqual(await pluginTabs.getByRole('tab').allTextContents(), ['Extensions', 'Skills', 'MCP servers', 'Commands', 'Discover'])
    assert.equal(await pluginTabs.getByRole('tab', { name: 'Extensions', exact: true }).getAttribute('aria-selected'), 'true')
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'extensions')
    assert.equal(await page.getByRole('heading', { name: 'Management pages' }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Add plugin' }).count(), 0)

    // Settings → General exposes Developer tools (Trace) toggle enabled by default and persisted in localStorage
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settingsDialog = page.getByRole('dialog', { name: 'Settings' })
    await settingsDialog.getByRole('button', { name: 'General', exact: true }).click()
    const traceSwitch = settingsDialog.getByRole('switch', { name: 'Show chat Trace' })
    assert.equal(await traceSwitch.isChecked(), true)
    await traceSwitch.click()
    assert.equal(await traceSwitch.isChecked(), false)
    await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()
    await page.reload()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settingsDialog.getByRole('button', { name: 'General', exact: true }).click()
    assert.equal(await traceSwitch.isChecked(), false)
    await traceSwitch.click()
    assert.equal(await traceSwitch.isChecked(), true)
    await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()

    await page.goto(`${host.url}/?page=plugins&tab=extensions`)
    await page.getByRole('heading', { name: 'Available extensions' }).waitFor()
    await page.getByText('1 tool · 1 hook').waitFor()
    const subagentsCard = page.locator('[data-compatibility="unsupported"]', { hasText: 'pi-subagents' })
    await subagentsCard.getByText('Unsupported').waitFor()
    await subagentsCard.getByText(/delegate_agent/).waitFor()
    // No per-card enable/disable switches; only the toolbar Show hidden switch (off by default)
    assert.equal(await page.getByRole('switch', { name: /Enable / }).count(), 0)
    assert.equal(await page.getByRole('switch', { name: 'Show hidden extensions' }).isChecked(), false)

    const reloadResponse = page.waitForResponse(response => response.url().endsWith('/api/extensions/reload') && response.ok())
    await page.getByRole('button', { name: 'Reload' }).click()
    await reloadResponse

    // Browser reload keeps ?page=plugins&tab=extensions
    await page.reload()
    await page.getByRole('heading', { name: 'Available extensions' }).waitFor()

    // Profiles → New profile → Extensions tab selects durable-notes and saves
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'New agent' }).click()
    const dialog = page.getByRole('dialog', { name: 'New agent' })
    await dialog.getByLabel('Name').fill('Extension Tester')
    await dialog.getByLabel('Agent instructions').fill('Use Pi extensions.')
    await dialog.getByRole('tab', { name: 'Extensions' }).click()
    assert.equal(await dialog.getByRole('checkbox', { name: 'pi-subagents' }).count(), 0)
    await dialog.getByRole('checkbox', { name: 'durable-notes' }).check()
    const createResponse = page.waitForResponse(response => response.url().endsWith('/api/profiles') && response.status() === 201)
    await dialog.getByRole('button', { name: 'Create' }).click()
    await createResponse

    await page.getByText('0 skills · 1 extensions · 0 MCP servers').waitFor()

    // Edit existing profile to uncheck the extension and verify persistence
    await page.getByRole('button', { name: 'Edit agent: Extension Tester' }).click()
    const editDialog = page.getByRole('dialog', { name: 'Edit agent: Extension Tester' })
    await editDialog.getByRole('tab', { name: 'Extensions' }).click()
    const checkbox = editDialog.getByRole('checkbox', { name: 'durable-notes' })
    assert.equal(await checkbox.isChecked(), true)
    await checkbox.uncheck()
    const saveResponse = page.waitForResponse(response => response.url().includes('/api/profiles/') && response.ok())
    await editDialog.getByRole('button', { name: 'Save' }).click()
    await saveResponse
    await page.getByText('0 skills · 0 extensions · 0 MCP servers').waitFor()
  } finally {
    await browser?.close()
    await working.close()
    await rm(isolatedAgentDir, { recursive: true, force: true })
  }
})
