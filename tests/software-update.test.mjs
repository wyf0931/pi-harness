import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('Chrome Software Update UI responds to menu event, update states, and Homebrew mode', { timeout: 60_000 }, async () => {
  const host = await fixture()
  const { url } = await host.start()
  const browser = await chromium.launch({ headless: true, executablePath })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 } })
    const page = await context.newPage()

    // Mock Tauri desktop IPC bridge before app scripts execute.
    await page.addInitScript(() => {
      const state = {
        phase: 'idle',
        currentVersion: '0.7.0',
        channel: 'stable',
        homebrewManaged: false,
        checkedAt: null,
        release: null,
        downloadedBytes: 0,
        totalBytes: 0,
        downloadPath: null,
        verifiedSha256: null,
        error: null,
        canAutoInstall: true,
        releasesUrl: 'https://github.com/wyf0931/pi-harness/releases',
      }
      const calls = []
      window.__UPDATE_TEST__ = { state, calls }
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' } },
        async invoke(command, args) {
          calls.push({ command, args })
          if (command === 'update_status') return { ...state }
          if (command === 'check_for_updates') {
            state.phase = 'checking'
            return { ...state }
          }
          if (command === 'set_update_channel') {
            state.channel = args?.channel === 'beta' ? 'beta' : 'stable'
            return { ...state }
          }
          if (command === 'download_update') {
            state.phase = 'downloading'
            return { ...state }
          }
          if (command === 'cancel_update_download') {
            state.phase = 'available'
            state.downloadedBytes = 0
            return { ...state }
          }
          if (command === 'install_update') {
            return args?.preferOpenDmg ? 'opened_dmg' : 'restarting'
          }
          if (command === 'open_update_url') return undefined
          if (command === 'plugin:window|is_fullscreen') return false
          return null
        },
      }
      document.documentElement.classList.add('omatelier-desktop')
    })

    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await page.locator('.sidebar-settings-link').waitFor({ state: 'visible', timeout: 10_000 })

    // Simulate macOS menu bar "Check for Updates…" event.
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('omatelier:check-for-updates'))
    })

    const section = page.locator('.software-update-section')
    await section.waitFor({ state: 'visible', timeout: 10_000 })
    assert.match(await section.textContent(), /Software Update/)
    assert.match(await section.textContent(), /v0\.7\.0/)

    // Emit available update and verify sidebar dot + download button.
    await page.evaluate(() => {
      const next = {
        ...window.__UPDATE_TEST__.state,
        phase: 'available',
        checkedAt: 1_766_542_800,
        release: {
          version: '0.8.0',
          tagName: 'v0.8.0',
          name: 'Omatelier 0.8.0',
          body: 'Added in-app software updates.',
          htmlUrl: 'https://github.com/wyf0931/pi-harness/releases/tag/v0.8.0',
          publishedAt: '2026-12-24T00:00:00Z',
          prerelease: false,
          assetName: 'ohmyagent-0.8.0-darwin-arm64.dmg',
          assetUrl: 'https://github.com/wyf0931/pi-harness/releases/download/v0.8.0/ohmyagent-0.8.0-darwin-arm64.dmg',
          assetSize: 20 * 1024 * 1024,
          checksumUrl: 'https://github.com/wyf0931/pi-harness/releases/download/v0.8.0/ohmyagent-0.8.0-darwin-arm64.dmg.sha256',
          checksumSource: 'asset',
        },
        totalBytes: 20 * 1024 * 1024,
      }
      window.__UPDATE_TEST__.state = next
      window.dispatchEvent(new CustomEvent('omatelier:update-state', { detail: next }))
    })

    await page.locator('.software-update-section[data-update-phase="available"]').waitFor()
    assert.match(await section.textContent(), /Update available: v0\.8\.0/)
    await page.getByRole('button', { name: 'Download Update' }).waitFor()
    assert.equal(await page.locator('.sidebar-update-dot').count(), 1)

    // Downloading progress state.
    await page.evaluate(() => {
      const next = {
        ...window.__UPDATE_TEST__.state,
        phase: 'downloading',
        downloadedBytes: 10 * 1024 * 1024,
        totalBytes: 20 * 1024 * 1024,
      }
      window.__UPDATE_TEST__.state = next
      window.dispatchEvent(new CustomEvent('omatelier:update-state', { detail: next }))
    })
    await page.locator('.software-update-section[data-update-phase="downloading"]').waitFor()
    assert.match(await section.textContent(), /50%/)

    // Ready state after SHA-256 verification.
    await page.evaluate(() => {
      const next = {
        ...window.__UPDATE_TEST__.state,
        phase: 'ready',
        downloadedBytes: 20 * 1024 * 1024,
        downloadPath: '/tmp/ohmyagent-0.8.0-darwin-arm64.dmg',
        verifiedSha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      }
      window.__UPDATE_TEST__.state = next
      window.dispatchEvent(new CustomEvent('omatelier:update-state', { detail: next }))
    })
    await page.locator('.software-update-section[data-update-phase="ready"]').waitFor()
    assert.match(await section.textContent(), /0123456789ab/)
    await page.getByRole('button', { name: 'Install & Restart' }).waitFor()
    await page.getByRole('button', { name: 'Open .dmg' }).waitFor()

    // Homebrew-managed state shows brew command instead of Download Update button.
    await page.evaluate(() => {
      const next = {
        ...window.__UPDATE_TEST__.state,
        phase: 'available',
        homebrewManaged: true,
        canAutoInstall: false,
      }
      window.__UPDATE_TEST__.state = next
      window.dispatchEvent(new CustomEvent('omatelier:update-state', { detail: next }))
    })
    await page.locator('.software-update-brew-box').waitFor()
    assert.match(await section.textContent(), /brew upgrade --cask omatelier/)
    assert.equal(await page.getByRole('button', { name: 'Download Update' }).count(), 0)

    // Error state shows retry button.
    await page.evaluate(() => {
      const next = {
        ...window.__UPDATE_TEST__.state,
        phase: 'error',
        error: 'Checksum verification failed.',
        errorCode: null,
        retryAfterAt: null,
      }
      window.__UPDATE_TEST__.state = next
      window.dispatchEvent(new CustomEvent('omatelier:update-state', { detail: next }))
    })
    await page.locator('.software-update-section[data-update-phase="error"]').waitFor()
    assert.match(await section.textContent(), /Checksum verification failed\./)
    await page.getByRole('button', { name: 'Retry' }).waitFor()
    await page.getByRole('button', { name: 'Open Releases' }).waitFor()

    // Rate-limit error shows friendly message (never raw curl stderr), disables Retry during cooldown, and opens Releases.
    const futureReset = Math.floor(Date.now() / 1000) + 1800
    await page.evaluate((retryAfterAt) => {
      const next = {
        ...window.__UPDATE_TEST__.state,
        phase: 'error',
        release: null,
        error: 'curl: (56) The requested URL returned error: 403',
        errorCode: 'rate_limit',
        retryAfterAt,
      }
      window.__UPDATE_TEST__.state = next
      window.dispatchEvent(new CustomEvent('omatelier:update-state', { detail: next }))
    }, futureReset)
    await page.locator('.software-update-section[data-update-phase="error"]').waitFor()
    const rateText = await section.textContent()
    assert.match(rateText, /temporarily rate-limited/i)
    assert.doesNotMatch(rateText, /curl: \(56\)/)
    assert.equal(await page.getByRole('button', { name: 'Retry' }).isDisabled(), true)
    await page.getByRole('button', { name: 'Open Releases' }).click()
    const openCalls = await page.evaluate(() =>
      window.__UPDATE_TEST__.calls.filter(c => c.command === 'open_update_url'),
    )
    assert.equal(openCalls.length, 1)
    assert.equal(openCalls[0].args?.url, 'https://github.com/wyf0931/pi-harness/releases')

    // Network error shows friendly localized copy and re-enables Retry.
    await page.evaluate(() => {
      const next = {
        ...window.__UPDATE_TEST__.state,
        phase: 'error',
        error: 'curl: (7) Failed to connect',
        errorCode: 'network',
        retryAfterAt: null,
      }
      window.__UPDATE_TEST__.state = next
      window.dispatchEvent(new CustomEvent('omatelier:update-state', { detail: next }))
    })
    await page.getByText(/Could not reach the update server/i).waitFor()
    const netText = await section.textContent()
    assert.match(netText, /Could not reach the update server/i)
    assert.doesNotMatch(netText, /curl: \(7\)/)
    assert.equal(await page.getByRole('button', { name: 'Retry' }).isDisabled(), false)
  } finally {
    await browser.close()
    await host.close()
  }
})
