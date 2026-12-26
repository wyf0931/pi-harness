import { strict as assert } from 'node:assert'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DEFAULT_SANDBOX_POLICY, SANDBOX_BACKENDS } from '../packages/protocol/index.ts'
import {
  LINUX_BWRAP_SYSTEM_RO_DIRS,
  LINUX_SENSITIVE_HOME_DIRS,
  LINUX_SENSITIVE_HOME_FILES,
  SandboxManager,
  SandboxUnavailableError,
  buildLinuxBwrapArgs,
  createLinuxBwrapBackend,
  normalizeSandboxPolicy,
  resolveEffectiveSandboxPolicy,
} from '../packages/pi-adapter/sandbox.ts'

function basePolicy(overrides = {}) {
  return resolveEffectiveSandboxPolicy(normalizeSandboxPolicy({
    ...DEFAULT_SANDBOX_POLICY,
    enabled: true,
    backend: 'linux-bwrap',
    ...overrides,
  }))
}

/** Collect all occurrences of a flag with `arity` following arguments. */
function collectFlagArgs(argv, flag, arity) {
  const matches = []
  const sepIndex = argv.indexOf('--')
  const limit = sepIndex === -1 ? argv.length : sepIndex
  for (let i = 0; i < limit; i++) {
    if (argv[i] === flag) {
      matches.push(argv.slice(i + 1, i + 1 + arity))
      i += arity
    }
  }
  return matches
}

function hasBindPair(argv, flag, src, dest = src) {
  return collectFlagArgs(argv, flag, 2).some(([a, b]) => a === src && b === dest)
}

function hasSingleFlagArg(argv, flag, value) {
  return collectFlagArgs(argv, flag, 1).some(([a]) => a === value)
}

function indexOfPair(argv, flag, value) {
  const sepIndex = argv.indexOf('--')
  const limit = sepIndex === -1 ? argv.length : sepIndex
  for (let i = 0; i < limit - 1; i++) {
    if (argv[i] === flag && argv[i + 1] === value) return i
  }
  return -1
}

test('SANDBOX_BACKENDS protocol includes linux-bwrap and normalizeSandboxPolicy preserves it', () => {
  assert.ok(SANDBOX_BACKENDS.includes('linux-bwrap'))
  const policy = normalizeSandboxPolicy({ backend: 'linux-bwrap', enabled: true })
  assert.equal(policy.backend, 'linux-bwrap')
})

test('buildLinuxBwrapArgs enforces workspace-write isolation, namespaces, system ro-binds, and sensitive home masking', () => {
  const home = '/home/alice'
  const workspace = '/home/alice/projects/app'
  const otherWs = '/home/alice/projects/other-repo'
  const dataDir = '/home/alice/.local/share/ohmyagent'
  const execTmp = '/tmp/oma-sandbox-123/exec-1'

  const argv = buildLinuxBwrapArgs(
    basePolicy({
      filesystemMode: 'workspace-write',
      networkMode: 'off',
      gitCredentials: 'off',
      extraReadPaths: ['/opt/datasets', join(dataDir, 'preferences.json')],
      extraWritePaths: ['/var/cache/builds', join(dataDir, 'sessions.sqlite')],
      sanitizeEnv: true,
    }),
    '/bin/bash',
    ['-c', 'echo hello'],
    {
      workspaceRoot: workspace,
      cwd: workspace,
      homeDir: home,
      execTmpDir: execTmp,
      dataDir,
      otherWorkspaces: [otherWs],
      env: {
        PATH: '/usr/bin:/bin',
        OPENAI_API_KEY: 'sk-secret',
        GITHUB_TOKEN: 'ghp-secret',
        SAFE_FLAG: '1',
      },
    },
  )

  // Process & namespace isolation flags
  assert.ok(argv.includes('--die-with-parent'))
  assert.ok(argv.includes('--new-session'))
  assert.ok(argv.includes('--unshare-pid'))
  assert.ok(argv.includes('--unshare-ipc'))
  assert.ok(argv.includes('--unshare-uts'))
  assert.ok(argv.includes('--unshare-net'))

  // Virtual filesystems & isolated per-run temp dir
  assert.ok(hasSingleFlagArg(argv, '--proc', '/proc'))
  assert.ok(hasSingleFlagArg(argv, '--dev', '/dev'))
  assert.ok(hasSingleFlagArg(argv, '--tmpfs', '/tmp'))
  assert.ok(hasBindPair(argv, '--bind', execTmp))
  assert.ok(indexOfPair(argv, '--tmpfs', '/tmp') < indexOfPair(argv, '--bind', execTmp))

  // System read-only directories
  for (const sysDir of LINUX_BWRAP_SYSTEM_RO_DIRS) {
    assert.ok(hasBindPair(argv, '--ro-bind', sysDir), `missing --ro-bind for ${sysDir}`)
  }

  // $HOME is read-only and all sensitive dirs/files are masked AFTER --ro-bind $HOME
  assert.ok(hasBindPair(argv, '--ro-bind', home))
  const homeBindIndex = indexOfPair(argv, '--ro-bind', home)
  for (const rel of LINUX_SENSITIVE_HOME_DIRS) {
    const target = join(home, rel)
    assert.ok(hasSingleFlagArg(argv, '--tmpfs', target), `sensitive dir ${target} must be masked with --tmpfs`)
    assert.ok(indexOfPair(argv, '--tmpfs', target) > homeBindIndex, `${target} must be masked after $HOME ro-bind`)
  }
  for (const rel of LINUX_SENSITIVE_HOME_FILES) {
    const target = join(home, rel)
    assert.ok(hasBindPair(argv, '--ro-bind', '/dev/null', target), `sensitive file ${target} must be masked with /dev/null`)
  }

  // Workspace, extraWritePaths, extraReadPaths
  assert.ok(hasBindPair(argv, '--bind', workspace))
  assert.ok(hasBindPair(argv, '--ro-bind', '/opt/datasets'))
  assert.ok(hasBindPair(argv, '--bind', '/var/cache/builds'))

  // Sibling workspace under $HOME & Host dataDir are masked; dataDir entries in extraRead/Write are stripped
  assert.ok(hasSingleFlagArg(argv, '--tmpfs', otherWs))
  assert.ok(hasSingleFlagArg(argv, '--tmpfs', dataDir))
  assert.equal(hasBindPair(argv, '--ro-bind', join(dataDir, 'preferences.json')), false)
  assert.equal(hasBindPair(argv, '--bind', join(dataDir, 'sessions.sqlite')), false)

  // Env scrubbing & SSH_AUTH_SOCK unset in gitCredentials: off
  assert.ok(hasSingleFlagArg(argv, '--unsetenv', 'SSH_AUTH_SOCK'))
  assert.ok(hasSingleFlagArg(argv, '--unsetenv', 'OPENAI_API_KEY'))
  assert.ok(hasSingleFlagArg(argv, '--unsetenv', 'GITHUB_TOKEN'))
  assert.equal(hasSingleFlagArg(argv, '--unsetenv', 'SAFE_FLAG'), false)
  assert.equal(hasSingleFlagArg(argv, '--unsetenv', 'PATH'), false)

  // Working directory & trailing command delimiter
  assert.ok(hasSingleFlagArg(argv, '--chdir', workspace))
  const sepIndex = argv.indexOf('--')
  assert.deepEqual(argv.slice(sepIndex), ['--', '/bin/bash', '-c', 'echo hello'])
})

test('buildLinuxBwrapArgs in workspace-strict omits $HOME completely and sets GIT_CONFIG_GLOBAL=/dev/null', () => {
  const home = '/home/alice'
  const workspace = '/home/alice/projects/app'
  const otherWs = '/home/alice/projects/secret-repo'
  const dataDir = '/home/alice/.local/share/ohmyagent'

  const argv = buildLinuxBwrapArgs(
    basePolicy({
      filesystemMode: 'workspace-strict',
      networkMode: 'on',
      gitCredentials: 'off',
      extraReadPaths: ['/srv/shared'],
      extraWritePaths: ['/srv/output'],
    }),
    'git',
    ['status'],
    {
      workspaceRoot: workspace,
      homeDir: home,
      dataDir,
      otherWorkspaces: [otherWs],
    },
  )

  // Network allowed => no --unshare-net
  assert.equal(argv.includes('--unshare-net'), false)

  // $HOME is NOT mounted at all in workspace-strict mode
  assert.equal(hasBindPair(argv, '--ro-bind', home), false)
  assert.equal(hasBindPair(argv, '--bind', home), false)

  // Sensitive dirs & unmounted sibling workspace need not be tmpfs-mounted when $HOME is absent
  assert.equal(hasSingleFlagArg(argv, '--tmpfs', join(home, '.ssh')), false)
  assert.equal(hasSingleFlagArg(argv, '--tmpfs', otherWs), false)

  // Only workspace, extraReadPaths, and extraWritePaths are bound
  assert.ok(hasBindPair(argv, '--bind', workspace))
  assert.ok(hasBindPair(argv, '--ro-bind', '/srv/shared'))
  assert.ok(hasBindPair(argv, '--bind', '/srv/output'))

  // GIT_CONFIG_GLOBAL isolated when strict + gitCredentials: off
  assert.ok(hasBindPair(argv, '--setenv', 'GIT_CONFIG_GLOBAL', '/dev/null'))
  assert.ok(hasSingleFlagArg(argv, '--unsetenv', 'SSH_AUTH_SOCK'))
})

test('buildLinuxBwrapArgs protects dataDir even when nested inside workspace or hosting managed worktree', () => {
  // Case 1: dataDir nested inside workspace (.pi-harness dev layout)
  const nestedWs = '/home/alice/repo'
  const nestedData = '/home/alice/repo/.pi-harness'
  const nestedArgv = buildLinuxBwrapArgs(
    basePolicy({ filesystemMode: 'workspace-strict' }),
    'ls',
    [],
    { workspaceRoot: nestedWs, homeDir: '/home/alice', dataDir: nestedData },
  )
  const wsIdx = indexOfPair(nestedArgv, '--bind', nestedWs)
  const dataMaskIdx = indexOfPair(nestedArgv, '--tmpfs', nestedData)
  assert.ok(wsIdx >= 0 && dataMaskIdx > wsIdx, 'nested dataDir must be masked with --tmpfs AFTER workspace --bind')

  // Case 2: managed worktree inside dataDir (<dataDir>/worktrees/feat-1) + conversation uploadDir
  const hostData = '/home/alice/.local/share/ohmyagent'
  const managedWt = join(hostData, 'worktrees', 'feat-1')
  const gitCommon = '/home/alice/repo/.git'
  const uploadDir = join(hostData, 'uploads', 'conv-42')
  const managedArgv = buildLinuxBwrapArgs(
    basePolicy({ filesystemMode: 'workspace-write' }),
    'git',
    ['diff'],
    {
      workspaceRoot: managedWt,
      homeDir: '/home/alice',
      dataDir: hostData,
      gitCommonDir: gitCommon,
      uploadDir,
    },
  )
  const hostDataMaskIdx = indexOfPair(managedArgv, '--tmpfs', hostData)
  const managedWtBindIdx = indexOfPair(managedArgv, '--bind', managedWt)
  const uploadBindIdx = indexOfPair(managedArgv, '--ro-bind', uploadDir)
  assert.ok(hostDataMaskIdx >= 0, 'host dataDir root must be masked')
  assert.ok(managedWtBindIdx > hostDataMaskIdx, 'managed worktree must be re-bound RW after dataDir mask')
  assert.ok(uploadBindIdx > hostDataMaskIdx, 'conversation uploadDir must be re-bound RO after dataDir mask')
  assert.ok(hasBindPair(managedArgv, '--bind', gitCommon), 'linked git-common-dir must be bound RW')
})

test('buildLinuxBwrapArgs supports ssh-agent forwarding without exposing private keys, and host git credentials mode', () => {
  const home = '/home/alice'
  const workspace = '/home/alice/repo'
  const sock = '/run/user/1000/ssh-agent.sock'

  // 1. ssh-agent mode: ~/.ssh remains masked via --tmpfs, only non-secret files + socket are forwarded
  const agentArgv = buildLinuxBwrapArgs(
    basePolicy({
      filesystemMode: 'workspace-write',
      networkMode: 'on',
      gitCredentials: 'ssh-agent',
    }),
    'git',
    ['push'],
    {
      workspaceRoot: workspace,
      homeDir: home,
      sshAuthSock: sock,
      existingSshPublicKeyPaths: [join(home, '.ssh', 'id_ed25519.pub')],
    },
  )

  const sshMaskIdx = indexOfPair(agentArgv, '--tmpfs', join(home, '.ssh'))
  const knownHostsIdx = indexOfPair(agentArgv, '--ro-bind', join(home, '.ssh', 'known_hosts'))
  const pubKeyIdx = indexOfPair(agentArgv, '--ro-bind', join(home, '.ssh', 'id_ed25519.pub'))
  assert.ok(sshMaskIdx >= 0, '~/.ssh must stay masked with --tmpfs so private keys remain hidden')
  assert.ok(knownHostsIdx > sshMaskIdx, 'known_hosts must be re-exposed RO after ~/.ssh mask')
  assert.ok(pubKeyIdx > sshMaskIdx, '*.pub must be re-exposed RO after ~/.ssh mask')
  assert.ok(hasBindPair(agentArgv, '--ro-bind', join(home, '.ssh', 'config')))
  assert.ok(hasBindPair(agentArgv, '--ro-bind', join(home, '.gitconfig')))
  assert.ok(hasBindPair(agentArgv, '--bind', sock))
  assert.ok(hasBindPair(agentArgv, '--setenv', 'SSH_AUTH_SOCK', sock))
  assert.equal(hasSingleFlagArg(agentArgv, '--unsetenv', 'SSH_AUTH_SOCK'), false)
  // Private keys are never explicitly bound
  assert.equal(hasBindPair(agentArgv, '--ro-bind', join(home, '.ssh', 'id_ed25519')), false)

  // 2. host mode in workspace-write: .ssh, .config/gh, .git-credentials are NOT masked
  const hostWriteArgv = buildLinuxBwrapArgs(
    basePolicy({
      filesystemMode: 'workspace-write',
      gitCredentials: 'host',
    }),
    'gh',
    ['pr', 'list'],
    { workspaceRoot: workspace, homeDir: home, sshAuthSock: sock },
  )
  assert.equal(hasSingleFlagArg(hostWriteArgv, '--tmpfs', join(home, '.ssh')), false)
  assert.equal(hasSingleFlagArg(hostWriteArgv, '--tmpfs', join(home, '.config/gh')), false)
  assert.equal(hasBindPair(hostWriteArgv, '--ro-bind', '/dev/null', join(home, '.git-credentials')), false)
  // Other sensitive directories remain masked!
  assert.ok(hasSingleFlagArg(hostWriteArgv, '--tmpfs', join(home, '.aws')))
  assert.ok(hasSingleFlagArg(hostWriteArgv, '--tmpfs', join(home, '.kube')))
  assert.ok(hasBindPair(hostWriteArgv, '--bind', sock))

  // 3. host mode in workspace-strict: explicitly ro-binds .ssh, .config/gh, .git-credentials, .gitconfig, .config/git
  const hostStrictArgv = buildLinuxBwrapArgs(
    basePolicy({
      filesystemMode: 'workspace-strict',
      gitCredentials: 'host',
    }),
    'git',
    ['fetch'],
    { workspaceRoot: workspace, homeDir: home },
  )
  assert.equal(hasBindPair(hostStrictArgv, '--ro-bind', home), false)
  assert.ok(hasBindPair(hostStrictArgv, '--ro-bind', join(home, '.ssh')))
  assert.ok(hasBindPair(hostStrictArgv, '--ro-bind', join(home, '.config/gh')))
  assert.ok(hasBindPair(hostStrictArgv, '--ro-bind', join(home, '.git-credentials')))
  assert.ok(hasBindPair(hostStrictArgv, '--ro-bind', join(home, '.gitconfig')))
  assert.ok(hasBindPair(hostStrictArgv, '--ro-bind', join(home, '.config/git')))
})

test('buildLinuxBwrapArgs rejects control characters in paths to prevent argument injection', () => {
  assert.throws(
    () => buildLinuxBwrapArgs(basePolicy(), 'echo', ['hi'], { workspaceRoot: '/tmp/bad\npath' }),
    /control characters/i,
  )
  assert.throws(
    () => buildLinuxBwrapArgs(basePolicy({ extraReadPaths: ['/tmp/null\0byte'] }), 'echo', ['hi'], { workspaceRoot: '/tmp/ok' }),
    /control characters/i,
  )
})

test('SandboxManager auto-selects linux-bwrap on mock linux, probes userns capability, wraps commands, and fails closed on errors/unsupported platforms', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'oma-linux-bwrap-test-'))
  try {
    const dataDir = join(scratch, 'host-data')
    const workspace = join(scratch, 'workspace')
    await mkdir(dataDir, { recursive: true })
    await mkdir(workspace, { recursive: true })

    // 1. Mock healthy bwrap binary: verifies probe invokes `--ro-bind / / -- true`
    const probeArgsLog = join(scratch, 'probe-args.txt')
    const fakeBwrap = join(scratch, 'fake-bwrap')
    await writeFile(
      fakeBwrap,
      `#!/bin/sh\nprintf '%s\\n' "$@" > "${probeArgsLog}"\nexit 0\n`,
    )
    await chmod(fakeBwrap, 0o755)

    const linuxManager = new SandboxManager(dataDir, {
      platform: 'linux',
      bwrapPath: fakeBwrap,
    })
    const status = await linuxManager.status('auto')
    assert.equal(status.platform, 'linux')
    assert.equal(status.available, true)
    assert.equal(status.activeBackend, 'linux-bwrap')
    assert.match(status.detail, /Ready/)
    assert.equal(status.backends.some(b => b.id === 'linux-bwrap' && b.available), true)
    assert.equal(status.backends.some(b => b.id === 'macos-seatbelt' && !b.available), true)
    const loggedProbeArgs = (await readFile(probeArgsLog, 'utf8')).trim().split('\n')
    assert.deepEqual(loggedProbeArgs, ['--ro-bind', '/', '/', '--', 'true'])

    // Verify backend wrapCommand builds full bwrap argv with fake binary
    const backend = createLinuxBwrapBackend({ platform: 'linux', bwrapPath: fakeBwrap })
    const wrapped = await backend.wrapCommand(['/bin/echo', 'hello'], {
      workspaceRoot: workspace,
      execTmpDir: join(scratch, 'exec-tmp'),
      dataDir,
      otherWorkspaces: [],
      policy: basePolicy({ filesystemMode: 'workspace-strict', networkMode: 'off' }),
    })
    assert.equal(wrapped[0], fakeBwrap)
    assert.ok(wrapped.includes('--die-with-parent'))
    assert.ok(wrapped.includes('--unshare-net'))
    assert.deepEqual(wrapped.slice(wrapped.indexOf('--')), ['--', '/bin/echo', 'hello'])

    // 2. Mock failing user-namespace probe (e.g., AppArmor / unprivileged_userns_clone=0) => fail-closed
    const deniedBwrap = join(scratch, 'denied-bwrap')
    await writeFile(
      deniedBwrap,
      '#!/bin/sh\necho "bwrap: setting up uid map: Permission denied" >&2\nexit 1\n',
    )
    await chmod(deniedBwrap, 0o755)

    const deniedManager = new SandboxManager(dataDir, {
      platform: 'linux',
      bwrapPath: deniedBwrap,
    })
    const deniedStatus = await deniedManager.status('auto')
    assert.equal(deniedStatus.available, false)
    assert.equal(deniedStatus.activeBackend, null)
    assert.match(deniedStatus.detail, /user-namespace probe failed/i)
    await assert.rejects(
      () => deniedManager.createExecutionEnv({
        cwd: workspace,
        policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'auto' },
        otherWorkspaces: [],
      }),
      error => error instanceof SandboxUnavailableError && /Refusing to fall back/i.test(error.message),
    )

    // 3. Missing bwrap binary => fail-closed
    const missingManager = new SandboxManager(dataDir, {
      platform: 'linux',
      bwrapPath: join(scratch, 'no-such-bwrap'),
    })
    const missingStatus = await missingManager.status('linux-bwrap')
    assert.equal(missingStatus.available, false)
    assert.match(missingStatus.detail, /not found or not executable/i)
    await assert.rejects(
      () => missingManager.createExecutionEnv({
        cwd: workspace,
        policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'linux-bwrap' },
        otherWorkspaces: [],
      }),
      error => error instanceof SandboxUnavailableError && /missing or not executable/i.test(error.message),
    )

    // 4. Unsupported platform (win32) => clear diagnostic message & fail-closed
    const winManager = new SandboxManager(dataDir, { platform: 'win32' })
    const winStatus = await winManager.status('auto')
    assert.equal(winStatus.available, false)
    assert.equal(winStatus.activeBackend, null)
    assert.match(winStatus.detail, /No OS sandbox backend is available on win32/i)
    assert.match(winStatus.detail, /macos-seatbelt/)
    assert.match(winStatus.detail, /linux-bwrap/)
    await assert.rejects(
      () => winManager.createExecutionEnv({
        cwd: workspace,
        policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'auto' },
        otherWorkspaces: [],
      }),
      error => error instanceof SandboxUnavailableError && /Refusing to fall back/i.test(error.message),
    )

    // 5. Explicitly requesting linux-bwrap on darwin fails closed
    const darwinWrongBackend = new SandboxManager(dataDir, { platform: 'darwin', bwrapPath: fakeBwrap })
    const wrongStatus = await darwinWrongBackend.status('linux-bwrap')
    assert.equal(wrongStatus.available, false)
    assert.match(wrongStatus.detail, /requires Linux/i)
    await assert.rejects(
      () => darwinWrongBackend.createExecutionEnv({
        cwd: workspace,
        policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'linux-bwrap' },
        otherWorkspaces: [],
      }),
      error => error instanceof SandboxUnavailableError && /unavailable on darwin/i.test(error.message),
    )
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})
