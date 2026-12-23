import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { parseMarkdownFrontmatter } from '../apps/web/src/markdown-frontmatter.ts'
import { artifactFormat, looksLikeMarkdown } from '../packages/pi-adapter/artifacts.ts'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function sseFrame(model, delta, finish_reason = null) {
  return 'data: ' + JSON.stringify({
    id: 'fixture', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n'
}

test('artifactFormat detects Markdown deliverables without .md extensions while preserving plain text and code', () => {
  const report = [
    '# OmniData 前端设计审查与改进报告',
    '',
    '> 聚焦视觉层级与交互一致性',
    '',
    '## 核心问题',
    '- **排版对比**：标题层级需要更明确',
    '',
    '| 区域 | 优先级 |',
    '| --- | --- |',
    '| 导航栏 | P0 |',
  ].join('\n')

  assert.equal(looksLikeMarkdown(report), true)
  assert.deepEqual(
    artifactFormat('OmniData 前端设计审查与改进报告（frontend-design）', report, 'text'),
    { kind: 'markdown', mime: 'text/markdown' },
  )
  assert.deepEqual(
    artifactFormat('v1.0 设计审查报告', report, 'text'),
    { kind: 'markdown', mime: 'text/markdown' },
  )
  assert.deepEqual(
    artifactFormat('Team handoff', 'Plain summary without headings', 'team'),
    { kind: 'markdown', mime: 'text/markdown' },
  )
  assert.deepEqual(
    artifactFormat('notes.md', 'Just a short line', 'file'),
    { kind: 'markdown', mime: 'text/markdown' },
  )
  assert.deepEqual(
    artifactFormat('Library brief', 'LIBRARY_TEXT_MARKER', 'text'),
    { kind: 'text', mime: 'text/plain' },
  )
  assert.deepEqual(
    artifactFormat('server.log', '# comment line\n2026-12-15 INFO started', 'file'),
    { kind: 'text', mime: 'text/plain' },
  )
  assert.deepEqual(
    artifactFormat('library-report.txt', '# Not treated as markdown when explicitly .txt', 'file'),
    { kind: 'text', mime: 'text/plain' },
  )
  assert.deepEqual(
    artifactFormat('app.ts', '#!/usr/bin/env node\nconst x = 1', 'file'),
    { kind: 'code', mime: 'text/plain' },
  )
  assert.deepEqual(
    artifactFormat('Frontmatter note', '---\ntitle: Review\ntags: [ui, ux]\n---\nBody text', 'text'),
    { kind: 'markdown', mime: 'text/markdown' },
  )

  const parsed = parseMarkdownFrontmatter('\uFEFF---\ntitle: OmniData Review\nauthor: Scott\ntags:\n  - frontend-design\n  - ui-audit\n---\n\n# Heading\nBody')
  assert.deepEqual(parsed.frontmatter?.entries, [
    { key: 'title', value: 'OmniData Review' },
    { key: 'author', value: 'Scott' },
    { key: 'tags', tags: ['frontend-design', 'ui-audit'] },
  ])
  assert.equal(parsed.body, '# Heading\nBody')

  const fallback = parseMarkdownFrontmatter('---\ntitle: Bad: Unquoted: Colon\nstatus: draft\n---\n\nBody')
  assert.equal(fallback.frontmatter?.entries, undefined)
  assert.match(fallback.frontmatter?.raw ?? '', /title: Bad: Unquoted: Colon/)
  assert.equal(fallback.body, 'Body')

  const nonFrontmatter = parseMarkdownFrontmatter('---\nJust a paragraph between rules.\n---\n\nNext')
  assert.equal(nonFrontmatter.frontmatter, undefined)
  assert.match(nonFrontmatter.body, /^---\nJust a paragraph/)
})

test('Chrome Library Preview renders Markdown for extensionless published reports while preserving raw Copy and .md Download', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const title = 'OmniData 前端设计审查与改进报告（frontend-design）'
  const markdownBody = [
    '\uFEFF---',
    'title: OmniData 前端设计审查',
    'scope: frontend-design',
    'tags:',
    '  - typography',
    '  - layout',
    '---',
    '',
    '# 总览',
    '',
    '> 本次审查聚焦信息密度与视觉层级。',
    '',
    '## 改进项',
    '- **间距统一**：对齐卡片内边距与标题字号',
    '- 使用 `var(--accent)` 突出主操作',
    '',
    '| 模块 | 状态 |',
    '| --- | --- |',
    '| 侧栏 | 已优化 |',
  ].join('\n')

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const userIndex = messages.findLastIndex(message => message.role === 'user')
    const toolResults = messages.slice(userIndex).filter(message => message.role === 'tool')
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    if (toolResults.length === 0) {
      response.end(
        sseFrame(model, {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'call_' + randomUUID(),
              type: 'function',
              function: { name: 'publish_artifact', arguments: JSON.stringify({ title, text: markdownBody }) },
            },
            {
              index: 1,
              id: 'call_' + randomUUID(),
              type: 'function',
              function: { name: 'publish_artifact', arguments: JSON.stringify({ title: 'Plain brief', text: 'PLAIN_TEXT_ONLY' }) },
            },
          ],
        }) + sseFrame(model, {}, 'tool_calls') + 'data: [DONE]\n\n',
      )
      return
    }
    response.end(sseFrame(model, { role: 'assistant', content: 'PUBLISHED_DONE' }) + sseFrame(model, {}, 'stop') + 'data: [DONE]\n\n')
  })

  let browser
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const { port } = endpoint.address()
    const host = await working.start()

    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Local mock',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: 'openai-completions',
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
      body: { text: 'Publish both artifacts.', requestId: randomUUID() },
    })
    const settled = await eventUntil(host, session.id, frame =>
      !frame.busy && (frame.failure || frame.messages.some(item => item.kind === 'assistant' && item.final)), 'artifacts published')
    assert.equal(settled.failure, undefined)

    const items = await json(host, '/artifacts')
    const reportItem = items.find(item => item.title === title)
    const plainItem = items.find(item => item.title === 'Plain brief')
    assert.equal(reportItem?.kind, 'markdown')
    assert.equal(plainItem?.kind, 'text')

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Library', exact: true }).click()

    const table = page.getByRole('table', { name: 'Chat deliverables' })
    await table.waitFor()
    await table.getByRole('button', { name: 'Preview ' + title, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: title })

    // Frontmatter renders as a structured metadata table cleanly separated from the Markdown body.
    const meta = dialog.getByRole('region', { name: 'Document metadata' })
    await meta.waitFor()
    await meta.getByRole('rowheader', { name: 'scope', exact: true }).waitFor()
    await meta.getByRole('cell', { name: 'frontend-design', exact: true }).waitFor()
    await meta.getByText('typography', { exact: true }).waitFor()
    await meta.getByText('layout', { exact: true }).waitFor()

    // Markdown body is rendered as HTML headings, blockquote, list, and table (not raw <pre class="skill-preview">).
    await dialog.locator('.markdown').getByRole('heading', { level: 1, name: '总览' }).waitFor()
    await dialog.locator('.markdown').getByRole('heading', { level: 2, name: '改进项' }).waitFor()
    await dialog.locator('.markdown blockquote').getByText(/信息密度与视觉层级/).waitFor()
    assert.deepEqual(await dialog.locator('.markdown li code').evaluate(element => [
      getComputedStyle(element).fontSize,
      getComputedStyle(element.parentElement).fontSize,
      getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)',
    ]), ['12.25px', '14px', true])
    await dialog.locator('.markdown table').getByRole('cell', { name: '已优化' }).waitFor()
    assert.equal(await dialog.locator('pre.skill-preview').count(), 0)

    // Copy still copies the original raw Markdown source.
    await dialog.getByRole('button', { name: 'Copy', exact: true }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), markdownBody)

    // Download uses .md for Markdown deliverables without an extension.
    const mdDownload = page.waitForEvent('download')
    await dialog.getByRole('link', { name: 'Download' }).click()
    const savedMd = await mdDownload
    assert.equal(savedMd.suggestedFilename(), `${title}.md`)
    assert.equal(await readFile(await savedMd.path(), 'utf8'), markdownBody)
    await dialog.getByRole('button', { name: 'Close dialog' }).click()

    // Plain-text deliverable remains plain text and downloads as .txt.
    await table.getByRole('button', { name: 'Preview Plain brief', exact: true }).click()
    const plainDialog = page.getByRole('dialog', { name: 'Plain brief' })
    await plainDialog.locator('pre.skill-preview').getByText('PLAIN_TEXT_ONLY', { exact: true }).waitFor()
    const txtDownload = page.waitForEvent('download')
    await plainDialog.getByRole('link', { name: 'Download' }).click()
    const savedTxt = await txtDownload
    assert.equal(savedTxt.suggestedFilename(), 'Plain brief.txt')
  } finally {
    await browser?.close()
    await working.close()
    endpoint.close()
    endpoint.closeAllConnections()
  }
})
