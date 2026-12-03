import { strict as assert } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const tar = (args) => execFileSync('/usr/bin/tar', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })

test('macOS arm64 archive installs, chats, updates and uninstalls with independent user data', { timeout: 240_000 }, async () => {
  const productionVersion = process.env.OHMYAGENT_BUILD_VERSION ?? '0.1.1'
  assert.notEqual(productionVersion, '0.0.0')
  const archive = resolve(`dist/release/ohmyagent-${productionVersion}-darwin-arm64.tar.gz`)
  if (!process.env.OHMYAGENT_TEST_PREBUILT) {
    execFileSync('npm', ['run', 'build:distribution'], {
      stdio: 'inherit', env: { ...process.env, OHMYAGENT_BUILD_VERSION: productionVersion },
    })
  }

  const files = tar(['-tzf', archive])
  for (const path of ['runtime/node', 'dist/web/index.html', 'LICENSE.md', 'licenses/deepseek-harness.txt',
    'licenses/mermaid.txt', 'licenses/mermaid-notices.txt']) {
    assert.ok(files.split('\n').includes('ohmyagent/' + path), path)
  }
  assert.doesNotMatch(files, /(^|\/)(\.env(?:\.[^\s/]*)?|\.pi-harness|sessions\.sqlite(?:-wal|-shm)?|preferences\.json|auth\.json)(?:\s|\/|$)/m)
  assert.doesNotMatch(files, /^ohmyagent\/node_modules\/(?:vite|playwright-core|oxlint|typescript)\//m)

  const temp = await mkdtemp(join(tmpdir(), 'ohmyagent-test-'))
  const home = join(temp, 'home')
  const work = join(temp, 'work')
  const data = join(home, 'Library', 'Application Support', 'ohmyagent')
  const sample = join(temp, 'ohmyagent')
  const executable = join(home, '.local', 'bin', 'ohmyagent')
  const short = join(home, '.local', 'bin', 'oma')
  const env = { HOME: home, PATH: '/usr/bin:/bin', PI_CODING_AGENT_DIR: join(temp, 'pi'), PI_ENABLE_CODING: '0' }
  const children = []
  let browser
  const provider = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const { model } = JSON.parse(body)
    assert.equal(request.url, '/v1/chat/completions')
    assert.equal(model, 'distribution-test')
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const frame = (delta, finish_reason) => ({
      id: 'chatcmpl-distribution', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, delta, finish_reason }],
    })
    response.end([
      'data: ' + JSON.stringify(frame({ role: 'assistant', content: 'Packaged reply\n\n```mermaid\nmindmap\n  Root\n    Child\n```' }, null)),
      'data: ' + JSON.stringify(frame({}, 'stop')),
      'data: [DONE]', '',
    ].join('\n\n'))
  })

  const start = async () => {
    const child = spawn(short, ['--port', '0'], { cwd: work, env })
    const exited = once(child, 'close')
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk })
    const stop = async () => { child.kill('SIGTERM'); return exited }
    children.push(stop)
    const lines = createInterface({ input: child.stdout })
    const url = await new Promise((accept, reject) => {
      const timer = setTimeout(() => reject(new Error('Host startup timed out: ' + stderr)), 10_000)
      lines.on('line', line => {
        const match = line.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/)
        if (!match) return
        clearTimeout(timer)
        accept(match[1])
      })
      void exited.then(([code]) => {
        clearTimeout(timer)
        reject(new Error(`Host exited (${code}): ${stderr}`))
      }, reject)
    })
    return { url, stop }
  }
  const cli = (file, args, custom = {}) => execFileSync(file, args, { encoding: 'utf8', cwd: work, env: { ...env, ...custom } })

  try {
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    await mkdir(home)
    await mkdir(work)
    tar(['-xzf', archive, '-C', temp])
    const installer = join(sample, 'ohmyagent')
    assert.equal(cli(installer, ['--version']).trim(), productionVersion)
    assert.match(cli(installer, ['--help']), /127\.0\.0\.1/)
    const metadata = JSON.parse(await readFile(join(sample, 'package.json'), 'utf8'))
    await writeFile(join(sample, 'package.json'), JSON.stringify({ ...metadata, version: '0.0.0' }))
    cli(installer, ['install'])
    await rm(sample, { recursive: true })
    assert.equal(cli(executable, ['--version']).trim(), '0.0.0')
    assert.equal(cli(short, ['--version']).trim(), '0.0.0')
    assert.ok(!existsSync(data))

    let host = await start()
    assert.ok(existsSync(join(data, 'sessions.sqlite')))
    assert.deepEqual(await json(host, '/sessions'), [])
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage()
    await page.goto(host.url)
    await page.getByRole('textbox', { name: 'Message' }).waitFor()
    const workspace = await json(host, '/workspaces', {
      body: { path: join(work, 'first workspace'), label: 'My workspace', create: true }, status: 201,
    })
    assert.ok(existsSync(workspace.path))
    await json(host, '/models/custom-provider', { body: {
      name: 'Distribution fixture', baseUrl: `http://127.0.0.1:${provider.address().port}/v1`, api: 'openai-completions',
      apiKey: 'fixture-only', models: [{ id: 'distribution-test', name: 'Distribution test', contextWindow: 8192, maxTokens: 1024 }],
    } })
    const { providers } = await json(host, '/models')
    const configured = providers.find(item => item.name === 'Distribution fixture')
    assert.ok(configured)
    const session = await json(host, '/sessions', {
      body: { workspace: workspace.id, model: { provider: configured.id, modelId: 'distribution-test' } }, status: 201,
    })
    await json(host, `/sessions/${session.id}/messages`, {
      body: { requestId: randomUUID(), text: 'Hello from the installed app' }, status: 202,
    })
    await page.goto(host.url + '?session=' + session.id)
    await page.getByRole('img', { name: 'Mermaid diagram preview' }).waitFor({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Zoom in' }).click()
    assert.equal(await page.getByLabel('Zoom level').textContent(), '125%')
    assert.throws(() => cli(executable, ['--port', new URL(host.url).port]), /is in use/)
    await browser.close()
    browser = undefined
    assert.deepEqual(await host.stop(), [0, null])

    const shim = join(temp, 'github-fixture.mjs')
    const digest = createHash('sha256').update(await readFile(archive)).digest('hex')
    await writeFile(shim, `
      import { readFile } from 'node:fs/promises'
      const release = {
        tag_name: ${JSON.stringify('v' + productionVersion)},
        assets: [{ name: ${JSON.stringify(`ohmyagent-${productionVersion}-darwin-arm64.tar.gz`)},
          digest: 'sha256:' + (process.env.BAD_DIGEST ? '0'.repeat(64) : '${digest}') }],
      }
      globalThis.fetch = async url => {
        if (url === 'https://api.github.com/repos/wyf0931/pi-harness/releases/latest') return Response.json(release)
        if (url === 'https://github.com/wyf0931/pi-harness/releases/download/' + release.tag_name + '/' + release.assets[0].name) {
          return new Response(await readFile(${JSON.stringify(archive)}))
        }
        throw new Error('Unexpected request')
      }
    `)
    const github = { NODE_OPTIONS: '--import=' + shim }
    assert.throws(() => cli(executable, ['update'], { ...github, BAD_DIGEST: '1' }), /checksum did not match/)
    assert.equal(cli(executable, ['--version']).trim(), '0.0.0')
    await rm(short)
    await writeFile(short, 'another program')
    assert.match(cli(executable, ['update'], github), /Updated ohmyagent/)
    assert.equal(await readFile(short, 'utf8'), 'another program')
    await rm(short)
    cli(executable, ['install'])
    assert.equal(cli(executable, ['--version']).trim(), productionVersion)
    assert.equal(cli(short, ['--version']).trim(), productionVersion)
    assert.match(cli(short, ['update'], github), /up to date/)

    host = await start()
    assert.ok((await json(host, '/sessions')).some(item => item.id === session.id))
    assert.ok((await json(host, '/workspaces')).some(item => item.id === workspace.id))
    assert.ok((await json(host, '/models')).providers.some(item => item.id === configured.id))
    await eventUntil(host, session.id, snapshot => JSON.stringify(snapshot).includes('Packaged reply'))
    await host.stop()

    const database = await readFile(join(data, 'sessions.sqlite'))
    const preferences = await readFile(join(data, 'preferences.json'))
    cli(short, ['uninstall'])
    assert.ok(!existsSync(executable))
    assert.ok(!existsSync(short))
    assert.deepEqual(await readFile(join(data, 'sessions.sqlite')), database)
    assert.deepEqual(await readFile(join(data, 'preferences.json')), preferences)
    assert.ok(existsSync(workspace.path))
  } finally {
    await browser?.close()
    await Promise.all(children.map(stop => stop()))
    provider.close()
    await rm(temp, { recursive: true, force: true })
  }
})
