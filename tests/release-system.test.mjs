import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { bumpSemver, compareSemver, isNewerVersion, isPrerelease, isValidSemver } from '../release/semver.ts'
import { extractChangelogSection, formatConventionalCommits, promoteChangelog } from '../scripts/release.mjs'

test('SemVer 2.0.0 parsing, precedence, and pre-release bump lifecycle', () => {
  assert.equal(isValidSemver('0.2.0'), true)
  assert.equal(isValidSemver('0.3.0-rc.1'), true)
  assert.equal(isValidSemver('1.0.0-alpha.beta.1'), true)
  assert.equal(isValidSemver('v0.2.0'), false)
  assert.equal(isValidSemver('0.8'), false)
  assert.equal(isValidSemver('01.2.3'), false)

  assert.equal(isPrerelease('0.2.0'), false)
  assert.equal(isPrerelease('0.3.0-rc.1'), true)

  const ordered = [
    '0.1.6',
    '0.1.12',
    '0.2.0-alpha.1',
    '0.2.0-beta.1',
    '0.2.0-rc.1',
    '0.2.0-rc.2',
    '0.2.0-rc.10',
    '0.2.0',
    '0.2.1',
    '0.3.0-rc.1',
    '0.3.0',
    '1.0.0',
  ]
  for (let i = 0; i < ordered.length - 1; i++) {
    assert.equal(compareSemver(ordered[i], ordered[i + 1]), -1, `${ordered[i]} < ${ordered[i + 1]}`)
    assert.equal(isNewerVersion(ordered[i + 1], ordered[i]), true)
    assert.equal(isNewerVersion(ordered[i], ordered[i + 1]), false)
  }
  assert.equal(compareSemver('0.2.0', '0.2.0'), 0)

  assert.equal(bumpSemver('0.2.0', 'patch'), '0.2.1')
  assert.equal(bumpSemver('0.2.0', 'minor'), '0.3.0')
  assert.equal(bumpSemver('0.2.0', 'major'), '1.0.0')
  assert.equal(bumpSemver('0.2.0', 'preminor'), '0.3.0-rc.1')
  assert.equal(bumpSemver('0.2.0', 'preminor', 'beta'), '0.3.0-beta.1')
  assert.equal(bumpSemver('0.3.0-rc.1', 'prerelease'), '0.3.0-rc.2')
  assert.equal(bumpSemver('0.3.0-rc.2', 'graduate'), '0.3.0')
  assert.equal(bumpSemver('0.3.0-rc.2', 'patch'), '0.3.0')
  assert.equal(bumpSemver('0.2.0', '0.2.5'), '0.2.5')
  assert.throws(() => bumpSemver('0.2.0', '0.2.0'), /strictly newer/)
  assert.throws(() => bumpSemver('0.2.0', '0.1.9'), /strictly newer/)
  assert.throws(() => bumpSemver('0.2.0', 'graduate'), /already a stable/)
})

test('repository version SSOT and CHANGELOG.md stay synchronized', async () => {
  const pkg = JSON.parse(await readFile(resolve('package.json'), 'utf8'))
  const lock = JSON.parse(await readFile(resolve('package-lock.json'), 'utf8'))
  const changelog = await readFile(resolve('CHANGELOG.md'), 'utf8')

  assert.equal(isValidSemver(pkg.version), true)
  assert.equal(lock.version, pkg.version)
  assert.equal(lock.packages[''].version, pkg.version)
  assert.match(changelog, /^## \[Unreleased\]/m)
  const currentNotes = extractChangelogSection(changelog, pkg.version)
  assert.ok(currentNotes.length > 0, `CHANGELOG.md must document current version ${pkg.version}`)
})

test('scripts/release.mjs executes dry-run, preminor -> prerelease -> graduate, changelog promotion, and tag guards in isolated git repo', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'ohmyagent-release-script-'))
  const remote = await mkdtemp(join(tmpdir(), 'ohmyagent-release-remote-'))
  const releaseScript = resolve('scripts/release.mjs')
  const git = (args) => execFileSync('git', args, { cwd: temp, encoding: 'utf8' }).trim()
  const runRelease = (args) => execFileSync('node', [releaseScript, ...args], {
    cwd: temp,
    encoding: 'utf8',
    env: { ...process.env, OHMYAGENT_RELEASE_CWD: temp },
  })

  try {
    git(['init', '-b', 'main'])
    git(['config', 'user.email', 'release-test@example.com'])
    git(['config', 'user.name', 'Release Test'])

    await writeFile(join(temp, 'package.json'), JSON.stringify({ name: 'pi-harness', version: '0.2.0' }, null, 2) + '\n')
    await writeFile(join(temp, 'package-lock.json'), JSON.stringify({
      name: 'pi-harness',
      version: '0.2.0',
      packages: { '': { name: 'pi-harness', version: '0.2.0' } },
    }, null, 2) + '\n')
    await writeFile(join(temp, 'CHANGELOG.md'), `# Changelog

## [Unreleased]

### Added

- Pre-release channel support.

## [0.2.0] - 2026-12-15

### Added

- Initial Bun CLI.

[Unreleased]: https://github.com/wyf0931/pi-harness/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/wyf0931/pi-harness/releases/tag/v0.2.0
`)
    git(['add', '.'])
    git(['commit', '-m', 'chore: initial baseline'])
    git(['tag', '-a', 'v0.2.0', '-m', 'Release v0.2.0'])

    // Branch guard rejects non-main unless --allow-branch
    git(['checkout', '-b', 'develop'])
    assert.throws(() => runRelease(['patch', '--dry-run']), /must be cut from "main"/)
    git(['checkout', 'main'])

    // Dry-run does not mutate files or create tags
    const dryOut = runRelease(['preminor', '--dry-run', '--date', '2026-12-16'])
    assert.match(dryOut, /Next version\s+: 0\.3\.0-rc\.1 \(pre-release\)/)
    assert.equal(JSON.parse(await readFile(join(temp, 'package.json'), 'utf8')).version, '0.2.0')
    assert.equal(git(['tag', '--list', 'v0.3.0-rc.1']), '')

    // Dirty tree guard
    await writeFile(join(temp, 'dirty.txt'), 'uncommitted')
    assert.throws(() => runRelease(['preminor', '--no-verify']), /not clean/)
    await rm(join(temp, 'dirty.txt'))

    // 1) preminor: 0.2.0 -> 0.3.0-rc.1 (uses Unreleased section)
    runRelease(['preminor', '--no-verify', '--date', '2026-12-16'])
    assert.equal(JSON.parse(await readFile(join(temp, 'package.json'), 'utf8')).version, '0.3.0-rc.1')
    assert.equal(JSON.parse(await readFile(join(temp, 'package-lock.json'), 'utf8')).version, '0.3.0-rc.1')
    assert.equal(git(['tag', '--list', 'v0.3.0-rc.1']), 'v0.3.0-rc.1')
    assert.match(runRelease(['--extract-notes', '0.3.0-rc.1']), /Pre-release channel support/)

    // 2) Add a Conventional Commit while Unreleased is empty -> prerelease: 0.3.0-rc.1 -> 0.3.0-rc.2
    await writeFile(join(temp, 'fix.txt'), 'fixed')
    git(['add', 'fix.txt'])
    git(['commit', '-m', 'fix(cli): handle pre-release flag cleanly'])
    runRelease(['prerelease', '--no-verify', '--date', '2026-12-17'])
    assert.equal(JSON.parse(await readFile(join(temp, 'package.json'), 'utf8')).version, '0.3.0-rc.2')
    assert.equal(git(['tag', '--list', 'v0.3.0-rc.2']), 'v0.3.0-rc.2')
    assert.match(runRelease(['--extract-notes', '0.3.0-rc.2']), /handle pre-release flag cleanly/)

    // 3) graduate: 0.3.0-rc.2 -> 0.3.0
    runRelease(['graduate', '--no-verify', '--date', '2026-12-18'])
    assert.equal(JSON.parse(await readFile(join(temp, 'package.json'), 'utf8')).version, '0.3.0')
    assert.equal(git(['tag', '--list', 'v0.3.0']), 'v0.3.0')
    const finalChangelog = await readFile(join(temp, 'CHANGELOG.md'), 'utf8')
    assert.match(finalChangelog, /\[Unreleased\]: https:\/\/github\.com\/wyf0931\/pi-harness\/compare\/v0\.3\.0\.\.\.HEAD/)
    assert.match(finalChangelog, /\[0\.3\.0\]: https:\/\/github\.com\/wyf0931\/pi-harness\/compare\/v0\.3\.0-rc\.2\.\.\.v0\.3\.0/)

    // 4) --push pushes both main and the release tag without crashing on inherited stdio
    execFileSync('git', ['init', '--bare', remote], { encoding: 'utf8' })
    git(['remote', 'add', 'origin', remote])
    await writeFile(join(temp, 'push.txt'), 'push')
    git(['add', 'push.txt'])
    git(['commit', '-m', 'fix(cli): push release refs cleanly'])
    runRelease(['patch', '--push', '--no-verify', '--date', '2026-12-19'])
    assert.equal(JSON.parse(await readFile(join(temp, 'package.json'), 'utf8')).version, '0.3.1')
    assert.equal(execFileSync('git', ['--git-dir', remote, 'rev-parse', 'refs/heads/main'], { encoding: 'utf8' }).trim(), git(['rev-parse', 'HEAD']))
    assert.equal(execFileSync('git', ['--git-dir', remote, 'tag', '--list', 'v0.3.1'], { encoding: 'utf8' }).trim(), 'v0.3.1')
  } finally {
    await rm(temp, { recursive: true, force: true })
    await rm(remote, { recursive: true, force: true })
  }
})

test('conventional commit formatter and changelog promoter handle breaking changes', () => {
  const formatted = formatConventionalCommits([
    'feat(cli)!: switch distribution to Bun single-file binary',
    'fix(server): close SQLite on EADDRINUSE',
    'perf(web): memoize sidebar rows',
    'Merge branch develop into main',
  ])
  assert.match(formatted, /### Breaking Changes/)
  assert.match(formatted, /### Added/)
  assert.match(formatted, /### Changed/)
  assert.match(formatted, /### Fixed/)

  const promoted = promoteChangelog('# Changelog\n\n## [Unreleased]\n\n## [0.1.0] - 2026-12-01\n', {
    version: '0.2.0',
    previousTag: 'v0.1.0',
    date: '2026-12-15',
    fallbackCommits: ['feat: add release manager'],
  })
  assert.match(promoted.updated, /## \[0\.2\.0\] - 2026-12-15/)
  assert.match(promoted.notes, /add release manager/)
})
