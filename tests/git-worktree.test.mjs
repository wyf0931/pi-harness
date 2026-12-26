import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { DEFAULT_SANDBOX_POLICY } from '../packages/protocol/index.ts'
import { SandboxManager, buildMacOsSeatbeltProfile, resolveEffectiveSandboxPolicy } from '../packages/pi-adapter/sandbox.ts'
import { eventUntil, fixture, json } from './host.mjs'

const execFileAsync = promisify(execFile)
const isMacOs = process.platform === 'darwin'
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

async function git(args, cwd) {
  return execFileAsync('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

function sseReply(response, model, delta, finishReason) {
  const frame = (part, reason) => 'data: ' + JSON.stringify({
    id: 'fixture-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta: part, finish_reason: reason }],
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', ...delta }, null) +
    frame({}, finishReason) +
    'data: [DONE]\n\n',
  )
}

async function initGitRepoWithBareRemote(repoDir, remoteDir) {
  await mkdir(remoteDir, { recursive: true })
  await git(['init', '--bare', '-b', 'main'], remoteDir)
  await git(['init', '-b', 'main'], repoDir)
  await git(['config', 'user.email', 'coder@example.com'], repoDir)
  await git(['config', 'user.name', 'Coder Agent'], repoDir)
  await writeFile(join(repoDir, 'app.txt'), 'initial-main-content\n')
  await writeFile(join(repoDir, 'main-only-secret.txt'), 'MAIN_WORKTREE_ISOLATED\n')
  await git(['add', '.'], repoDir)
  await git(['commit', '-m', 'chore: initial commit'], repoDir)
  await git(['remote', 'add', 'origin', remoteDir], repoDir)
  await git(['push', '-u', 'origin', 'main'], repoDir)
}

test('OS sandbox policy supports gitCredentials overrides and Seatbelt isolates worktree while allowing linked git-common-dir', async () => {
  const effective = resolveEffectiveSandboxPolicy({
    ...DEFAULT_SANDBOX_POLICY,
    enabled: true,
    networkMode: 'on',
    gitCredentials: 'off',
    profileOverrides: {
      coder: { gitCredentials: 'ssh-agent' },
    },
  }, { profileId: 'coder' })
  assert.equal(effective.gitCredentials, 'ssh-agent')

  const sbplSshAgent = await buildMacOsSeatbeltProfile({
    workspaceRoot: '/tmp/wt-test',
    gitCommonDir: '/tmp/main-repo/.git',
    execTmpDir: '/tmp/exec-tmp',
    dataDir: '/tmp/data',
    otherWorkspaces: ['/tmp/main-repo'],
    policy: effective,
  }, 'darwin')
  assert.match(sbplSshAgent, /known_hosts/)
  assert.match(sbplSshAgent, /\\\.pub\$/)
  assert.match(sbplSshAgent, /\/tmp\/main-repo\/\.git/)

  if (!isMacOs) return

  const scratch = await mkdtemp(join(tmpdir(), 'oma-wt-seatbelt-'))
  const repoDir = join(scratch, 'repo')
  const remoteDir = join(scratch, 'remote.git')
  const dataDir = join(scratch, 'host-data')
  const managedWt = join(dataDir, 'worktrees', 'ws1', 'feat-isolated')
  await mkdir(repoDir, { recursive: true })
  await mkdir(join(dataDir, 'worktrees', 'ws1'), { recursive: true })
  await writeFile(join(dataDir, 'preferences.json'), '{"secret":"HOST_PREF_LOCKED"}\n')
  await initGitRepoWithBareRemote(repoDir, remoteDir)
  await git(['worktree', 'add', '-b', 'feat/isolated', managedWt, 'main'], repoDir)

  const manager = new SandboxManager(dataDir)
  try {
    const env = await manager.createExecutionEnv({
      cwd: managedWt,
      policy: {
        ...DEFAULT_SANDBOX_POLICY,
        enabled: true,
        filesystemMode: 'workspace-write',
        networkMode: 'on',
        gitCredentials: 'ssh-agent',
      },
      otherWorkspaces: [repoDir],
    })

    // Git commit inside managed worktree nested under dataDir succeeds while main repo & host preferences stay blocked
    let commitOut = ''
    const commitRes = await env.exec(
      'echo "wt-edit" > app.txt && git add app.txt && git commit -m "feat: sandboxed worktree commit" && git rev-parse --abbrev-ref HEAD',
      { onOutput: text => { commitOut += text }, timeout: 15 },
      BACKGROUND_CONTEXT,
    )
    assert.equal(commitRes.ok, true)
    assert.equal(commitRes.value.exitCode, 0, commitOut)
    assert.match(commitOut, /feat\/isolated/)

    let leakOut = ''
    const leakRes = await env.exec(
      `cat "${join(repoDir, 'main-only-secret.txt')}" "${join(dataDir, 'preferences.json')}" 2>&1`,
      { onOutput: text => { leakOut += text }, timeout: 10 },
      BACKGROUND_CONTEXT,
    )
    assert.equal(leakRes.ok, true)
    assert.notEqual(leakRes.value.exitCode, 0)
    assert.doesNotMatch(leakOut, /MAIN_WORKTREE_ISOLATED/)
    assert.doesNotMatch(leakOut, /HOST_PREF_LOCKED/)
    assert.match(leakOut, /Operation not permitted/)

    // Main worktree file must remain untouched
    assert.equal(await readFile(join(repoDir, 'app.txt'), 'utf8'), 'initial-main-content\n')
  } finally {
    await manager.close()
    await rm(scratch, { recursive: true, force: true })
  }
})

test('Parallel Coder sessions use isolated Git worktrees under OS sandbox, survive restart, block missing path without fallback, and protect dirty cleanup', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const repoDir = working.paths[0]
  const remoteDir = join(working.projects, 'remote.git')
  const existingWtDir = join(working.projects, 'existing-wt')
  await initGitRepoWithBareRemote(repoDir, remoteDir)
  await git(['worktree', 'add', '-b', 'feat/existing-wt', existingWtDir, 'main'], repoDir)

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const userIndices = messages.map((m, i) => (m.role === 'user' ? i : -1)).filter(i => i >= 0)
    const lastUserText = String(messages[userIndices.at(-1)]?.content ?? '')
    const turnStart = userIndices.at(-1) ?? 0
    const turnTools = messages.slice(turnStart).filter(m => m.role === 'tool')

    const match = /WT_EDIT:([A-Z0-9_-]+)/.exec(lastUserText)
    if (match) {
      const marker = match[1]
      if (turnTools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_wt_' + randomUUID(),
            type: 'function',
            function: {
              name: 'bash',
              arguments: JSON.stringify({
                command: `echo "${marker}" > app.txt && git add app.txt && git commit -m "feat: ${marker}" && git rev-parse --abbrev-ref HEAD`,
              }),
            },
          }],
        }, 'tool_calls')
      }
      return sseReply(response, model, { content: `DONE_${marker}` }, 'stop')
    }
    return sseReply(response, model, { content: 'OK' }, 'stop')
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  const { port } = endpoint.address()

  try {
    let host = await working.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Worktree Fixture LLM',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        key: 'fixture-key',
        models: [{ id: 'wt-model', name: 'WT Model', contextWindow: 16384, maxTokens: 1024 }],
      },
    })
    const provider = catalog.managedProviders.at(-1)
    await json(host, '/models/default', { body: { provider, modelId: 'wt-model' } })

    // Create a Coder profile with worktreeDefault: 'new'
    const coderProfile = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Coder',
        description: 'Autonomous coding agent',
        instructions: 'Make requested edits and commit them cleanly.',
        skillIds: [],
        extensionIds: [],
        mcpServers: [],
        worktreeDefault: 'new',
      },
    })
    assert.equal(coderProfile.worktreeDefault, 'new')

    // Enable OS sandbox on macOS with ssh-agent credentials so we verify real Seatbelt + worktree
    if (isMacOs) {
      await json(host, '/settings/sandbox', {
        body: {
          ...DEFAULT_SANDBOX_POLICY,
          enabled: true,
          filesystemMode: 'workspace-write',
          networkMode: 'on',
          gitCredentials: 'ssh-agent',
        },
      })
    }

    const settings = await json(host, '/settings')
    const gitWorkspace = settings.workspaces.find(item => item.label === 'workspace-one')
    assert.ok(gitWorkspace)

    const wsGit = await json(host, `/workspaces/${gitWorkspace.id}/git`)
    assert.equal(wsGit.isGitRepo, true)
    assert.equal(wsGit.currentBranch, 'main')
    assert.ok(wsGit.worktrees.some(item => item.branch === 'feat/existing-wt'))

    // Start two parallel Coder sessions in the same repo with distinct branches & worktrees
    const sessionA = await json(host, '/sessions', {
      status: 201,
      body: {
        workspace: gitWorkspace.id,
        profile: coderProfile.id,
        worktree: { mode: 'new', branch: 'feat/session-a' },
      },
    })
    const sessionB = await json(host, '/sessions', {
      status: 201,
      body: {
        workspace: gitWorkspace.id,
        profile: coderProfile.id,
        worktree: { mode: 'new', branch: 'feat/session-b' },
      },
    })
    assert.equal(sessionA.worktree?.mode, 'managed')
    assert.equal(sessionA.worktree?.branch, 'feat/session-a')
    assert.equal(sessionB.worktree?.branch, 'feat/session-b')
    assert.notEqual(sessionA.worktree?.path, sessionB.worktree?.path)

    // Branch-in-use conflict returns HTTP 409
    const conflictRes = await fetch(host.url + '/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: gitWorkspace.id,
        profile: coderProfile.id,
        worktree: { mode: 'new', branch: 'feat/session-a' },
      }),
    })
    assert.equal(conflictRes.status, 409)
    const conflictBody = await conflictRes.json()
    assert.match(conflictBody.error, /already checked out/i)

    // Attach existing user-owned worktree
    const sessionExisting = await json(host, '/sessions', {
      status: 201,
      body: {
        workspace: gitWorkspace.id,
        profile: coderProfile.id,
        worktree: { mode: 'existing', path: existingWtDir },
      },
    })
    assert.equal(sessionExisting.worktree?.mode, 'existing')
    assert.equal(sessionExisting.worktree?.branch, 'feat/existing-wt')

    // Run parallel edits to the SAME file (app.txt) in Session A and Session B
    await Promise.all([
      json(host, `/sessions/${sessionA.id}/messages`, { status: 202, body: { text: 'WT_EDIT:ALPHA_ONE', requestId: randomUUID() } }),
      json(host, `/sessions/${sessionB.id}/messages`, { status: 202, body: { text: 'WT_EDIT:BETA_TWO', requestId: randomUUID() } }),
    ])
    await Promise.all([
      eventUntil(host, sessionA.id, s => !s.busy && s.messages.some(m => m.kind === 'assistant' && m.text.includes('DONE_ALPHA_ONE')), 25_000),
      eventUntil(host, sessionB.id, s => !s.busy && s.messages.some(m => m.kind === 'assistant' && m.text.includes('DONE_BETA_TWO')), 25_000),
    ])

    // Verify complete isolation: A, B, and main each hold their own app.txt
    assert.equal((await readFile(join(sessionA.worktree.path, 'app.txt'), 'utf8')).trim(), 'ALPHA_ONE')
    assert.equal((await readFile(join(sessionB.worktree.path, 'app.txt'), 'utf8')).trim(), 'BETA_TWO')
    assert.equal((await readFile(join(repoDir, 'app.txt'), 'utf8')).trim(), 'initial-main-content')

    // Verify sessionGit status & host-side push for Session A
    const gitA = await json(host, `/sessions/${sessionA.id}/git`)
    assert.equal(gitA.isGitRepo, true)
    assert.equal(gitA.mode, 'managed')
    assert.equal(gitA.status, 'ok')
    assert.equal(gitA.branch, 'feat/session-a')
    assert.equal(gitA.clean, true)
    assert.equal(gitA.canPush, true)
    assert.ok(gitA.recentCommits.some(c => c.subject.includes('ALPHA_ONE')))

    const pushA = await json(host, `/sessions/${sessionA.id}/git/push`, { body: {} })
    assert.equal(pushA.ok, true)
    assert.equal(pushA.branch, 'feat/session-a')
    assert.equal(pushA.remote, 'origin')
    const { stdout: remoteRefs } = await git(['branch', '--list'], remoteDir)
    assert.match(remoteRefs, /feat\/session-a/)

    // Main-branch push without allowMain returns 409 confirmation guard
    const mainSession = await json(host, '/sessions', { status: 201, body: { workspace: gitWorkspace.id, profile: coderProfile.id } })
    const mainPushGuard = await fetch(host.url + `/api/sessions/${mainSession.id}/git/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    assert.equal(mainPushGuard.status, 409)

    // Restart Host and verify bindings persist across restart
    await host.stop()
    host = await working.start()

    const listedAfterRestart = await json(host, '/sessions')
    const restoredA = listedAfterRestart.find(item => item.id === sessionA.id)
    const restoredB = listedAfterRestart.find(item => item.id === sessionB.id)
    assert.equal(restoredA?.worktree?.path, sessionA.worktree.path)
    assert.equal(restoredA?.worktreeStatus, 'ok')
    assert.equal(restoredB?.worktree?.path, sessionB.worktree.path)
    assert.equal(restoredB?.worktreeStatus, 'ok')

    // Delete Session B's worktree externally -> must report 'missing' and refuse to silently fall back to main workspace
    await rm(sessionB.worktree.path, { recursive: true, force: true })
    const gitBMissing = await json(host, `/sessions/${sessionB.id}/git`)
    assert.equal(gitBMissing.status, 'missing')
    assert.match(gitBMissing.statusDetail ?? '', /Refusing to fall back/i)

    const sendToMissing = await fetch(host.url + `/api/sessions/${sessionB.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'WT_EDIT:SHOULD_FAIL', requestId: randomUUID() }),
    })
    assert.equal(sendToMissing.status, 409)
    assert.equal((await readFile(join(repoDir, 'app.txt'), 'utf8')).trim(), 'initial-main-content')

    // Existing worktree is never deleted by removeSessionWorktree
    const existingRemove = await json(host, `/sessions/${sessionExisting.id}/worktree/remove`, { body: { force: true } })
    assert.equal(existingRemove.removed, false)
    assert.equal(await exists(existingWtDir), true)

    // Dirty managed worktree is protected when removing without force
    const dirtyFile = join(sessionA.worktree.path, 'uncommitted.txt')
    await writeFile(dirtyFile, 'DO_NOT_LOSE_ME\n')
    const dirtyRemove = await json(host, `/sessions/${sessionA.id}/worktree/remove`, { body: {} })
    assert.equal(dirtyRemove.removed, false)
    assert.equal(dirtyRemove.dirty, true)
    assert.equal(dirtyRemove.uncommittedCount, 1)
    assert.equal(await exists(dirtyFile), true)

    // Clean managed worktree removes cleanly
    await rm(dirtyFile)
    const cleanRemove = await json(host, `/sessions/${sessionA.id}/worktree/remove`, { body: {} })
    assert.equal(cleanRemove.removed, true)
    assert.equal(await exists(sessionA.worktree.path), false)
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await working.close()
  }
})

test('Chrome E2E: New chat worktree picker, topbar branch badge, right drawer Git tab, Developer mode hot-toggle, and 390px layout', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const repoDir = working.paths[0]
  const remoteDir = join(working.projects, 'ui-remote.git')
  await initGitRepoWithBareRemote(repoDir, remoteDir)

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model } = JSON.parse(Buffer.concat(chunks))
    return sseReply(response, model, { content: 'UI_WT_READY' }, 'stop')
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  const { port } = endpoint.address()

  const host = await working.start()
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined),
  })
  try {
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'UI Fixture',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        key: 'fixture-key',
        models: [{ id: 'ui-model', name: 'UI Model', contextWindow: 16384, maxTokens: 1024 }],
      },
    })
    await json(host, '/models/default', { body: { provider: catalog.managedProviders.at(-1), modelId: 'ui-model' } })
    await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Coder UI',
        description: 'Coder profile',
        instructions: 'Write clean code.',
        skillIds: [],
        extensionIds: [],
        mcpServers: [],
        worktreeDefault: 'new',
      },
    })

    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    await page.addInitScript(() => {
      if (localStorage.getItem('ohmyagent.removed-ui-plugins') === null && localStorage.getItem('ohmyagent.enabled-ui-plugins') === null) {
        localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools')
      }
    })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(host.url)

    // Select workspace-one (Git repo) in New Chat
    const wsButton = page.getByRole('combobox', { name: 'Workspace' })
    await wsButton.click()
    await page.getByRole('option', { name: 'workspace-one' }).click()

    // Worktree picker should appear for Git repo
    const wtButton = page.getByRole('combobox', { name: 'Git worktree' })
    await wtButton.waitFor()

    // Select Coder UI profile (worktreeDefault: 'new') -> automatically switches to New worktree and shows branch input
    const profileButton = page.getByRole('combobox', { name: 'Agent' })
    await profileButton.click()
    await page.getByRole('option', { name: 'Coder UI' }).click()

    const branchInput = page.getByRole('textbox', { name: 'New worktree branch name' })
    await branchInput.waitFor()
    await branchInput.fill('feat/chrome-wt')

    // Send first message to create the worktree-bound session
    await page.getByRole('textbox', { name: 'Message' }).fill('Hello from worktree')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText('UI_WT_READY', { exact: true }).waitFor({ timeout: 20_000 })

    // Topbar displays worktree branch badge; clicking opens right drawer directly to Git tab
    const gitBadge = page.getByRole('button', { name: /Git worktree: feat\/chrome-wt/ })
    await gitBadge.waitFor()
    await gitBadge.click()

    const drawer = page.getByRole('dialog')
    await drawer.getByText('Managed worktree').waitFor()
    await drawer.getByText('feat/chrome-wt').first().waitFor()
    await drawer.getByRole('button', { name: 'Push branch' }).waitFor()
    await drawer.getByRole('button', { name: 'Remove worktree' }).waitFor()

    // Hot-toggle Harness Lab OFF in Settings -> General (Cordis unloads Trace & Git badge/tab without reload)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settingsDialog = page.getByRole('dialog', { name: 'Settings' })
    await settingsDialog.getByRole('button', { name: 'General', exact: true }).click()
    const devSwitch = settingsDialog.getByRole('switch', { name: /Enable Harness Lab/ })
    assert.equal(await devSwitch.isChecked(), true)
    await devSwitch.click()
    assert.equal(await devSwitch.isChecked(), false)
    await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()

    assert.equal(await page.getByRole('tab', { name: 'Trace' }).count(), 0)
    assert.equal(await page.getByRole('button', { name: /Git worktree: feat\/chrome-wt/ }).count(), 0)

    // Hot-toggle Developer mode back ON -> Git badge & Trace reappear immediately
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settingsDialog.getByRole('button', { name: 'General', exact: true }).click()
    await devSwitch.click()
    assert.equal(await devSwitch.isChecked(), true)
    await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()
    await gitBadge.waitFor()

    // Verify 390px narrow mobile viewport has zero horizontal overflow (drawer stays open as responsive modal)
    await page.setViewportSize({ width: 390, height: 844 })
    await drawer.getByText('Managed worktree').waitFor()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.equal(overflow, 0, `Expected zero horizontal overflow at 390px, got ${overflow}px`)

    // Verify Sandbox settings exposes Git / SSH credentials option
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settingsDialog.getByRole('button', { name: 'Sandbox', exact: true }).click()
    await settingsDialog.getByRole('combobox', { name: 'Git / SSH credentials', exact: true }).waitFor()
    await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()

    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    endpoint.closeAllConnections()
    endpoint.close()
    await working.close()
  }
})
