import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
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
  readSkillSourceMetadata,
  SKILL_SOURCE_METADATA_FILE,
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
      sourceId: customEntry.sourceId,
      sourceName: customEntry.source,
      installRef: customEntry.installRef,
      maintainer: customEntry.maintainer,
      repo: customEntry.repo,
      version: '1.0.0',
      content: customEntry.content,
    }, policy, workspace)
    const skillFile = await readFile(join(installed.installedPath, 'SKILL.md'), 'utf8')
    assert.match(skillFile, /# Custom Audit/)
    const metadata = JSON.parse(await readFile(join(installed.installedPath, SKILL_SOURCE_METADATA_FILE), 'utf8'))
    assert.equal(metadata.installRef, 'acme/custom-audit@1.0.0')
    assert.equal(metadata.sourceId, 'custom-ok')
    assert.equal(metadata.scope, 'workspace')
    assert.equal(metadata.repo, 'acme/custom-audit')
    assert.equal(metadata.maintainer, 'acme')

    // Conflict protection: second install without overwrite must reject with 409 SkillConflictError
    await assert.rejects(
      () => installRegistrySkill({
        name: customEntry.name,
        sourceKind: customEntry.sourceKind,
        installRef: customEntry.installRef,
        content: customEntry.content,
      }, policy, workspace),
      error => error instanceof SkillConflictError && error.statusCode === 409 &&
        /acme\/custom-audit@1\.0\.0/.test(error.message),
    )

    // Installed flag matches by canonical installRef (not bare name)
    const afterInstall = await fetchSkillRegistryCatalog(policy, new Set([customEntry.installRef]), '', workspace)
    assert.equal(afterInstall.entries.find(entry => entry.name === 'custom-audit')?.installed, true)
    const nameOnly = await fetchSkillRegistryCatalog(policy, new Set(['custom-audit']), '', workspace)
    assert.equal(nameOnly.entries.find(entry => entry.name === 'custom-audit')?.installed, false)

    // A mismatched source may not remove this installation
    await assert.rejects(
      () => uninstallRegistrySkill('custom-audit', policy, workspace, {
        name: 'custom-audit',
        installRef: 'acme/other@custom-audit',
        sourceKind: 'custom',
        sourceId: 'other-registry',
      }),
      error => error instanceof SkillConflictError && /Refusing to remove a different source/.test(error.message),
    )
    assert.ok(await stat(installed.installedPath))

    // Uninstall removes the skill directory cleanly when the source matches
    const removed = await uninstallRegistrySkill('custom-audit', policy, workspace, {
      name: 'custom-audit',
      installRef: customEntry.installRef,
      sourceKind: 'custom',
      sourceId: 'custom-ok',
    })
    assert.equal(removed.removed, true)
    const removedAgain = await uninstallRegistrySkill('custom-audit', policy, workspace)
    assert.equal(removedAgain.removed, false)
  } finally {
    await new Promise(resolve => registryServer.close(resolve))
    await rm(workspace, { recursive: true, force: true })
  }
})

test('Same-name skills match by installRef only and unmanaged local skills stay separate', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'skill-registry-same-name-'))
  const registryServer = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      skills: [
        { name: 'socratic-tutor', source: 'janestreet/agent_skills', description: 'Jane Street socratic tutor.' },
        { name: 'socratic-tutor', source: 'shyxin/skills', description: 'Shy socratic tutor.' },
        { name: 'socratic-tutor', source: 'belsrc/skills', description: 'Bel socratic tutor.' },
        { name: 'ai-socratic-tutor', source: 'acme/skills', description: 'Different name.' },
      ],
    }))
  })
  await new Promise(resolve => registryServer.listen(0, '127.0.0.1', resolve))
  const { port } = registryServer.address()
  try {
    const policy = {
      ...DEFAULT_SKILL_DISCOVERY,
      installTarget: 'agents-workspace',
      registries: [{ id: 'skills-sh', name: 'skills.sh', kind: 'skills-sh', url: `http://127.0.0.1:${port}`, enabled: true }],
    }
    const catalog = await fetchSkillRegistryCatalog(policy, [], 'socratic', workspace)
    assert.equal(catalog.entries.length, 4)
    assert.ok(catalog.entries.every(entry => entry.installed === false))
    const jane = catalog.entries.find(entry => entry.installRef === 'janestreet/agent_skills@socratic-tutor')
    const shy = catalog.entries.find(entry => entry.installRef === 'shyxin/skills@socratic-tutor')
    const belsrc = catalog.entries.find(entry => entry.installRef === 'belsrc/skills@socratic-tutor')
    const ai = catalog.entries.find(entry => entry.installRef === 'acme/skills@ai-socratic-tutor')
    assert.ok(jane && shy && belsrc && ai)
    assert.equal(jane.repo, 'janestreet/agent_skills')
    assert.equal(jane.maintainer, 'janestreet')

    const installed = await installRegistrySkill({
      name: jane.name,
      sourceKind: 'skills-sh',
      sourceId: 'skills-sh',
      sourceName: 'skills.sh',
      installRef: jane.installRef,
      maintainer: jane.maintainer,
      repo: jane.repo,
      version: 'latest',
      content: '---\nname: socratic-tutor\ndescription: Jane Street socratic tutor.\n---\n\n# Socratic Tutor\n',
    }, policy, workspace)
    const metadata = await readSkillSourceMetadata(installed.installedPath)
    assert.equal(metadata?.installRef, 'janestreet/agent_skills@socratic-tutor')
    assert.equal(metadata?.sourceKind, 'skills-sh')
    assert.equal(metadata?.maintainer, 'janestreet')
    assert.equal(metadata?.repo, 'janestreet/agent_skills')

    const installedRefs = [{
      name: metadata.name,
      installRef: metadata.installRef,
      sourceId: metadata.sourceId,
      sourceKind: metadata.sourceKind,
      version: metadata.version,
    }]
    const after = await fetchSkillRegistryCatalog(policy, installedRefs, 'socratic', workspace)
    const byRef = Object.fromEntries(after.entries.map(entry => [entry.installRef, entry]))
    assert.equal(byRef['janestreet/agent_skills@socratic-tutor'].installed, true)
    assert.equal(byRef['shyxin/skills@socratic-tutor'].installed, false)
    assert.equal(byRef['belsrc/skills@socratic-tutor'].installed, false)
    assert.equal(byRef['acme/skills@ai-socratic-tutor'].installed, false)

    // Installing another source with the same name is an explicit conflict, not a silent overwrite
    await assert.rejects(
      () => installRegistrySkill({
        name: shy.name,
        sourceKind: 'skills-sh',
        installRef: shy.installRef,
        content: '---\nname: socratic-tutor\ndescription: Shy socratic tutor.\n---\n',
      }, policy, workspace),
      error => error instanceof SkillConflictError &&
        /janestreet\/agent_skills@socratic-tutor/.test(error.message) &&
        /shyxin\/skills@socratic-tutor/.test(error.message),
    )

    // Explicit replacement updates both metadata and source matching
    await installRegistrySkill({
      name: shy.name,
      sourceKind: 'skills-sh',
      sourceId: 'skills-sh',
      installRef: shy.installRef,
      maintainer: shy.maintainer,
      repo: shy.repo,
      version: 'latest',
      content: '---\nname: socratic-tutor\ndescription: Shy socratic tutor.\n---\n',
      overwrite: true,
    }, policy, workspace)
    const replacedMeta = await readSkillSourceMetadata(installed.installedPath)
    assert.equal(replacedMeta?.installRef, 'shyxin/skills@socratic-tutor')
    const afterReplace = await fetchSkillRegistryCatalog(policy, [{
      name: replacedMeta.name,
      installRef: replacedMeta.installRef,
      sourceId: replacedMeta.sourceId,
      sourceKind: replacedMeta.sourceKind,
    }], 'socratic', workspace)
    assert.equal(afterReplace.entries.find(entry => entry.installRef === jane.installRef)?.installed, false)
    assert.equal(afterReplace.entries.find(entry => entry.installRef === shy.installRef)?.installed, true)

    await assert.rejects(
      () => uninstallRegistrySkill('socratic-tutor', policy, workspace, {
        name: 'socratic-tutor',
        installRef: jane.installRef,
        sourceKind: 'skills-sh',
      }),
      error => error instanceof SkillConflictError && /Refusing to remove a different source/.test(error.message),
    )
    const removed = await uninstallRegistrySkill('socratic-tutor', policy, workspace, {
      name: 'socratic-tutor',
      installRef: shy.installRef,
      sourceId: 'skills-sh',
      sourceKind: 'skills-sh',
    })
    assert.equal(removed.removed, true)

    // A hand-placed directory with no metadata is never treated as any remote source and is not silently deleted
    const manualDir = join(workspace, '.agents', 'skills', 'socratic-tutor')
    await mkdir(manualDir, { recursive: true })
    await writeFile(join(manualDir, 'SKILL.md'), '---\nname: socratic-tutor\ndescription: Manual.\n---\n')
    await assert.rejects(
      () => uninstallRegistrySkill('socratic-tutor', policy, workspace, {
        name: 'socratic-tutor',
        installRef: belsrc.installRef,
        sourceKind: 'skills-sh',
      }),
      error => error instanceof SkillConflictError && /no recorded install source/.test(error.message),
    )
    await assert.rejects(
      () => uninstallRegistrySkill('socratic-tutor', policy, workspace),
      error => error instanceof SkillConflictError && /unknown source/.test(error.message),
    )
    assert.ok(await stat(join(manualDir, 'SKILL.md')))
  } finally {
    await new Promise(resolve => registryServer.close(resolve))
    await rm(workspace, { recursive: true, force: true })
  }
})

test('skills.sh installs through PATH-resolved npx and writes source metadata', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'skill-registry-npx-ws-'))
  const home = await mkdtemp(join(tmpdir(), 'skill-registry-npx-home-'))
  const previousHome = process.env.HOME
  const previousPath = process.env.PATH
  const previousNpxBin = process.env.OMA_NPX_BIN
  try {
    const binDir = join(home, '.local', 'share', 'pi-node', 'current', 'bin')
    await mkdir(binDir, { recursive: true })
    const npx = join(binDir, 'npx')
    await writeFile(npx, `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const addIndex = args.indexOf('add')
if (addIndex === -1) process.exit(2)
const ref = args[addIndex + 1]
const name = ref.slice(ref.lastIndexOf('@') + 1)
const root = path.join(process.cwd(), '.agents', 'skills', name)
fs.mkdirSync(root, { recursive: true })
fs.writeFileSync(path.join(root, 'SKILL.md'), '---\\nname: ' + name + '\\ndescription: Installed via fake npx.\\n---\\n\\n# Installed\\n')
`, { mode: 0o755 })
    await chmod(npx, 0o755)
    process.env.HOME = home
    process.env.PATH = '/usr/bin:/bin'
    delete process.env.OMA_NPX_BIN

    const policy = {
      ...DEFAULT_SKILL_DISCOVERY,
      installTarget: 'agents-workspace',
      registries: [{ id: 'skills-sh', name: 'skills.sh', kind: 'skills-sh', url: 'http://127.0.0.1:1', enabled: true }],
    }
    const result = await installRegistrySkill({
      name: 'socratic-tutor',
      sourceKind: 'skills-sh',
      sourceId: 'skills-sh',
      sourceName: 'skills.sh',
      installRef: 'shyxin/skills@socratic-tutor',
      maintainer: 'shyxin',
      repo: 'shyxin/skills',
      version: 'latest',
    }, policy, workspace)
    assert.equal(result.installedPath, join(workspace, '.agents', 'skills', 'socratic-tutor'))
    assert.match(await readFile(join(result.installedPath, 'SKILL.md'), 'utf8'), /Installed via fake npx/)
    const metadata = JSON.parse(await readFile(join(result.installedPath, SKILL_SOURCE_METADATA_FILE), 'utf8'))
    assert.equal(metadata.installRef, 'shyxin/skills@socratic-tutor')
    assert.equal(metadata.repo, 'shyxin/skills')
    assert.equal(metadata.maintainer, 'shyxin')
    assert.equal(metadata.scope, 'workspace')
    assert.equal(metadata.version, 'latest')
  } finally {
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    if (previousNpxBin === undefined) delete process.env.OMA_NPX_BIN
    else process.env.OMA_NPX_BIN = previousNpxBin
    await rm(workspace, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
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
