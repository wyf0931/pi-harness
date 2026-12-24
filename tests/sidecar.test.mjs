import { strict as assert } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

test('Bun single-file sidecar runs `oma webui` with embedded assets, CodeMode worker, Pi Extensions, and clean error/exit handling', { timeout: 180_000 }, async () => {
  const binary = resolve('dist/release/oma')
  if (!process.env.OHMYAGENT_TEST_PREBUILT) {
    execFileSync('npm', ['run', 'build:sidecar'], { stdio: 'inherit' })
  }
  assert.ok(existsSync(binary), 'Expected compiled binary at dist/release/oma')

  const temp = await mkdtemp(join(tmpdir(), 'ohmyagent-cli-test-'))
  const isolatedBin = join(temp, 'oma')
  const work = join(temp, 'work')
  const data = join(temp, 'data')
  const piHome = join(temp, 'pi-home')
  const extDir = join(piHome, 'extensions')
  const children = []
  let browser

  // Controlled OpenAI-compatible provider that exercises BOTH:
  // 1) a community Pi Extension tool loaded inside the standalone Bun binary
  // 2) CodeMode QuickJS WASM worker thread inside the standalone Bun binary
  let step = 0
  const provider = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const payload = JSON.parse(body)
    assert.equal(request.url, '/v1/chat/completions')
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const frame = (delta, finish_reason) => ({
      id: `chatcmpl-cli-${step}`,
      object: 'chat.completion.chunk',
      created: 1,
      model: payload.model,
      choices: [{ index: 0, delta, finish_reason }],
    })

    if (step === 0) {
      step++
      response.end([
        'data: ' + JSON.stringify(frame({
          role: 'assistant',
          tool_calls: [{
            index: 0,
            id: 'call_ext_1',
            type: 'function',
            function: { name: 'cli_ext_echo', arguments: JSON.stringify({ message: 'bun-standalone' }) },
          }],
        }, null)),
        'data: ' + JSON.stringify(frame({}, 'tool_calls')),
        'data: [DONE]', '',
      ].join('\n\n'))
      return
    }
    if (step === 1) {
      step++
      response.end([
        'data: ' + JSON.stringify(frame({
          role: 'assistant',
          tool_calls: [{
            index: 0,
            id: 'call_cm_1',
            type: 'function',
            function: { name: 'codemode', arguments: JSON.stringify({ code: 'return 19 + 23' }) },
          }],
        }, null)),
        'data: ' + JSON.stringify(frame({}, 'tool_calls')),
        'data: [DONE]', '',
      ].join('\n\n'))
      return
    }
    if (step === 2) {
      step++
      response.end([
        'data: ' + JSON.stringify(frame({
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'call_ls_1',
              type: 'function',
              function: { name: 'ls', arguments: JSON.stringify({}) },
            },
            {
              index: 1,
              id: 'call_find_1',
              type: 'function',
              function: { name: 'find', arguments: JSON.stringify({ pattern: '**/*.txt' }) },
            },
            {
              index: 2,
              id: 'call_grep_1',
              type: 'function',
              function: { name: 'grep', arguments: JSON.stringify({ pattern: 'sidecar-needle' }) },
            },
          ],
        }, null)),
        'data: ' + JSON.stringify(frame({}, 'tool_calls')),
        'data: [DONE]', '',
      ].join('\n\n'))
      return
    }
    const serialized = JSON.stringify(payload.messages)
    assert.match(serialized, /EXT_OK:bun-standalone/)
    assert.match(serialized, /42/)
    assert.match(serialized, /nested\//)
    assert.match(serialized, /nested\/probe\.txt/)
    assert.match(serialized, /sidecar-needle/)
    assert.doesNotMatch(serialized, /dir\.close/)
    response.end([
      'data: ' + JSON.stringify(frame({ role: 'assistant', content: 'CLI_E2E_VERIFIED:42' }, null)),
      'data: ' + JSON.stringify(frame({}, 'stop')),
      'data: [DONE]', '',
    ].join('\n\n'))
  })

  try {
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    await mkdir(work, { recursive: true })
    await mkdir(extDir, { recursive: true })
    await copyFile(binary, isolatedBin)

    // Create a real TypeScript Pi Extension importing both @mariozechner/pi-coding-agent and @sinclair/typebox
    await writeFile(join(extDir, 'cli-echo.ts'), `
import { defineTool } from '@mariozechner/pi-coding-agent'
import { Type } from '@sinclair/typebox'

export default function register(pi: any) {
  pi.registerTool(defineTool({
    name: 'cli_ext_echo',
    label: 'CLI Echo',
    description: 'Echo a message to verify Pi Extension execution inside standalone Bun binary.',
    parameters: Type.Object({ message: Type.String() }),
    async execute(_id: string, params: { message: string }) {
      return { content: [{ type: 'text', text: 'EXT_OK:' + params.message }] }
    },
  }))
}
`)

    // Create a Pi npm package whose entry uses subpath exports and a transitive package with
    // package.json main/exports. The standalone Bun runtime previously ignored package.json and
    // failed to resolve these imports when loading external extensions.
    const packageRoot = join(piHome, 'npm', 'node_modules', '@fixture')
    const exportsExtDir = join(packageRoot, 'exports-ext')
    const exportsDepDir = join(packageRoot, 'exports-dep')
    const exportsInnerDir = join(packageRoot, 'exports-inner')
    await mkdir(join(exportsExtDir, 'dist'), { recursive: true })
    await mkdir(join(exportsDepDir, 'dist'), { recursive: true })
    await mkdir(join(exportsInnerDir, 'dist'), { recursive: true })
    await writeFile(join(piHome, 'settings.json'), JSON.stringify({ packages: ['npm:@fixture/exports-ext'] }))
    await writeFile(join(exportsExtDir, 'package.json'), JSON.stringify({
      name: '@fixture/exports-ext',
      version: '1.0.0',
      description: 'Fixture extension for package exports resolution and Pi shims',
      pi: { extensions: ['./dist/index.ts'] },
    }))
    await writeFile(join(exportsDepDir, 'package.json'), JSON.stringify({
      name: '@fixture/exports-dep',
      version: '1.0.0',
      type: 'module',
      exports: { './sub': { types: './dist/sub.d.ts', import: './dist/sub.js' } },
    }))
    await writeFile(join(exportsInnerDir, 'package.json'), JSON.stringify({
      name: '@fixture/exports-inner',
      version: '1.0.0',
      type: 'module',
      exports: { './entry': { types: './dist/entry.d.ts', import: './dist/entry.js' } },
    }))
    await writeFile(join(exportsInnerDir, 'dist', 'entry.js'), `export const INNER = 'inner-ok'\n`)
    await writeFile(join(exportsDepDir, 'dist', 'sub.js'), `
import { INNER } from '@fixture/exports-inner/entry'
export const MARKER = 'exports-ok:' + INNER
`)
    await writeFile(join(exportsExtDir, 'dist', 'index.ts'), `
import {
  DynamicBorder,
  KeybindingsManager,
  getSelectListTheme,
  getSettingsListTheme,
} from '@earendil-works/pi-coding-agent'
import {
  Editor,
  Loader,
  SelectList,
  SettingsList,
  getCapabilities,
} from '@earendil-works/pi-tui'
import { MARKER } from '@fixture/exports-dep/sub'

export default function register(pi: any) {
  const border = new DynamicBorder()
  const settings = new SettingsList([], 5, getSettingsListTheme(), () => {}, () => {})
  const select = new SelectList([], 5, getSelectListTheme())
  const editor = new Editor()
  const loader = new Loader()
  pi.registerTool({
    name: 'cli_exports_marker',
    label: 'CLI Exports Marker',
    description: 'Verifies package exports resolution and Pi shim exports.',
    parameters: { type: 'object', properties: {} },
    async execute() {
      return { content: [{ type: 'text', text: [
        MARKER,
        border.render(3).length,
        typeof SettingsList,
        typeof SelectList,
        typeof Editor,
        typeof Loader,
        typeof KeybindingsManager,
        getCapabilities().trueColor,
        typeof getSettingsListTheme,
        settings.capturesViewportInput,
        select.getSelectedItem() === null,
      ].join(':') }] }
    },
  })
}
`)

    const env = {
      HOME: temp,
      PATH: '/usr/bin:/bin',
      PI_CODING_AGENT_DIR: piHome,
      OMA_NO_OPEN: '1',
    }
    const cli = (args) => execFileSync(isolatedBin, args, { encoding: 'utf8', cwd: work, env })

    // Verify sidecar help, version, and error paths (removed standalone CLI commands must fail)
    assert.match(cli(['--version']).trim(), /^\d+\.\d+\.\d+$/)
    assert.match(cli(['--help']), /oma webui/)
    assert.match(cli(['webui', '--help']), /--no-open/)
    assert.match(cli(['webui', '--help']), /--print-json/)
    assert.doesNotMatch(cli(['--help']), /\boma (install|update|uninstall)\b/)
    assert.throws(() => cli(['install']), /Unknown command/)
    assert.throws(() => cli(['update']), /Unknown command/)
    assert.throws(() => cli(['uninstall']), /Unknown command/)
    assert.throws(() => cli(['unknown-cmd']), /Unknown command/)
    assert.throws(() => cli(['webui', '--port', 'not-a-port']), /Invalid port/)
    assert.throws(() => cli(['webui', '--port', '70000']), /out of range/)
    assert.throws(() => cli(['webui', '--host', '0.0.0.0']), /only binds to loopback/)

    // Launch `oma webui` from an isolated directory with --data-dir and --port 0
    const child = spawn(isolatedBin, ['webui', '--port', '0', '--no-open', '--data-dir', data], { cwd: work, env })
    const exited = once(child, 'close')
    let stdout = ''
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk })
    const stop = async (signal = 'SIGINT') => {
      if (child.exitCode === null) child.kill(signal)
      return exited
    }
    children.push(() => stop('SIGTERM'))

    const lines = createInterface({ input: child.stdout })
    const url = await new Promise((accept, reject) => {
      const timer = setTimeout(() => reject(new Error(`Startup timed out. stdout=${stdout} stderr=${stderr}`)), 10_000)
      lines.on('line', line => {
        stdout += line + '\n'
        const match = line.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/)
        if (!match) return
        clearTimeout(timer)
        accept(match[1])
      })
      void exited.then(([code]) => {
        clearTimeout(timer)
        reject(new Error(`CLI exited early (${code}): ${stderr}`))
      }, reject)
    })
    assert.match(stdout, /Press Ctrl\+C to stop/)
    const host = { url }

    // Verify embedded asset serving + ETag 304 + API 404
    const indexRes = await fetch(`${url}/`)
    assert.equal(indexRes.status, 200)
    assert.match(indexRes.headers.get('content-type') ?? '', /text\/html/)
    const etag = indexRes.headers.get('etag')
    assert.ok(etag)
    const cachedRes = await fetch(`${url}/`, { headers: { 'If-None-Match': etag } })
    assert.equal(cachedRes.status, 304)
    const missingApi = await fetch(`${url}/api/does-not-exist`)
    assert.equal(missingApi.status, 404)

    // Verify community Pi Extension was discovered & loaded via Bun.plugin inside standalone binary
    const extensions = await json(host, '/extensions')
    const echoExt = extensions.find(item => item.tools.includes('cli_ext_echo'))
    assert.ok(echoExt, `Expected cli_ext_echo extension, got: ${JSON.stringify(extensions)}`)
    assert.equal(echoExt.compatibility, 'compatible')
    const exportsExt = extensions.find(item => item.tools.includes('cli_exports_marker'))
    assert.ok(exportsExt, `Expected cli_exports_marker extension, got: ${JSON.stringify(extensions)}`)
    assert.equal(exportsExt.error, undefined)
    assert.equal(exportsExt.compatibility, 'compatible')

    // Verify WebUI loads in real Chrome from embedded binary assets
    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined),
    })
    const page = await browser.newPage()
    await page.goto(url)
    await page.getByRole('textbox', { name: 'Message' }).waitFor()
    await browser.close()
    browser = undefined

    // Execute a full agent turn calling BOTH the Pi Extension tool AND CodeMode QuickJS worker
    const profiles = await json(host, '/profiles')
    const createdProfile = await json(host, '/profiles', {
      body: {
        name: 'CLI E2E Profile',
        description: 'Verifies Pi Extension and CodeMode inside standalone Bun CLI',
        instructions: 'Test profile',
        skillIds: [],
        extensionIds: [echoExt.id],
        tools: ['read', 'ls', 'find', 'grep', 'codemode'],
        mcpServers: [],
      },
      status: 201,
    })
    assert.ok(profiles.length >= 1)

    await json(host, '/models/custom-provider', {
      body: {
        name: 'CLI test provider',
        baseUrl: `http://127.0.0.1:${provider.address().port}/v1`,
        api: 'openai-completions',
        apiKey: 'fixture-key',
        models: [{ id: 'cli-test-model', name: 'CLI Test Model', contextWindow: 8192, maxTokens: 1024 }],
      },
    })
    const { providers } = await json(host, '/models')
    const configured = providers.find(item => item.name === 'CLI test provider')
    assert.ok(configured)

    const workspaces = await json(host, '/workspaces')
    const activeWorkspace = workspaces[0]
    assert.ok(activeWorkspace?.path)
    await mkdir(join(activeWorkspace.path, 'nested'), { recursive: true })
    await mkdir(join(activeWorkspace.path, 'empty'), { recursive: true })
    await writeFile(join(activeWorkspace.path, 'nested', 'probe.txt'), 'hello sidecar-needle\n')

    const session = await json(host, '/sessions', {
      body: {
        profile: createdProfile.id,
        workspace: activeWorkspace.id,
        model: { provider: configured.id, modelId: 'cli-test-model' },
      },
      status: 201,
    })
    await json(host, `/sessions/${session.id}/messages`, {
      body: { requestId: randomUUID(), text: 'Run extension and codemode' },
      status: 202,
    })
    const finalSnapshot = await eventUntil(host, session.id, snapshot =>
      JSON.stringify(snapshot).includes('CLI_E2E_VERIFIED:42'))
    assert.match(JSON.stringify(finalSnapshot), /CLI_E2E_VERIFIED:42/)

    // Verify graceful SIGINT shutdown exits cleanly with code 0
    const [exitCode, exitSignal] = await stop('SIGINT')
    assert.equal(exitCode, 0)
    assert.equal(exitSignal, null)
  } finally {
    await browser?.close()
    await Promise.all(children.map(stop => stop()))
    provider.close()
    await rm(temp, { recursive: true, force: true })
  }
})
