import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bumpSemver, isPrerelease, isValidSemver } from '../release/semver.ts'

const REPO_URL = 'https://github.com/wyf0931/pi-harness'
const REPO_SLUG = 'wyf0931/pi-harness'

export function extractChangelogSection(changelog, version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const heading = new RegExp(`^## \\[${escaped}\\][^\\n]*\\n([\\s\\S]*?)(?=^## \\[|^\\[[^\\]]+\\]: |$(?!\\n))`, 'm')
  const match = heading.exec(changelog)
  return match ? match[1].trim() : ''
}

export function formatConventionalCommits(commits) {
  const buckets = {
    breaking: [],
    added: [],
    fixed: [],
    changed: [],
  }
  for (const raw of commits) {
    const line = raw.trim()
    if (!line || line.startsWith('Merge ') || /^chore\(release\):/i.test(line)) continue
    const match = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s+(.+)$/.exec(line)
    if (!match) continue
    const [, type, scope, bang, summary] = match
    const formatted = scope ? `- **${scope}**: ${summary}` : `- ${summary}`
    if (bang) buckets.breaking.push(formatted)
    if (type === 'feat') buckets.added.push(formatted)
    else if (type === 'fix') buckets.fixed.push(formatted)
    else if (type === 'perf' || type === 'refactor') buckets.changed.push(formatted)
  }

  const sections = []
  if (buckets.breaking.length) sections.push(`### Breaking Changes\n\n${buckets.breaking.join('\n')}`)
  if (buckets.added.length) sections.push(`### Added\n\n${buckets.added.join('\n')}`)
  if (buckets.changed.length) sections.push(`### Changed\n\n${buckets.changed.join('\n')}`)
  if (buckets.fixed.length) sections.push(`### Fixed\n\n${buckets.fixed.join('\n')}`)
  return sections.join('\n\n')
}

export function promoteChangelog(changelog, options) {
  const { version, previousTag, date, fallbackCommits = [] } = options
  const unreleasedMatch = /^## \[Unreleased\]\n([\s\S]*?)(?=^## \[|^\[[^\]]+\]: |$(?!\n))/m.exec(changelog)
  if (!unreleasedMatch) {
    throw new Error('CHANGELOG.md is missing an "## [Unreleased]" section.')
  }

  const unreleasedBody = unreleasedMatch[1].trim()
  const generated = unreleasedBody || formatConventionalCommits(fallbackCommits) || '### Changed\n\n- Maintenance release.'
  const releaseSection = `## [${version}] - ${date}\n\n${generated}\n\n`
  const replacement = `## [Unreleased]\n\n${releaseSection}`

  let updated = changelog.slice(0, unreleasedMatch.index)
    + replacement
    + changelog.slice(unreleasedMatch.index + unreleasedMatch[0].length)

  const unreleasedLinkRe = /^\[Unreleased\]: .+$/m
  const nextUnreleasedLink = `[Unreleased]: ${REPO_URL}/compare/v${version}...HEAD`
  const versionLink = previousTag
    ? `[${version}]: ${REPO_URL}/compare/${previousTag}...v${version}`
    : `[${version}]: ${REPO_URL}/releases/tag/v${version}`

  if (unreleasedLinkRe.test(updated)) {
    updated = updated.replace(unreleasedLinkRe, `${nextUnreleasedLink}\n${versionLink}`)
  } else {
    updated = `${updated.trimEnd()}\n\n${nextUnreleasedLink}\n${versionLink}\n`
  }

  return { updated, notes: generated }
}

function usage() {
  return `ohmyagent release tool (SemVer 2.0.0)

Usage:
  npm run release -- <target> [options]
  node scripts/release.mjs --extract-notes <version>

Target:
  patch | minor | major             Bump stable release version
  prepatch | preminor | premajor    Start a new pre-release line (e.g. 0.3.0-rc.1)
  prerelease                        Increment current pre-release (0.3.0-rc.1 -> 0.3.0-rc.2)
  graduate                          Promote current pre-release to stable (0.3.0-rc.2 -> 0.3.0)
  <X.Y.Z | X.Y.Z-rc.N>              Explicit SemVer 2.0.0 version

Options:
  --preid <id>                      Pre-release identifier (default: rc; e.g. alpha, beta, rc)
  --dry-run                         Preview version, changelog, and commands without modifying git/files
  --push                            Push branch and tag vX.Y.Z to origin (triggers CI release workflow)
  --local-publish                   Build locally, push branch/tag, and publish GitHub Release directly
  --allow-branch                    Allow running outside main (for staging/tests)
  --no-verify                       Skip verification tests (not recommended for real releases)
  --date <YYYY-MM-DD>               Override release date in CHANGELOG.md
  --help, -h                        Show this help
`
}

function parseCliArgs(argv) {
  let target
  let preid = 'rc'
  let dryRun = false
  let push = false
  let localPublish = false
  let allowBranch = false
  let verify = true
  let date = new Date().toISOString().slice(0, 10)
  let extractNotes
  let help = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') help = true
    else if (arg === '--dry-run') dryRun = true
    else if (arg === '--push') push = true
    else if (arg === '--local-publish') localPublish = true
    else if (arg === '--allow-branch') allowBranch = true
    else if (arg === '--no-verify') verify = false
    else if (arg === '--preid') {
      preid = argv[++i] ?? ''
    } else if (arg.startsWith('--preid=')) {
      preid = arg.slice('--preid='.length)
    } else if (arg === '--date') {
      date = argv[++i] ?? ''
    } else if (arg.startsWith('--date=')) {
      date = arg.slice('--date='.length)
    } else if (arg === '--extract-notes') {
      extractNotes = argv[++i] ?? ''
    } else if (arg.startsWith('--extract-notes=')) {
      extractNotes = arg.slice('--extract-notes='.length)
    } else if (!arg.startsWith('-') && !target) {
      target = arg
    } else {
      throw new Error(`Unknown argument "${arg}". Run with --help for usage.`)
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`Invalid --date "${date}". Expected YYYY-MM-DD.`)
  }
  return { target, preid, dryRun, push, localPublish, allowBranch, verify, date, extractNotes, help }
}

function git(cwd, args, options = {}) {
  const output = execFileSync('git', args, { cwd, encoding: 'utf8', ...options })
  return typeof output === 'string' ? output.trim() : ''
}

function runInherited(cwd, command, args, env = process.env) {
  execFileSync(command, args, { cwd, stdio: 'inherit', env })
}

async function runMain() {
  const cwd = resolve(process.env.OHMYAGENT_RELEASE_CWD || process.cwd())
  const parsed = parseCliArgs(process.argv.slice(2))

  if (parsed.help) {
    console.log(usage())
    return
  }

  const changelogPath = join(cwd, 'CHANGELOG.md')
  if (parsed.extractNotes !== undefined) {
    const version = parsed.extractNotes.startsWith('v') ? parsed.extractNotes.slice(1) : parsed.extractNotes
    if (!isValidSemver(version)) throw new Error(`Invalid SemVer version "${parsed.extractNotes}".`)
    const changelog = await readFile(changelogPath, 'utf8')
    const notes = extractChangelogSection(changelog, version)
    if (!notes) throw new Error(`No CHANGELOG.md section found for version ${version}.`)
    console.log(notes)
    return
  }

  if (!parsed.target) {
    throw new Error('Missing release target (e.g. patch, minor, preminor, prerelease, graduate, or X.Y.Z). Run with --help.')
  }

  const packagePath = join(cwd, 'package.json')
  const lockPath = join(cwd, 'package-lock.json')
  const packageJson = JSON.parse(await readFile(packagePath, 'utf8'))
  const currentVersion = packageJson.version
  const nextVersion = bumpSemver(currentVersion, parsed.target, parsed.preid)
  const tag = `v${nextVersion}`
  const prerelease = isPrerelease(nextVersion)

  const branch = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])
  if (!parsed.allowBranch && branch !== 'main') {
    throw new Error(`Releases must be cut from "main" (currently on "${branch}"). Pass --allow-branch to override.`)
  }
  const status = git(cwd, ['status', '--porcelain'])
  if (status) {
    throw new Error('Working tree is not clean. Commit or stash changes before releasing.')
  }
  const existingTag = git(cwd, ['tag', '--list', tag])
  if (existingTag === tag) {
    throw new Error(`Git tag "${tag}" already exists.`)
  }

  let previousTag = ''
  try {
    previousTag = git(cwd, ['describe', '--tags', '--abbrev=0', '--match', 'v*.*.*'])
  } catch {
    previousTag = ''
  }
  const commitRange = previousTag ? `${previousTag}..HEAD` : 'HEAD'
  const rawCommits = git(cwd, ['log', '--format=%s', commitRange])
  const fallbackCommits = rawCommits ? rawCommits.split('\n') : []

  const changelog = await readFile(changelogPath, 'utf8')
  const { updated: updatedChangelog, notes } = promoteChangelog(changelog, {
    version: nextVersion,
    previousTag,
    date: parsed.date,
    fallbackCommits,
  })

  console.log(`Release plan:`)
  console.log(`  Current version : ${currentVersion}`)
  console.log(`  Next version    : ${nextVersion} (${prerelease ? 'pre-release' : 'stable'})`)
  console.log(`  Git tag         : ${tag}`)
  console.log(`  Branch          : ${branch}`)
  console.log(`  Previous tag    : ${previousTag || '(none)'}`)
  console.log('')
  console.log('Release notes preview:')
  console.log(notes)
  console.log('')

  if (parsed.dryRun) {
    console.log('[dry-run] No files modified, no commit/tag created.')
    return
  }

  if (parsed.verify) {
    runInherited(cwd, 'npm', ['run', 'check'])
    runInherited(cwd, 'npm', ['run', 'lint'])
    runInherited(cwd, 'npm', ['run', 'build'])
    runInherited(cwd, 'npm', ['run', 'test:release-system'])
  }

  packageJson.version = nextVersion
  await writeFile(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`)
  if (existsSync(lockPath)) {
    const lock = JSON.parse(await readFile(lockPath, 'utf8'))
    lock.version = nextVersion
    if (lock.packages?.['']) lock.packages[''].version = nextVersion
    await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`)
  }
  await writeFile(changelogPath, updatedChangelog)

  const filesToStage = ['package.json', 'CHANGELOG.md']
  if (existsSync(lockPath)) filesToStage.push('package-lock.json')
  git(cwd, ['add', ...filesToStage])
  git(cwd, ['commit', '-m', `chore(release): ${tag}`])
  const releaseSha = git(cwd, ['rev-parse', 'HEAD'])
  git(cwd, ['tag', '-a', tag, releaseSha, '-m', `Release ${tag}`])

  console.log(`Created release commit ${releaseSha.slice(0, 7)} and annotated tag ${tag}.`)

  if (parsed.localPublish) {
    const platformKey = `${process.platform}-${process.arch}`
    const releaseEnv = { ...process.env, OHMYAGENT_BUILD_VERSION: nextVersion }
    runInherited(cwd, 'npm', ['run', 'build:distribution'], releaseEnv)
    runInherited(cwd, 'npm', ['run', 'build:desktop'], { ...releaseEnv, OHMYAGENT_SKIP_CLI_BUILD: '1' })
    if (parsed.verify) {
      const verifyEnv = { ...releaseEnv, OHMYAGENT_TEST_PREBUILT: '1' }
      runInherited(cwd, 'npm', ['run', 'test:cli'], verifyEnv)
      runInherited(cwd, 'npm', ['run', 'test:distribution'], verifyEnv)
      runInherited(cwd, 'npm', ['run', 'test:desktop'], verifyEnv)
    }
    git(cwd, ['push', 'origin', branch], { stdio: 'inherit' })
    git(cwd, ['push', 'origin', tag], { stdio: 'inherit' })

    const archive = join(cwd, 'dist', 'release', `ohmyagent-${nextVersion}-${platformKey}.tar.gz`)
    const shaFile = `${archive}.sha256`
    const dmg = join(cwd, 'dist', 'release', `ohmyagent-${nextVersion}-${platformKey}.dmg`)
    const dmgShaFile = `${dmg}.sha256`
    const sumsFile = join(cwd, 'dist', 'release', 'SHA256SUMS.txt')
    const ghArgs = [
      'release', 'create', tag,
      archive, shaFile, dmg, dmgShaFile, sumsFile,
      '--repo', REPO_SLUG,
      '--target', releaseSha,
      '--title', tag,
      '--notes', notes,
      ...(prerelease ? ['--prerelease'] : ['--latest']),
    ]
    runInherited(cwd, 'gh', ghArgs)
    console.log(`Published GitHub Release ${tag} (${prerelease ? 'pre-release' : 'latest'}).`)
    if (!prerelease) {
      try {
        runInherited(cwd, 'gh', [
          'api', 'repos/wyf0931/homebrew-omatelier/dispatches',
          '--method', 'POST',
          '-f', 'event_type=release-published',
          '-f', `client_payload[tag]=${tag}`,
          '-f', `client_payload[version]=${nextVersion}`,
        ])
        console.log('Dispatched Homebrew cask update workflow.')
      } catch {
        console.warn('Homebrew tap not dispatched; run update-cask.yml manually or wait for its scheduled sync.')
      }
    }
  } else if (parsed.push) {
    git(cwd, ['push', 'origin', branch], { stdio: 'inherit' })
    git(cwd, ['push', 'origin', tag], { stdio: 'inherit' })
    console.log(`Pushed ${branch} and ${tag}. GitHub Actions release workflow will build and publish ${tag}.`)
  } else {
    console.log(`Next steps:`)
    console.log(`  1. Inspect: git show ${tag}`)
    console.log(`  2. Push to trigger CI release: git push origin ${branch} && git push origin ${tag}`)
    console.log(`  3. Back-merge ${branch} into develop so package.json and CHANGELOG.md stay synced.`)
  }
}

const isMain = typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  runMain().catch(error => {
    console.error(`release: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
