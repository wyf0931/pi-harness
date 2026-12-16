import { strict as assert } from 'node:assert'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { eventUntil, json } from './host.mjs'

const execFileAsync = promisify(execFile)

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const platformKey = `${process.platform}-${process.arch}`
const tarBin = process.platform === 'darwin' ? '/usr/bin/tar' : 'tar'
const tar = (args) => execFileSync(tarBin, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })

test('standalone Bun archive installs, runs oma webui, chats, updates and uninstalls with independent user data', { timeout: 240_000 }, async () => {
  const productionVersion = process.env.OHMYAGENT_BUILD_VERSION ?? '0.1.1'
  assert.notEqual(productionVersion, '0.0.0')
  const archive = resolve(`dist/release/ohmyagent-${productionVersion}-${platformKey}.tar.gz`)
  if (!process.env.OHMYAGENT_TEST_PREBUILT) {
    execFileSync('npm', ['run', 'build:distribution'], {
      stdio: 'inherit',
      env: { ...process.env, OHMYAGENT_BUILD_VERSION: productionVersion },
    })
  }

  const files = tar(['-tzf', archive])
  for (const path of [
    'oma', 'ohmyagent', 'LICENSE.md', 'licenses/deepseek-harness.txt',
    'licenses/mermaid.txt', 'licenses/mermaid-notices.txt',
  ]) {
    assert.ok(files.split('\n').includes('ohmyagent/' + path), `missing ${path}`)
  }
  assert.doesNotMatch(files, /(^|\/)(\.env(?:\.[^\s/]*)?|\.pi-harness|sessions\.sqlite(?:-wal|-shm)?|preferences\.json|auth\.json)(?:\s|\/|$)/m)
  assert.doesNotMatch(files, /^ohmyagent\/node_modules\//m)
  assert.doesNotMatch(files, /^ohmyagent\/runtime\//m)

  const temp = await mkdtemp(join(tmpdir(), 'ohmyagent-dist-test-'))
  const home = join(temp, 'home')
  const work = join(temp, 'work')
  const oldReleaseDir = join(temp, 'old-release')
  const data = process.platform === 'darwin'
    ? join(home, 'Library', 'Application Support', 'ohmyagent')
    : join(home, '.local', 'share', 'ohmyagent-data')
  const sample = join(temp, 'ohmyagent')
  const executable = join(home, '.local', 'bin', 'ohmyagent')
  const short = join(home, '.local', 'bin', 'oma')
  const env = {
    HOME: home,
    PATH: '/usr/bin:/bin',
    PI_CODING_AGENT_DIR: join(temp, 'pi'),
    PI_ENABLE_CODING: '0',
    OMA_NO_OPEN: '1',
  }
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

  let badDigest = false
  let preArchiveBytes
  let preArchiveDigest = ''
  const preVersion = '0.0.1-rc.1'
  const preAssetName = `ohmyagent-${preVersion}-${platformKey}.tar.gz`
  const archiveBytes = await readFile(archive)
  const archiveDigest = createHash('sha256').update(archiveBytes).digest('hex')
  const assetName = `ohmyagent-${productionVersion}-${platformKey}.tar.gz`
  const releaseServer = createServer((request, response) => {
    const addr = releaseServer.address()
    const base = `http://127.0.0.1:${addr.port}`
    if (request.url === '/releases/latest') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({
        tag_name: `v${productionVersion}`,
        draft: false,
        prerelease: false,
        assets: [{
          name: assetName,
          digest: 'sha256:' + (badDigest ? '0'.repeat(64) : archiveDigest),
          browser_download_url: `${base}/download/${assetName}`,
        }],
      }))
      return
    }
    if (request.url === '/releases/pre-only') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify([{
        tag_name: `v${preVersion}`,
        draft: false,
        prerelease: true,
        assets: [{
          name: preAssetName,
          digest: 'sha256:' + preArchiveDigest,
          browser_download_url: `${base}/download/${preAssetName}`,
        }],
      }]))
      return
    }
    if (request.url === `/download/${assetName}`) {
      response.writeHead(200, { 'content-type': 'application/gzip' })
      response.end(archiveBytes)
      return
    }
    if (request.url === `/download/${preAssetName}` && preArchiveBytes) {
      response.writeHead(200, { 'content-type': 'application/gzip' })
      response.end(preArchiveBytes)
      return
    }
    response.writeHead(404).end('not found')
  })

  const start = async (bin = short, launchArgs = ['webui', '--port', '0', '--no-open']) => {
    const child = spawn(bin, launchArgs, { cwd: work, env })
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

  const cli = (file, args, custom = {}) => execFileSync(file, args, {
    encoding: 'utf8',
    cwd: work,
    env: { ...env, ...custom },
  })
  const cliAsync = async (file, args, custom = {}) => {
    const { stdout } = await execFileAsync(file, args, {
      encoding: 'utf8',
      cwd: work,
      env: { ...env, ...custom },
    })
    return stdout
  }

  try {
    provider.listen(0, '127.0.0.1')
    releaseServer.listen(0, '127.0.0.1')
    await Promise.all([once(provider, 'listening'), once(releaseServer, 'listening')])
    await mkdir(home)
    await mkdir(work)

    // Verify extracted production archive CLI metadata
    tar(['-xzf', archive, '-C', temp])
    const prodBin = join(sample, 'oma')
    assert.equal(cli(prodBin, ['--version']).trim(), productionVersion)
    assert.match(cli(prodBin, ['--help']), /oma webui/)
    assert.match(cli(prodBin, ['webui', '--help']), /127\.0\.0\.1/)
    await rm(sample, { recursive: true })

    // Build a 0.0.0 standalone binary fixture to exercise self-update end-to-end
    execFileSync('node', ['scripts/build-distribution.mjs'], {
      stdio: 'inherit',
      env: {
        ...process.env,
        OHMYAGENT_BUILD_VERSION: '0.0.0',
        OHMYAGENT_SKIP_WEB_BUILD: '1',
        OHMYAGENT_OUT_DIR: oldReleaseDir,
      },
    })
    const oldInstaller = join(oldReleaseDir, 'oma')
    cli(oldInstaller, ['install'])
    await rm(oldReleaseDir, { recursive: true })
    assert.equal(cli(executable, ['--version']).trim(), '0.0.0')
    assert.equal(cli(short, ['--version']).trim(), '0.0.0')
    assert.ok(!existsSync(data))

    let host = await start(short, ['webui', '--port', '0', '--no-open'])
    assert.ok(existsSync(join(data, 'sessions.sqlite')))
    assert.deepEqual(await json(host, '/sessions'), [])

    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined),
    })
    const page = await browser.newPage()
    await page.goto(host.url)
    await page.getByRole('textbox', { name: 'Message' }).waitFor()

    const workspace = await json(host, '/workspaces', {
      body: { path: join(work, 'first workspace'), label: 'My workspace', create: true },
      status: 201,
    })
    assert.ok(existsSync(workspace.path))
    await json(host, '/models/custom-provider', {
      body: {
        name: 'Distribution fixture',
        baseUrl: `http://127.0.0.1:${provider.address().port}/v1`,
        api: 'openai-completions',
        apiKey: 'fixture-only',
        models: [{ id: 'distribution-test', name: 'Distribution test', contextWindow: 8192, maxTokens: 1024 }],
      },
    })
    const { providers } = await json(host, '/models')
    const configured = providers.find(item => item.name === 'Distribution fixture')
    assert.ok(configured)
    const session = await json(host, '/sessions', {
      body: { workspace: workspace.id, model: { provider: configured.id, modelId: 'distribution-test' } },
      status: 201,
    })
    await json(host, `/sessions/${session.id}/messages`, {
      body: { requestId: randomUUID(), text: 'Hello from the installed app' },
      status: 202,
    })
    await page.goto(host.url + '?session=' + session.id)
    await page.getByRole('img', { name: 'Mermaid diagram preview' }).waitFor({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Zoom in' }).click()
    assert.equal(await page.getByLabel('Zoom level').textContent(), '125%')

    // Port conflict error
    assert.throws(() => cli(executable, ['webui', '--port', new URL(host.url).port, '--no-open']), /already in use/)

    await browser.close()
    browser = undefined
    assert.deepEqual(await host.stop(), [0, null])

    // Update flow: reject bad checksum, exercise pre-release channel (0.0.0 -> 0.0.1-rc.1 -> productionVersion), preserve foreign `oma`
    const preReleaseDir = join(temp, 'pre-release')
    execFileSync('node', ['scripts/build-distribution.mjs'], {
      stdio: 'inherit',
      env: {
        ...process.env,
        OHMYAGENT_BUILD_VERSION: preVersion,
        OHMYAGENT_SKIP_WEB_BUILD: '1',
        OHMYAGENT_OUT_DIR: preReleaseDir,
      },
    })
    preArchiveBytes = await readFile(join(preReleaseDir, preAssetName))
    preArchiveDigest = createHash('sha256').update(preArchiveBytes).digest('hex')
    await rm(preReleaseDir, { recursive: true })

    const preApi = {
      OHMYAGENT_RELEASE_API_URL: `http://127.0.0.1:${releaseServer.address().port}/releases/pre-only`,
    }
    const releaseApi = {
      OHMYAGENT_RELEASE_API_URL: `http://127.0.0.1:${releaseServer.address().port}/releases/latest`,
    }
    // Stable update ignores pre-release-only feed
    await assert.rejects(
      () => cliAsync(executable, ['update'], preApi),
      error => /No stable releases found/.test(String(error.stderr ?? error.message)),
    )
    // Pre-release update upgrades 0.0.0 -> 0.0.1-rc.1
    assert.match(await cliAsync(executable, ['update', '--pre'], preApi), /Updated Omatelier from 0\.0\.0 to 0\.0\.1-rc\.1 \(pre-release\)/)
    assert.equal(cli(executable, ['--version']).trim(), preVersion)

    badDigest = true
    await assert.rejects(
      () => cliAsync(executable, ['update'], releaseApi),
      error => /checksum did not match/.test(String(error.stderr ?? error.message)),
    )
    assert.equal(cli(executable, ['--version']).trim(), preVersion)

    badDigest = false
    await rm(short)
    await writeFile(short, 'another program')
    assert.match(await cliAsync(executable, ['update'], releaseApi), /Updated Omatelier/)
    assert.equal(await readFile(short, 'utf8'), 'another program')
    await rm(short)
    cli(executable, ['install'])
    assert.equal(cli(executable, ['--version']).trim(), productionVersion)
    assert.equal(cli(short, ['--version']).trim(), productionVersion)
    assert.match(await cliAsync(short, ['update'], releaseApi), /up to date/)

    // Restart after update via bare shorthand `oma --port 0 --no-open` and verify data intact
    host = await start(short, ['--port', '0', '--no-open'])
    assert.ok((await json(host, '/sessions')).some(item => item.id === session.id))
    assert.ok((await json(host, '/workspaces')).some(item => item.id === workspace.id))
    assert.ok((await json(host, '/models')).providers.some(item => item.id === configured.id))
    await eventUntil(host, session.id, snapshot => JSON.stringify(snapshot).includes('Packaged reply'))
    assert.deepEqual(await host.stop(), [0, null])

    // Uninstall removes launchers while keeping database, preferences, and workspace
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
    releaseServer.close()
    await rm(temp, { recursive: true, force: true })
  }
})
