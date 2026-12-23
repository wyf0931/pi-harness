import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import test from 'node:test'
import {
  isMissingExecutableError,
  missingExecutableMessage,
  resolveExternalExecutable,
} from '../apps/server/executables.ts'
import {
  fetchSkillRegistryCatalog,
  installRegistrySkill,
  SkillConflictError,
  uninstallRegistrySkill,
} from '../apps/server/skill-registry.ts'
import { DEFAULT_SKILL_DISCOVERY } from '../packages/protocol/index.ts'

async function writeFakeNpx(file, logFile) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const args = process.argv.slice(2)
if (process.env.FAKE_NPX_LOG) fs.appendFileSync(process.env.FAKE_NPX_LOG, JSON.stringify({ args, path: process.env.PATH, home: process.env.HOME }) + '\\n')
const ref = args[3] || 'fake/skill@fake-skill'
const name = ref.split('@').pop()
const dir = path.join(os.homedir(), '.agents', 'skills', name)
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\\nname: ' + name + '\\n---\\nInstalled by fake npx\\n')
`, { mode: 0o755 })
  if (logFile) await writeFile(logFile, '')
}

function snapshotEnv(keys) {
  return Object.fromEntries(keys.map(key => [key, process.env[key]]))
}

function restoreEnv(snapshot) {
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

test('Official Index, custom registry, conflict protection, and uninstall work end-to-end', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'skill-registry-test-'))
  let skillsShRequests = 0
  const registryServer = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url?.startsWith('/api/search')) {
      skillsShRequests++
      res.end(JSON.stringify({
        skills: [{
          name: 'search-fixture',
          source: 'acme/skills',
          description: 'Search fixture skill.',
        }],
      }))
      return
    }
    res.end(JSON.stringify({
      skills: [
        {
          name: 'custom-audit',
          description: 'Custom security audit skill.',
          maintainer: 'acme',
          installRef: 'acme/custom-audit@1.0.0',
          content: '---\nname: custom-audit\ndescription: Custom security audit skill.\n---\n\n# Custom Audit\n',
        },
      ],
    }))
  })
  await new Promise(resolve => registryServer.listen(0, '127.0.0.1', resolve))
  const { port } = registryServer.address()

  try {
    const policy = {
      ...DEFAULT_SKILL_DISCOVERY,
      installTarget: 'agents-workspace',
      registries: [
        { id: 'official', name: 'Official Index', kind: 'official', enabled: true },
        { id: 'skills-sh-test', name: 'skills.sh', kind: 'skills-sh', url: `http://127.0.0.1:${port}`, enabled: true },
        { id: 'custom-ok', name: 'Team Index', kind: 'custom', url: `http://127.0.0.1:${port}/index.json`, enabled: true },
        { id: 'custom-bad', name: 'Broken Index', kind: 'custom', url: 'http://127.0.0.1:1/unreachable.json', enabled: true },
      ],
    }

    const catalog = await fetchSkillRegistryCatalog(policy, new Set(), '', workspace)
    assert.equal(catalog.installTarget, 'agents-workspace')
    assert.ok(catalog.entries.some(entry => entry.name === 'research-discovery' && entry.sourceKind === 'official'))
    assert.ok(catalog.entries.some(entry => entry.name === 'custom-audit' && entry.sourceKind === 'custom'))
    assert.ok(!catalog.entries.some(entry => entry.sourceKind === 'skills-sh' || entry.name === 'search-fixture'))
    assert.equal(skillsShRequests, 0, 'empty query must not query skills.sh')
    assert.ok(catalog.warnings.some(warning => warning.startsWith('Broken Index:')))

    const searched = await fetchSkillRegistryCatalog(policy, new Set(), 'search', workspace)
    assert.equal(skillsShRequests, 1)
    assert.ok(searched.entries.some(entry => entry.name === 'search-fixture' && entry.sourceKind === 'skills-sh'))

    const customEntry = catalog.entries.find(entry => entry.name === 'custom-audit')
    assert.ok(customEntry)

    const installed = await installRegistrySkill({
      name: customEntry.name,
      sourceKind: customEntry.sourceKind,
      installRef: customEntry.installRef,
      content: customEntry.content,
    }, policy, workspace)
    const skillFile = await readFile(join(installed.installedPath, 'SKILL.md'), 'utf8')
    assert.match(skillFile, /# Custom Audit/)

    // Conflict protection: second install without overwrite must reject with 409 SkillConflictError
    await assert.rejects(
      () => installRegistrySkill({
        name: customEntry.name,
        sourceKind: customEntry.sourceKind,
        installRef: customEntry.installRef,
        content: customEntry.content,
      }, policy, workspace),
      error => error instanceof SkillConflictError && error.statusCode === 409,
    )

    // Installed flag reflects local presence
    const afterInstall = await fetchSkillRegistryCatalog(policy, new Set(['custom-audit']), '', workspace)
    assert.equal(afterInstall.entries.find(entry => entry.name === 'custom-audit')?.installed, true)

    // Uninstall removes the skill directory cleanly
    const removed = await uninstallRegistrySkill('custom-audit', policy, workspace)
    assert.equal(removed.removed, true)
    const removedAgain = await uninstallRegistrySkill('custom-audit', policy, workspace)
    assert.equal(removedAgain.removed, false)
  } finally {
    await new Promise(resolve => registryServer.close(resolve))
    await rm(workspace, { recursive: true, force: true })
  }
})

test('External executable resolution augments PATH with nvm and common Node locations, deduped and order-preserving', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'oma-executables-path-'))
  const fakeHome = join(temp, 'home')
  const nvmBin = join(fakeHome, '.nvm', 'versions', 'node', 'v22.0.0', 'bin')
  const npxPath = join(nvmBin, 'npx')
  try {
    await writeFakeNpx(npxPath)
    const { command, env } = resolveExternalExecutable('npx', {
      env: { PATH: '/usr/bin:/bin:/usr/bin', HOME: fakeHome },
      homeDir: fakeHome,
    })
    assert.equal(command, npxPath)
    const entries = env.PATH.split(delimiter)
    assert.deepEqual(entries.slice(0, 2), ['/usr/bin', '/bin'])
    assert.equal(entries.filter(entry => entry === '/usr/bin').length, 1)
    for (const expected of [
      nvmBin,
      join(fakeHome, '.local', 'share', 'pi-node', 'current', 'bin'),
      join(fakeHome, '.volta', 'bin'),
      join(fakeHome, '.nvm', 'current', 'bin'),
      join(fakeHome, '.local', 'share', 'fnm', 'aliases', 'default', 'bin'),
      join(fakeHome, '.asdf', 'shims'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
    ]) {
      assert.ok(entries.includes(expected), `expected PATH entry ${expected}`)
    }
    assert.equal(new Set(entries).size, entries.length)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('skills.sh install finds npx under nvm when Host PATH only has system directories', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'oma-skill-nvm-'))
  const fakeHome = join(temp, 'home')
  const logFile = join(temp, 'npx.log')
  const npxPath = join(fakeHome, '.nvm', 'versions', 'node', 'v22.21.1', 'bin', 'npx')
  const snapshot = snapshotEnv(['HOME', 'PATH', 'OMA_NPX_BIN', 'OMA_NPM_BIN', 'FAKE_NPX_LOG'])
  try {
    await writeFakeNpx(npxPath, logFile)
    process.env.HOME = fakeHome
    process.env.PATH = '/usr/bin:/bin'
    delete process.env.OMA_NPX_BIN
    delete process.env.OMA_NPM_BIN
    process.env.FAKE_NPX_LOG = logFile
    const policy = { ...DEFAULT_SKILL_DISCOVERY, installTarget: 'agents-user' }
    const installed = await installRegistrySkill({
      name: 'socratic-tutor',
      sourceKind: 'skills-sh',
      installRef: 'janestreet/agent_skills@socratic-tutor',
    }, policy)
    assert.equal(installed.installedPath, join(fakeHome, '.agents', 'skills', 'socratic-tutor'))
    assert.match(await readFile(join(installed.installedPath, 'SKILL.md'), 'utf8'), /Installed by fake npx/)
    const call = JSON.parse((await readFile(logFile, 'utf8')).trim())
    assert.deepEqual(call.args, ['--yes', 'skills', 'add', 'janestreet/agent_skills@socratic-tutor', '-y', '-g'])
    assert.ok(call.path.split(delimiter).includes(dirname(npxPath)), 'npx child PATH should include the nvm bin directory')
  } finally {
    restoreEnv(snapshot)
    await rm(temp, { recursive: true, force: true })
  }
})

test('OMA_NPX_BIN and OMA_NPM_BIN sibling fallback override npx resolution', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'oma-skill-override-'))
  const fakeHome = join(temp, 'home')
  const binDir = join(temp, 'custom-bin')
  const overrideNpx = join(binDir, 'npx')
  const siblingNpx = join(binDir, 'npx')
  const siblingNpm = join(binDir, 'npm')
  const logFile = join(temp, 'npx.log')
  const snapshot = snapshotEnv(['HOME', 'PATH', 'OMA_NPX_BIN', 'OMA_NPM_BIN', 'FAKE_NPX_LOG'])
  try {
    await mkdir(fakeHome, { recursive: true })
    await writeFakeNpx(overrideNpx, logFile)
    await writeFile(siblingNpm, `#!${process.execPath}\nprocess.exit(0)\n`, { mode: 0o755 })
    assert.equal(resolveExternalExecutable('npx', {
      env: { PATH: '/usr/bin:/bin', OMA_NPX_BIN: overrideNpx },
      homeDir: fakeHome,
    }).command, overrideNpx)
    assert.equal(resolveExternalExecutable('npx', {
      env: { PATH: '/usr/bin:/bin', OMA_NPM_BIN: siblingNpm },
      homeDir: fakeHome,
      extraPaths: [],
    }).command, siblingNpx)

    process.env.HOME = fakeHome
    process.env.PATH = '/usr/bin:/bin'
    process.env.OMA_NPX_BIN = overrideNpx
    delete process.env.OMA_NPM_BIN
    process.env.FAKE_NPX_LOG = logFile
    const policy = { ...DEFAULT_SKILL_DISCOVERY, installTarget: 'agents-user' }
    const installed = await installRegistrySkill({
      name: 'override-skill',
      sourceKind: 'skills-sh',
      installRef: 'acme/skills@override-skill',
    }, policy)
    assert.match(await readFile(join(installed.installedPath, 'SKILL.md'), 'utf8'), /override-skill/)
    const call = JSON.parse((await readFile(logFile, 'utf8')).trim())
    assert.equal(call.args[3], 'acme/skills@override-skill')
  } finally {
    restoreEnv(snapshot)
    await rm(temp, { recursive: true, force: true })
  }
})

test('missing npx reports an actionable Node.js / OMA_NPX_BIN error instead of raw ENOENT', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'oma-skill-missing-'))
  const fakeHome = join(temp, 'home')
  const snapshot = snapshotEnv(['HOME', 'PATH', 'OMA_NPX_BIN', 'OMA_NPM_BIN'])
  try {
    await mkdir(fakeHome, { recursive: true })
    process.env.HOME = fakeHome
    process.env.PATH = '/usr/bin:/bin'
    process.env.OMA_NPX_BIN = join(temp, 'missing-bin', 'npx')
    delete process.env.OMA_NPM_BIN
    const policy = { ...DEFAULT_SKILL_DISCOVERY, installTarget: 'agents-user' }
    await assert.rejects(
      () => installRegistrySkill({
        name: 'missing-npx-skill',
        sourceKind: 'skills-sh',
        installRef: 'acme/skills@missing-npx-skill',
      }, policy),
      error => {
        assert.ok(error instanceof Error)
        assert.match(error.message, /npx is required to install skills from skills\.sh but was not found/)
        assert.match(error.message, /Node\.js/)
        assert.match(error.message, /OMA_NPX_BIN or OMA_NPM_BIN/)
        assert.match(error.message, /restart Omatelier/)
        assert.doesNotMatch(error.message, /Executable not found in \$PATH/)
        return true
      },
    )
    assert.equal(isMissingExecutableError({ message: 'Executable not found in $PATH: "npx"' }), true)
    assert.match(missingExecutableMessage('npm', 'install Pi extension packages'), /Node\.js.*OMA_NPM_BIN.*restart Omatelier/)
  } finally {
    restoreEnv(snapshot)
    await rm(temp, { recursive: true, force: true })
  }
})
