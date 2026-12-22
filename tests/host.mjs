import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'

export async function configureTestModel(host) {
  const modelId = process.env.PI_TEST_MODEL
  if (!modelId) return
  assert.ok(['sensenova-6.9-flash', 'sensenova-6.8-flash-lite'].includes(modelId), 'Unsupported PI_TEST_MODEL')
  assert.ok(process.env.SENSENOVA_API_KEY, 'Missing SENSENOVA_API_KEY')
  const directory = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent')
  const config = JSON.parse(await readFile(join(directory, 'models.json'), 'utf8')).providers?.sensenova
  assert.ok(config?.baseUrl === 'https://token.sensenova.cn/v1' && config.api === 'openai-completions', 'Expected SenseNova endpoint')
  const model = config.models.find(item => item.id === modelId)
  assert.ok(model, 'PI_TEST_MODEL missing from SenseNova configuration')
  const { id, name, contextWindow, maxTokens, input } = model
  const catalog = await json(host, '/models/custom-provider', { body: {
    name: 'SenseNova', api: config.api, baseUrl: config.baseUrl, key: process.env.SENSENOVA_API_KEY,
    models: [{ id, name, contextWindow, maxTokens, input }],
  } })
  await json(host, '/models/default', { body: { provider: catalog.managedProviders.at(-1), modelId } })
}

export async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'pi-harness-test-'))
  const paths = ['workspace-one', 'workspace-two'].map(name => join(directory, name))
  for (const path of paths) await mkdir(path)
  await writeFile(join(paths[0], 'example.txt'), 'A local test fixture\n')
  await writeFile(join(paths[1], 'other.txt'), 'A second local test fixture\n')
  const projects = join(directory, 'new-projects')
  await mkdir(projects)
  await mkdir(join(paths[0], '.pi', 'skills', 'explain-fixture'), { recursive: true })
  await writeFile(join(paths[0], '.pi', 'skills', 'explain-fixture', 'SKILL.md'),
    '---\nname: explain-fixture\ndescription: Explain the fixture project\n---\nExplain this project concisely.')
  const blockSkills = [
    ['folded-strip', '>-', '\n'],
    ['literal-lines', '|', '\r\n'],
    ['folded-lines', '>', '\n'],
  ]
  for (const [name, style, newline] of blockSkills) {
    const skillDirectory = join(paths[0], '.pi', 'skills', name)
    await mkdir(skillDirectory)
    await writeFile(join(skillDirectory, 'SKILL.md'), [
      '---', `name: ${name}`, `description: ${style}`, '  检查配置。', '  输出详细说明。', '---', '# Skill instructions',
    ].join(newline))
  }
  const longSkill = join(paths[0], '.pi', 'skills', 'long-description')
  await mkdir(longSkill)
  await writeFile(join(longSkill, 'SKILL.md'),
    '---\nname: long-description\ndescription: |\n  第一句。\n  第二句。\n  第三句。\n  第四句。\n  最后一行。\n---\n# Skill instructions')
  const mcpConfig = join(directory, 'mcp.json')
  const mcpScript = new URL('./fixtures/files-mcp.mjs', import.meta.url).pathname
  await writeFile(mcpConfig, JSON.stringify({ mcpServers: {
    installed_files: { command: process.execPath, args: [mcpScript, join(paths[0], 'example.txt')] },
  } }))
  const data = join(directory, 'data')
  const processes = []
  return {
    paths, projects, mcpConfig, mcpScript, data,
    async start({ dev = false, coding, home, providerEnv } = {}) {
      const args = dev ? ['apps/server/index.ts', '--dev'] : ['apps/server/index.ts']
      const env = { ...process.env, ...providerEnv, PORT: '0',
        PI_WORKSPACES: paths.join(delimiter), PI_DATA_DIR: data, PI_MCP_CONFIG: mcpConfig }
      if (home) {
        env.PI_CODING_AGENT_DIR ??= join(homedir(), '.pi', 'agent')
        env.HOME = home
        env.USERPROFILE = home
      }
      delete env.PI_ENABLE_CODING
      if (coding !== undefined) env.PI_ENABLE_CODING = coding ? '1' : '0'
      delete env.PI_MODEL
      delete env.PI_PROVIDER
      for (const key of ['PI_MODEL', 'PI_PROVIDER']) {
        if (providerEnv?.[key] !== undefined) env[key] = providerEnv[key]
      }
      const processHandle = spawn(process.execPath, args, {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stderr = ''
      processHandle.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-5000) })
      const exited = once(processHandle, 'exit')
      const stop = async (signal = 'SIGTERM') => {
        if (processHandle.exitCode === null && processHandle.signalCode === null) processHandle.kill(signal)
        await exited
      }
      processes.push(stop)
      const logs = createInterface({ input: processHandle.stdout })
      const url = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Host failed to start: ' + stderr)), 8000)
        const onLine = line => {
          const match = line.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/)
          if (!match) return
          clearTimeout(timer)
          logs.off('line', onLine)
          resolve(match[1])
        }
        logs.on('line', onLine)
        void exited.then(([code]) => {
          clearTimeout(timer)
          reject(new Error(`Host exited (${code}): ${stderr}`))
        }, reject)
      })
      return { url, stop }
    },
    async close() {
      await Promise.all(processes.map(stop => stop()))
      await rm(directory, { recursive: true, force: true })
    },
  }
}

export async function json(host, path, { body, status = 200, headers = {} } = {}) {
  const response = await fetch(host.url + '/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { connection: 'close', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  })
  const result = await response.json()
  assert.equal(response.status, status, JSON.stringify(result))
  return result
}

/** Choose an item from a shared Select / SelectMenu combobox (the old native selectOption helper). */
export async function chooseOption(trigger, value) {
  await trigger.click()
  const page = trigger.page()
  const byValue = page.locator(`.select-menu-option[data-value=${JSON.stringify(String(value))}]`)
  if (await byValue.count()) {
    await byValue.click()
    return
  }
  const byLabel = page.getByRole('option', { name: String(value), exact: true })
  if (await byLabel.count()) {
    await byLabel.click()
    return
  }
  await page.getByRole('option', { name: String(value) }).first().click()
}

export async function eventUntil(host, session, predicate, label = 'expected snapshot') {
  const response = await fetch(host.url + `/api/sessions/${session}/events`, {
    headers: { connection: 'close' }, signal: AbortSignal.timeout(75_000),
  })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /text\/event-stream/)
  let buffer = ''
  let last
  try {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk
      const frames = buffer.split('\n\n')
      buffer = frames.pop()
      for (const frame of frames) {
        if (!frame.startsWith('data: ')) continue
        const snapshot = JSON.parse(frame.slice(6))
        last = { busy: snapshot.busy, messages: snapshot.messages.map(message => message.kind),
          partial: snapshot.partial.length, failure: snapshot.failure?.reason }
        if (predicate(snapshot)) return snapshot
      }
    }
  } catch (error) {
    if (error.name !== 'TimeoutError' && error.name !== 'AbortError') throw error
  }
  throw new Error(`SSE ended while waiting for ${label}. Last snapshot: ${JSON.stringify(last)}`)
}
