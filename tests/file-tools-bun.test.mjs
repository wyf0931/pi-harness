import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const probeScript = resolve('packages/pi-adapter/sandbox.ts')
const fileToolsModule = resolve('packages/pi-adapter/file-tools.ts')

async function makeFixtureWorkspace(root) {
  const work = join(root, 'work')
  const data = join(root, 'data')
  await mkdir(join(work, 'empty'), { recursive: true })
  await mkdir(join(work, 'nested', 'deep'), { recursive: true })
  await mkdir(join(work, '.git'), { recursive: true })
  await mkdir(join(work, 'node_modules', 'pkg'), { recursive: true })
  await writeFile(join(work, 'hello.txt'), 'alpha\nneedle-root\nomega\n')
  await writeFile(join(work, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  await writeFile(join(work, 'node_modules', 'pkg', 'index.js'), 'needle-ignored\n')
  await writeFile(join(work, 'nested', 'a.ts'), 'export const value = "needle-nested"\n')
  await writeFile(join(work, 'nested', 'deep', 'b.ts'), 'export const deep = true\n')
  await symlink(join(work, 'hello.txt'), join(work, 'link.txt'))
  await mkdir(data, { recursive: true })
  return { work, data }
}

function runRunner(runtime, work, data) {
  const script = `
import assert from 'node:assert/strict'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { getOrThrow } from '@earendil-works/pi-durable/env'
import { DEFAULT_SANDBOX_POLICY } from ${JSON.stringify(resolve('packages/protocol/index.ts'))}
import { SandboxManager, openSafeDirReader } from ${JSON.stringify(probeScript)}
import { fileTools } from ${JSON.stringify(fileToolsModule)}

const work = process.env.TEST_WORK
const data = process.env.TEST_DATA
const byName = new Map(fileTools.map(tool => [tool.name, tool]))
const lsTool = byName.get('ls')
const findTool = byName.get('find')
const grepTool = byName.get('grep')

// 1. Direct openSafeDirReader contract & error propagation
const reader = getOrThrow(await openSafeDirReader(work, '.', BACKGROUND_CONTEXT))
const firstPage = getOrThrow(await reader.next(100, BACKGROUND_CONTEXT))
assert.ok(firstPage.done)
assert.ok(firstPage.entries.some(e => e.name === 'hello.txt' && e.kind === 'file'))
assert.ok(firstPage.entries.some(e => e.name === 'link.txt' && e.kind === 'symlink'))
await reader.close(BACKGROUND_CONTEXT)
await reader.close(BACKGROUND_CONTEXT) // idempotent
const afterClose = await reader.next(10, BACKGROUND_CONTEXT)
assert.equal(afterClose.ok, false)
assert.equal(afterClose.error.code, 'invalid')
assert.match(afterClose.error.message, /closed/i)

const missing = await openSafeDirReader(work, 'does-not-exist', BACKGROUND_CONTEXT)
assert.equal(missing.ok, false)
assert.equal(missing.error.code, 'not_found')

const notDir = await openSafeDirReader(work, 'hello.txt', BACKGROUND_CONTEXT)
assert.equal(notDir.ok, false)
assert.equal(notDir.error.code, 'not_directory')

const abortController = new AbortController()
abortController.abort()
const aborted = await openSafeDirReader(work, '.', { abortSignal: abortController.signal })
assert.equal(aborted.ok, false)
assert.equal(aborted.error.code, 'aborted')

// 2. Sandbox disabled and enabled execution environments
const manager = new SandboxManager(data)
const modes = process.platform === 'darwin' ? [false, true] : [false]
for (const enabled of modes) {
  const env = await manager.createExecutionEnv({
    cwd: work,
    policy: { ...DEFAULT_SANDBOX_POLICY, enabled },
    otherWorkspaces: [],
  })
  const api = { env }

  const lsRoot = await lsTool.execute({}, api, BACKGROUND_CONTEXT)
  const lsRootText = lsRoot.output[0].text
  assert.match(lsRootText, /hello\\.txt/)
  assert.match(lsRootText, /empty\\//)
  assert.match(lsRootText, /nested\\//)
  assert.match(lsRootText, /node_modules\\//)
  assert.doesNotMatch(lsRootText, /\\.git/)
  assert.doesNotMatch(lsRootText, /link\\.txt/)

  const lsEmpty = await lsTool.execute({ path: 'empty' }, api, BACKGROUND_CONTEXT)
  assert.equal(lsEmpty.output[0].text, 'Directory is empty.')

  const findRes = await findTool.execute({ pattern: '**/*.ts' }, api, BACKGROUND_CONTEXT)
  assert.equal(findRes.output[0].text, 'nested/a.ts\\nnested/deep/b.ts')

  const grepRes = await grepTool.execute({ pattern: 'needle-' }, api, BACKGROUND_CONTEXT)
  const grepText = grepRes.output[0].text
  assert.match(grepText, /hello\\.txt:2: needle-root/)
  assert.match(grepText, /nested\\/a\\.ts:1: .*needle-nested/)
  assert.doesNotMatch(grepText, /needle-ignored/)

  // Ensure reader from env.openDirReader also closes cleanly under Bun & Node
  const envReader = getOrThrow(await env.openDirReader('nested', BACKGROUND_CONTEXT))
  const page = getOrThrow(await envReader.next(20, BACKGROUND_CONTEXT))
  assert.ok(page.entries.some(e => e.name === 'a.ts'))
  await envReader.close(BACKGROUND_CONTEXT)
}
console.log('OK:' + modes.join(','))
`
  const output = execFileSync(runtime, ['-e', script], {
    env: { ...process.env, TEST_WORK: work, TEST_DATA: data },
    encoding: 'utf8',
    timeout: 30_000,
  })
  assert.match(output, /^OK:/m)
}

test('file tools (ls, find, grep) and openSafeDirReader work in Node with sandbox off and on', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oma-file-tools-node-'))
  try {
    const { work, data } = await makeFixtureWorkspace(root)
    runRunner(process.execPath, work, data)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('file tools (ls, find, grep) and openSafeDirReader work in Bun with sandbox off and on', async () => {
  let bunAvailable = true
  try {
    execFileSync('bun', ['--version'], { stdio: 'ignore' })
  } catch {
    bunAvailable = false
  }
  assert.ok(bunAvailable, 'Bun is required to verify desktop sidecar Dir.close() compatibility')

  const root = await mkdtemp(join(tmpdir(), 'oma-file-tools-bun-'))
  try {
    const { work, data } = await makeFixtureWorkspace(root)
    runRunner('bun', work, data)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
