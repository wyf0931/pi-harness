import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { artifactFormat } from '../packages/pi-adapter/artifacts.ts'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function sseFrame(model, delta, finish_reason = null) {
  return 'data: ' + JSON.stringify({
    id: 'fixture', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n'
}

test('W3-1 unit: artifactFormat detects .svg and honors explicit html/svg/markdown formats', () => {
  assert.deepEqual(
    artifactFormat('icons/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'file'),
    { kind: 'svg', mime: 'image/svg+xml' },
  )
  assert.deepEqual(
    artifactFormat('Calculator Widget', '<h1>Calc</h1>', 'text', 'html'),
    { kind: 'html', mime: 'text/html' },
  )
  assert.deepEqual(
    artifactFormat('Architecture Diagram', '<svg></svg>', 'text', 'svg'),
    { kind: 'svg', mime: 'image/svg+xml' },
  )
  assert.deepEqual(
    artifactFormat('Notes', 'Plain text', 'text', 'markdown'),
    { kind: 'markdown', mime: 'text/markdown' },
  )
})

test('W3-3 API: workspace tree & file-preview enforce strict containment and classify text/binary/html/svg', async () => {
  const working = await fixture()
  const outsideDir = await mkdtemp(join(tmpdir(), 'oma-w3-outside-'))
  const outsideSecret = join(outsideDir, 'secret.txt')
  await writeFile(outsideSecret, 'TOP_SECRET_OUTSIDE_WORKSPACE')

  try {
    const host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const root = working.paths[0]

    // Create workspace fixtures
    await mkdir(join(root, '.git'), { recursive: true })
    await writeFile(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(root, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n')
    await writeFile(join(root, '.DS_Store'), 'junk')
    await mkdir(join(root, 'src'), { recursive: true })
    await writeFile(join(root, 'src', 'hello.ts'), 'export const greeting = "hello world"\n')
    await writeFile(join(root, 'README.md'), '# Workspace Readme\n\nWelcome!\n')
    await writeFile(join(root, 'widget.html'), '<!doctype html><html><body><h1>Hi</h1></body></html>')
    await writeFile(join(root, 'diagram.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/></svg>')
    await writeFile(join(root, 'binary.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]))
    await writeFile(join(root, 'large.txt'), 'A'.repeat(140 * 1024))
    await symlink(outsideSecret, join(root, 'escape-link.txt'))
    await symlink(outsideDir, join(root, 'escape-dir'))

    // 1. Root tree skips .git, node_modules, .DS_Store, and escaping symlinks; sorts dirs first
    const rootTree = await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/tree`)
    assert.equal(rootTree.path, '')
    const names = rootTree.entries.map(e => e.name)
    assert.ok(!names.includes('.git'))
    assert.ok(!names.includes('node_modules'))
    assert.ok(!names.includes('.DS_Store'))
    assert.ok(!names.includes('escape-link.txt'))
    assert.ok(!names.includes('escape-dir'))
    const firstFileIdx = rootTree.entries.findIndex(e => e.kind === 'file')
    const lastDirIdx = rootTree.entries.findLastIndex(e => e.kind === 'dir')
    assert.ok(lastDirIdx >= 0 && firstFileIdx > lastDirIdx, 'directories must be sorted before files')
    assert.ok(rootTree.entries.some(e => e.name === 'src' && e.kind === 'dir'))

    // 2. Subdirectory tree
    const srcTree = await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/tree?path=src`)
    assert.equal(srcTree.path, 'src')
    assert.deepEqual(srcTree.entries.map(e => ({ name: e.name, path: e.path, kind: e.kind })), [
      { name: 'hello.ts', path: 'src/hello.ts', kind: 'file' },
    ])

    // 3. File previews (text, markdown, html, svg, binary, truncated)
    const tsPreview = await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/file-preview?path=src/hello.ts`)
    assert.equal(tsPreview.binary, false)
    assert.equal(tsPreview.truncated, false)
    assert.equal(tsPreview.format, 'text')
    assert.ok(tsPreview.content.includes('hello world'))

    const mdPreview = await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/file-preview?path=README.md`)
    assert.equal(mdPreview.format, 'markdown')

    const htmlPreview = await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/file-preview?path=widget.html`)
    assert.equal(htmlPreview.format, 'html')

    const svgPreview = await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/file-preview?path=diagram.svg`)
    assert.equal(svgPreview.format, 'svg')

    const binPreview = await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/file-preview?path=binary.bin`)
    assert.equal(binPreview.binary, true)
    assert.equal(binPreview.content, undefined)

    const largePreview = await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/file-preview?path=large.txt`)
    assert.equal(largePreview.binary, false)
    assert.equal(largePreview.truncated, true)
    assert.equal(Buffer.byteLength(largePreview.content, 'utf8'), 128 * 1024)

    // 4. Security: path traversal and escaping symlinks rejected with 400; missing with 404
    for (const badPath of ['../secret.txt', 'src/../../secret.txt', '/etc/passwd', 'escape-link.txt', 'escape-dir']) {
      await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/file-preview?path=${encodeURIComponent(badPath)}`, { status: 400 })
      await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/tree?path=${encodeURIComponent(badPath)}`, { status: 400 })
    }
    await json(host, `/workspaces/${encodeURIComponent(workspace.id)}/file-preview?path=does-not-exist.txt`, { status: 404 })
  } finally {
    await working.close()
    await rm(outsideDir, { recursive: true, force: true })
  }
})

test('W3-1 & W3-3 E2E: publish_artifact format html/svg, fenced html Open in Canvas, and Explorer drawer with @ mention & 390px layout', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const root = working.paths[0]

  await mkdir(join(root, 'src'), { recursive: true })
  await writeFile(join(root, 'src', 'hello.ts'), 'export function greet() {\n  return "from-explorer"\n}\n')
  await writeFile(join(root, 'badge.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" rx="8" fill="#3366ff"/><text x="16" y="25" fill="#ffffff">SVG OK</text></svg>')

  const fencedHtmlReply = [
    'Here is an interactive counter snippet:',
    '',
    '```html',
    '<!doctype html>',
    '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"></head><body>',
    '<h1>Canvas Counter</h1>',
    '<button id="inc" type="button">Increment</button>',
    '<span id="val">0</span>',
    '<script>let n = 0; document.getElementById("inc").addEventListener("click", () => { n += 1; document.getElementById("val").textContent = String(n) })</script>',
    '</body></html>',
    '```',
  ].join('\n')

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const userIndex = messages.findLastIndex(message => message.role === 'user')
    const hasToolResult = messages.slice(userIndex + 1).some(message => message.role === 'tool')
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    if (!hasToolResult) {
      response.write(sseFrame(model, {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'call_html_art',
            type: 'function',
            function: {
              name: 'publish_artifact',
              arguments: JSON.stringify({
                title: 'Interactive Dashboard',
                format: 'html',
                text: '<!doctype html><html><body><h2>Dashboard Ready</h2></body></html>',
              }),
            },
          },
          {
            index: 1,
            id: 'call_svg_art',
            type: 'function',
            function: {
              name: 'publish_artifact',
              arguments: JSON.stringify({
                title: 'System Diagram',
                format: 'svg',
                text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><text x="10" y="24">SVG ART</text></svg>',
              }),
            },
          },
        ],
      }))
      response.write(sseFrame(model, {}, 'tool_calls'))
    } else {
      response.write(sseFrame(model, { role: 'assistant', content: fencedHtmlReply }))
      response.write(sseFrame(model, {}, 'stop'))
    }
    response.end('data: [DONE]\n\n')
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  let browser
  try {
    const host = await working.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Local mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-1', name: 'Mock 1', contextWindow: 32_000, maxTokens: 4_000 }],
        key: 'test-key',
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Local mock').id
    const model = { provider, modelId: 'mock-1' }
    await json(host, '/models/default', { body: model })

    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model } })
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Publish interactive html/svg artifacts and show an HTML snippet.', requestId: randomUUID() },
    })
    const settled = await eventUntil(host, session.id, frame =>
      !frame.busy && (frame.failure || frame.messages.some(item => item.kind === 'assistant' && item.final)), 'artifacts published')
    assert.equal(settled.failure, undefined)

    // Verify publish_artifact persisted format: 'html' and 'svg' in summaries
    const artifacts = await json(host, '/artifacts')
    const htmlArt = artifacts.find(item => item.title === 'Interactive Dashboard')
    const svgArt = artifacts.find(item => item.title === 'System Diagram')
    assert.equal(htmlArt?.format, 'html')
    assert.equal(htmlArt?.kind, 'html')
    assert.equal(svgArt?.format, 'svg')
    assert.equal(svgArt?.kind, 'svg')

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url + '?session=' + session.id)

    // --- W3-1: Fenced html code block Open in Canvas ---
    const openCanvasBtn = page.getByRole('button', { name: 'Open in Canvas', exact: true })
    await openCanvasBtn.waitFor()
    await openCanvasBtn.click()

    const canvasDialog = page.getByRole('dialog', { name: 'Interactive HTML Canvas' })
    await canvasDialog.waitFor()
    const iframe = canvasDialog.locator('iframe.interactive-canvas-frame')
    await iframe.waitFor()

    const sandbox = await iframe.getAttribute('sandbox')
    assert.equal(sandbox, 'allow-scripts')
    assert.ok(!sandbox.includes('allow-same-origin'))
    assert.equal(await iframe.getAttribute('referrerpolicy'), 'no-referrer')

    const srcDoc = await iframe.getAttribute('srcdoc')
    assert.ok(srcDoc.includes("default-src 'none'"))
    assert.ok(srcDoc.includes("script-src 'unsafe-inline'"))
    assert.ok(!srcDoc.includes('default-src *'))

    // Verify interaction inside sandboxed iframe
    const frame = canvasDialog.frameLocator('iframe.interactive-canvas-frame')
    await frame.getByRole('heading', { name: 'Canvas Counter' }).waitFor()
    await frame.getByRole('button', { name: 'Increment' }).click()
    await frame.locator('#val').getByText('1', { exact: true }).waitFor()

    // Desktop / Mobile viewport toggle
    await canvasDialog.getByRole('button', { name: 'Mobile viewport (390px)', exact: true }).click()
    assert.equal(await canvasDialog.locator('.interactive-canvas-stage').getAttribute('data-viewport'), 'mobile')
    await canvasDialog.getByRole('button', { name: 'Desktop viewport', exact: true }).click()
    assert.equal(await canvasDialog.locator('.interactive-canvas-stage').getAttribute('data-viewport'), 'desktop')

    // Preview / Source toggle
    await canvasDialog.getByRole('tab', { name: 'Source', exact: true }).click()
    await canvasDialog.locator('pre code').getByText('Canvas Counter').waitFor()
    await canvasDialog.getByRole('tab', { name: 'Preview', exact: true }).click()
    await iframe.waitFor()

    // Close canvas dialog
    await canvasDialog.getByRole('button', { name: 'Close dialog' }).click()

    // --- W3-3: Right drawer Explorer tab, expand folder, preview file, @ Mention ---
    await page.locator('.chat-files-toggle').click()
    const drawer = page.locator('dialog.chat-files')
    await drawer.waitFor()

    // Explorer tab must be visible even in default Studio Mode
    const explorerTab = drawer.getByRole('tab', { name: 'Explorer', exact: true })
    await explorerTab.waitFor()
    await explorerTab.click()

    // Expand src folder and click src/hello.ts
    await drawer.locator('.explorer-row', { hasText: 'src' }).click()
    const helloRow = drawer.locator('.explorer-row', { hasText: 'hello.ts' })
    await helloRow.waitFor()
    await helloRow.click()

    // Inline code preview shows file contents
    await drawer.locator('.explorer-code-preview').getByText('from-explorer').waitFor()

    // Click @ Mention and verify composer receives @src/hello.ts
    await drawer.getByRole('button', { name: 'Mention file in composer' }).click()
    const composer = page.locator('textarea.textarea')
    await page.waitForFunction(() => {
      const el = document.querySelector('textarea.textarea')
      return el && el.value.includes('@src/hello.ts ')
    })
    assert.ok((await composer.inputValue()).includes('@src/hello.ts '))

    // Also preview SVG file inside Explorer -> renders sandboxed InteractiveCanvas
    await drawer.locator('.explorer-row', { hasText: 'badge.svg' }).click()
    const svgIframe = drawer.locator('iframe.interactive-canvas-frame')
    await svgIframe.waitFor()
    assert.equal(await svgIframe.getAttribute('sandbox'), 'allow-scripts')

    // Narrow 390px viewport has no horizontal overflow in Explorer drawer
    await page.setViewportSize({ width: 390, height: 844 })
    const overflow = await drawer.evaluate(el => el.scrollWidth > el.clientWidth + 1)
    assert.equal(overflow, false, 'Explorer drawer must not overflow horizontally at 390px')
  } finally {
    await browser?.close()
    await working.close()
    endpoint.close()
    endpoint.closeAllConnections()
  }
})
