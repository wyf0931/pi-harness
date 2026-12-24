import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import {
  CASK_PATH,
  DMG_PLATFORM,
  dmgAssetName,
  dmgDownloadUrl,
  parseSha256File,
  renderCask,
} from '../scripts/update-homebrew-cask.mjs'

const execFileAsync = promisify(execFile)
const script = resolve('scripts/update-homebrew-cask.mjs')
const digest = createHash('sha256').update('omatelier-dmg-fixture').digest('hex')

async function runCaskScript(args) {
  return await execFileAsync('node', [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GH_TOKEN: '', GITHUB_TOKEN: '' },
  })
}

test('Homebrew cask renders an app-only unsigned cask with pinned dmg checksum and data-preserving uninstall', () => {
  const cask = renderCask({ version: '0.6.0', sha256: digest.toUpperCase() })

  assert.match(cask, /^cask "omatelier" do$/m)
  assert.match(cask, /^  version "0\.6\.0"$/m)
  assert.match(cask, new RegExp(`^  sha256 "${digest}"$`, 'm'))
  assert.ok(cask.includes(`url "https://github.com/wyf0931/pi-harness/releases/download/v#{version}/ohmyagent-#{version}-${DMG_PLATFORM}.dmg"`))
  assert.equal(
    dmgDownloadUrl('0.6.0'),
    `https://github.com/wyf0931/pi-harness/releases/download/v0.6.0/${dmgAssetName('0.6.0')}`,
  )
  assert.match(cask, /^  depends_on arch: :arm64$/m)
  assert.match(cask, /^  depends_on :macos$/m)
  assert.match(cask, /^  app "Omatelier\.app"$/m)
  assert.match(cask, /^  uninstall quit: "ai\.ohmyagent\.omatelier"$/m)
  assert.match(cask, /"~\/Library\/Application Support\/ohmyagent"/)
  assert.match(cask, /"~\/Library\/Logs\/Omatelier"/)
  assert.doesNotMatch(cask, /^\s*binary\s/m)
  assert.doesNotMatch(cask, /Formula\//)
  assert.match(cask, /not notarized by Apple/)
  assert.match(cask, /xattr -dr com\.apple\.quarantine \/Applications\/Omatelier\.app/)
  assert.match(cask, /--no-quarantine/)
  assert.doesNotMatch(cask, /oma CLI/)
  assert.match(cask, /stores user data in ~\/Library\/Application Support\/ohmyagent/)
  assert.match(cask, /--zap removes it/)
  assert.match(cask, /livecheck do/)

  assert.throws(() => renderCask({ version: '0.6.0-rc.1', sha256: digest }), /stable SemVer/)
  assert.throws(() => renderCask({ version: 'v0.6.0', sha256: digest }), /stable SemVer/)
  assert.throws(() => renderCask({ version: '0.6.0', sha256: 'not-a-sha' }), /Invalid SHA-256/)

  assert.equal(parseSha256File(`${digest}  ohmyagent-0.6.0-darwin-arm64.dmg\n`, 'ohmyagent-0.6.0-darwin-arm64.dmg'), digest)
  assert.throws(() => parseSha256File(`${digest}  other.dmg\n`, 'ohmyagent-0.6.0-darwin-arm64.dmg'), /expected/)
  assert.throws(() => parseSha256File(`bad  ohmyagent-0.6.0-darwin-arm64.dmg\n`, 'ohmyagent-0.6.0-darwin-arm64.dmg'), /Invalid/)
})

test('update-homebrew-cask.mjs syncs latest release dmg checksum into a tap checkout and rejects tampering', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'omatelier-homebrew-test-'))
  const tapDir = join(temp, 'tap')
  const dmgName = dmgAssetName('0.6.0')
  const shaName = `${dmgName}.sha256`

  let latestMode = 'with-dmg'
  let tamperDigest = false
  const requests = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    const base = `http://127.0.0.1:${server.address().port}`
    const release = (version, withDmg) => ({
      tag_name: `v${version}`,
      draft: false,
      prerelease: false,
      assets: withDmg
        ? [
            {
              name: dmgAssetName(version),
              digest: `sha256:${tamperDigest ? '0'.repeat(64) : digest}`,
              browser_download_url: `${base}/downloads/${dmgAssetName(version)}`,
            },
            {
              name: `${dmgAssetName(version)}.sha256`,
              browser_download_url: `${base}/downloads/${dmgAssetName(version)}.sha256`,
            },
          ]
        : [{
            name: `ohmyagent-${version}-${DMG_PLATFORM}.tar.gz`,
            digest: `sha256:${digest}`,
            browser_download_url: `${base}/downloads/archive.tar.gz`,
          }],
    })
    if (request.url === '/repos/wyf0931/pi-harness/releases/latest') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(latestMode === 'with-dmg' ? release('0.6.0', true) : release('0.5.0', false)))
      return
    }
    if (request.url === '/repos/wyf0931/pi-harness/releases/tags/v0.6.0') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(release('0.6.0', true)))
      return
    }
    if (request.url === '/repos/wyf0931/pi-harness/releases/tags/v0.5.0') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(release('0.5.0', false)))
      return
    }
    if (request.url === `/downloads/${shaName}`) {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end(`${digest}  ${dmgName}\n`)
      return
    }
    response.writeHead(404).end('not found')
  })

  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const apiBase = `http://127.0.0.1:${server.address().port}`
    const caskPath = join(tapDir, CASK_PATH)

    const first = await runCaskScript(['--tap-dir', tapDir, '--api-base', apiBase])
    assert.match(first.stdout, /Updated Casks\/omatelier\.rb to Omatelier 0\.6\.0/)
    assert.equal(await readFile(caskPath, 'utf8'), renderCask({ version: '0.6.0', sha256: digest }))

    const second = await runCaskScript(['--tap-dir', tapDir, '--api-base', apiBase])
    assert.match(second.stdout, /already up to date for 0\.6\.0/)

    tamperDigest = true
    await assert.rejects(
      () => runCaskScript(['--tap-dir', tapDir, '--api-base', apiBase, '--tag', 'v0.6.0']),
      error => /Checksum mismatch/.test(String(error.stderr ?? error.message)),
    )
    assert.equal(await readFile(caskPath, 'utf8'), renderCask({ version: '0.6.0', sha256: digest }))
    tamperDigest = false

    const tagged = await runCaskScript(['--tap-dir', tapDir, '--api-base', apiBase, '--tag', 'v0.6.0'])
    assert.match(tagged.stdout, /already up to date for 0\.6\.0/)

    latestMode = 'missing-dmg'
    const skipped = await runCaskScript(['--tap-dir', tapDir, '--api-base', apiBase])
    assert.match(skipped.stdout, /Homebrew cask skipped: Release v0\.5\.0 does not include required Homebrew cask assets/)
    assert.equal(await readFile(caskPath, 'utf8'), renderCask({ version: '0.6.0', sha256: digest }))

    await assert.rejects(
      () => runCaskScript(['--tap-dir', tapDir, '--api-base', apiBase, '--tag', 'v0.5.0']),
      error => /does not include required Homebrew cask assets/.test(String(error.stderr ?? error.message)),
    )

    const offlineDigest = createHash('sha256').update('offline-fixture').digest('hex')
    const offline = await runCaskScript(['--tap-dir', tapDir, '--version', '0.7.0', '--sha256', offlineDigest])
    assert.match(offline.stdout, /Updated Casks\/omatelier\.rb to Omatelier 0\.7\.0/)
    assert.equal(await readFile(caskPath, 'utf8'), renderCask({ version: '0.7.0', sha256: offlineDigest }))
    assert.ok(requests.some(url => url.endsWith('/releases/tags/v0.6.0')))
  } finally {
    server.close()
    await rm(temp, { recursive: true, force: true })
  }
})

test('release workflow publishes the Apple Silicon dmg and dispatches only stable releases to the Homebrew tap', async () => {
  const workflow = await readFile(resolve('.github/workflows/release.yml'), 'utf8')
  assert.match(workflow, /OHMYAGENT_SKIP_SIDECAR_BUILD=1 npm run build:desktop/)
  assert.match(workflow, /OHMYAGENT_TEST_PREBUILT=1 node --test --test-name-pattern="desktop bundle layout" tests\/desktop\.test\.mjs/)
  assert.match(workflow, /ohmyagent-\*-darwin-arm64\.dmg/)
  assert.match(workflow, /ohmyagent-\*-darwin-arm64\.dmg\.sha256/)
  assert.doesNotMatch(workflow, /\.tar\.gz/)
  assert.match(workflow, /Resolve source commit/)
  assert.match(workflow, /run: echo "commit=\$\(git rev-parse HEAD\)" >> "\$GITHUB_OUTPUT"/)
  assert.ok(workflow.includes('--target "${{ needs.build.outputs.commit }}"'))
  const publishJob = workflow.slice(workflow.indexOf('  publish:'))
  assert.doesNotMatch(publishJob, /git rev-parse/)
  assert.match(workflow, /uname -m/)
  assert.match(workflow, /"arm64"/)
  assert.match(workflow, /hdiutil verify/)
  assert.match(workflow, /repos\/wyf0931\/homebrew-omatelier\/dispatches/)
  assert.match(workflow, /event_type=release-published/)
  assert.match(workflow, /HOMEBREW_TAP_TOKEN/)
  assert.match(workflow, /needs\.build\.outputs\.prerelease != 'true'/)
  assert.doesNotMatch(workflow, /homebrew-omatelier.*formula/i)

  const ci = await readFile(resolve('.github/workflows/ci.yml'), 'utf8')
  assert.match(ci, /desktop-dmg:/)
  assert.match(ci, /runs-on: macos-15/)
  assert.match(ci, /npm run build:desktop/)
  assert.match(ci, /hdiutil verify/)
  assert.match(ci, /OHMYAGENT_TEST_PREBUILT=1 node --test --test-name-pattern="desktop bundle layout" tests\/desktop\.test\.mjs/)

  const readme = await readFile(resolve('README.md'), 'utf8')
  assert.match(readme, /brew tap wyf0931\/omatelier/)
  assert.match(readme, /brew install --cask omatelier/)
  assert.match(readme, /--no-quarantine/)
  assert.match(readme, /brew uninstall --cask --zap omatelier/)
})
