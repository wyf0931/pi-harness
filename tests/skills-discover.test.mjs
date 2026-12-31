import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('Chrome Skills Discover distinguishes same-name sources, shows full installRef, and replaces/uninstalls explicitly', { timeout: 90_000 }, async () => {
  const temporary = await fixture()
  const binDir = await mkdtemp(join(tmpdir(), 'oma-skills-discover-bin-'))
  const previousPath = process.env.PATH
  const fakeNpx = join(binDir, 'npx')
  await writeFile(fakeNpx, `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const addIndex = args.indexOf('add')
if (addIndex === -1) process.exit(2)
const ref = args[addIndex + 1]
const name = ref.slice(ref.lastIndexOf('@') + 1)
const dir = path.join(process.cwd(), '.agents', 'skills', name)
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'SKILL.md'),
  '---\\nname: ' + name + '\\ndescription: Installed from ' + ref + '\\n---\\n\\n# ' + name + '\\n')
`, { mode: 0o755 })
  await chmod(fakeNpx, 0o755)
  process.env.PATH = [binDir, previousPath ?? ''].filter(Boolean).join(delimiter)

  const skillsSh = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url?.startsWith('/api/search')) {
      res.end(JSON.stringify({
        skills: [
          { name: 'socratic-tutor', source: 'janestreet/agent_skills', description: 'Jane Street socratic tutor.' },
          { name: 'socratic-tutor', source: 'shyxin/skills', description: 'Shyxin socratic tutor.' },
          { name: 'socratic-tutor', source: 'belsrc/skills', description: 'Belsrc socratic tutor.' },
          { name: 'socratic-tutor', source: '4444j99/a-i--skills', description: 'Another socratic tutor.' },
          { name: 'socratic-tutor', source: 'galyarderlabs/forge-anything', description: 'Forge socratic tutor.' },
          { name: 'ai-socratic-tutor', source: 'acme/skills', description: 'Different skill name.' },
        ],
      }))
      return
    }
    res.end(JSON.stringify({ skills: [] }))
  })
  await new Promise(resolve => skillsSh.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    const host = await temporary.start()
    const settings = await json(host, '/settings')
    const workspaceId = settings.defaultWorkspace
    const sourceRes = await json(host, '/registry/skill/sources', {
      body: {
        sources: [
          { id: 'official', name: 'Official Index', kind: 'official', enabled: false },
          { id: 'skills-sh', name: 'skills.sh', kind: 'skills-sh', url: `http://127.0.0.1:${skillsSh.address().port}`, enabled: true },
        ],
        installScope: 'workspace',
      },
    })
    assert.equal(sourceRes.installScope, 'workspace')

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(10_000)
    const cardFor = ref => page.locator('.skill-discover-card').filter({ has: page.locator('.registry-install-ref', { hasText: ref }) })
    const search = async () => {
      const input = page.getByRole('textbox', { name: 'Search skills', exact: true })
      await input.fill('socratic-tutor')
      await page.waitForFunction(() => document.querySelectorAll('.skill-discover-card').length === 6)
    }

    await page.goto(host.url + '/?page=plugins&tab=discover&kind=skill')
    await page.locator('.discover-filter-pill[data-kind="skill"][aria-pressed="true"]').waitFor()
    await search()

    const janeRef = 'janestreet/agent_skills@socratic-tutor'
    const shyRef = 'shyxin/skills@socratic-tutor'
    const aiRef = 'acme/skills@ai-socratic-tutor'
    assert.equal(await page.locator('.skill-discover-card').getByRole('button', { name: 'Install', exact: true }).count(), 6)
    assert.equal(await page.locator('.skill-discover-card').getByRole('button', { name: 'Uninstall', exact: true }).count(), 0)
    for (const ref of [janeRef, shyRef, 'belsrc/skills@socratic-tutor', '4444j99/a-i--skills@socratic-tutor', 'galyarderlabs/forge-anything@socratic-tutor', aiRef]) {
      const card = cardFor(ref)
      await card.waitFor()
      const installRef = card.locator('.registry-install-ref')
      assert.equal((await installRef.textContent()).trim(), ref)
      assert.equal(await installRef.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, `${ref} installRef must not be clipped`)
      const style = await installRef.evaluate(element => {
        const computed = getComputedStyle(element)
        return { overflow: computed.overflow, whiteSpace: computed.whiteSpace, textOverflow: computed.textOverflow }
      })
      assert.notEqual(style.textOverflow, 'ellipsis')
      assert.notEqual(style.whiteSpace, 'nowrap')
      assert.notEqual(style.overflow, 'hidden')
    }
    const janeCard = cardFor(janeRef)
    assert.match(await janeCard.textContent(), /janestreet\/agent_skills/)
    assert.match(await janeCard.textContent(), /by janestreet/)
    assert.equal(await cardFor(aiRef).locator('.registry-conflict-hint').count(), 0)

    // Install one source: only that source is marked installed, all same-name siblings stay Install.
    await janeCard.getByRole('button', { name: 'Install', exact: true }).click()
    const installDialog = page.getByRole('dialog', { name: 'Review & install socratic-tutor' })
    assert.match(await installDialog.textContent(), /janestreet\/agent_skills@socratic-tutor/)
    await installDialog.getByRole('button', { name: 'Confirm install', exact: true }).click()
    await installDialog.waitFor({ state: 'hidden' })
    await page.getByRole('status').filter({ hasText: `Installed ${janeRef} (latest).` }).waitFor()
    await janeCard.locator('.skill-installed-tag').waitFor()
    assert.equal(await page.locator('.skill-discover-card').getByRole('button', { name: 'Uninstall', exact: true }).count(), 1)
    for (const ref of [shyRef, 'belsrc/skills@socratic-tutor']) {
      const card = cardFor(ref)
      await card.getByRole('button', { name: 'Install', exact: true }).waitFor()
      const hint = card.locator('.registry-conflict-hint')
      await hint.waitFor()
      assert.match(await hint.textContent(), /janestreet\/agent_skills@socratic-tutor/)
    }
    assert.equal(await cardFor(aiRef).getByRole('button', { name: 'Install', exact: true }).count(), 1)
    assert.equal(await cardFor(aiRef).locator('.registry-conflict-hint').count(), 0)

    // Reload keeps the exact source installed and preserves the kind deep-link.
    await page.reload()
    await page.locator('.discover-filter-pill[data-kind="skill"][aria-pressed="true"]').waitFor()
    await search()
    await cardFor(shyRef).getByRole('button', { name: 'Install', exact: true }).waitFor()
    assert.equal(await cardFor(janeRef).getByRole('button', { name: 'Uninstall', exact: true }).count(), 1)

    // Another same-name source requires explicit replacement confirmation.
    await cardFor(shyRef).getByRole('button', { name: 'Install', exact: true }).click()
    const replaceDialog = page.getByRole('dialog', { name: 'Review & install socratic-tutor' })
    assert.match(await replaceDialog.textContent(), /Same-name skill already installed from janestreet\/agent_skills@socratic-tutor/)
    const replaceCheckbox = replaceDialog.getByRole('checkbox')
    const confirmReplace = replaceDialog.getByRole('button', { name: 'Confirm install', exact: true })
    assert.equal(await confirmReplace.isDisabled(), true)
    await replaceCheckbox.check()
    assert.equal(await confirmReplace.isDisabled(), false)
    await confirmReplace.click()
    await replaceDialog.waitFor({ state: 'hidden' })
    await page.getByRole('status').filter({ hasText: `Installed ${shyRef} (latest).` }).waitFor()
    await cardFor(janeRef).getByRole('button', { name: 'Install', exact: true }).waitFor()
    assert.match(await cardFor(janeRef).locator('.registry-conflict-hint').textContent(), /shyxin\/skills@socratic-tutor/)
    assert.equal(await page.locator('.skill-discover-card').getByRole('button', { name: 'Uninstall', exact: true }).count(), 1)

    // Uninstall dialog identifies the source and removes only that installation.
    await cardFor(shyRef).getByRole('button', { name: 'Uninstall', exact: true }).click()
    const uninstallDialog = page.getByRole('dialog', { name: 'Uninstall socratic-tutor?' })
    assert.match(await uninstallDialog.textContent(), /shyxin\/skills@socratic-tutor/)
    await uninstallDialog.getByRole('button', { name: 'Remove', exact: true }).click()
    await uninstallDialog.waitFor({ state: 'hidden' })
    await page.getByRole('status').filter({ hasText: `Uninstalled ${shyRef}.` }).waitFor()
    assert.equal(await page.locator('.skill-discover-card').getByRole('button', { name: 'Uninstall', exact: true }).count(), 0)
    assert.equal(await page.locator('.skill-discover-card').getByRole('button', { name: 'Install', exact: true }).count(), 6)
    assert.equal(await page.locator('.registry-conflict-hint').count(), 0)

    // Chinese locale + 390px layout still show full source identity and readable conflict states.
    await page.evaluate(() => localStorage.setItem('ohmyagent.locale', 'zh-CN'))
    await page.reload()
    await page.locator('.discover-filter-pill[data-kind="skill"][aria-pressed="true"]').waitFor()
    const zhSearch = page.getByRole('textbox', { name: '搜索技能', exact: true })
    await zhSearch.fill('socratic-tutor')
    await page.waitForFunction(() => document.querySelectorAll('.skill-discover-card').length === 6)
    await cardFor(janeRef).getByRole('button', { name: '安装', exact: true }).click()
    const zhInstallDialog = page.getByRole('dialog', { name: '检查并安装 socratic-tutor' })
    await zhInstallDialog.getByRole('button', { name: '确认安装', exact: true }).click()
    await zhInstallDialog.waitFor({ state: 'hidden' })
    await page.getByRole('status').filter({ hasText: `已安装 ${janeRef}（latest）。` }).waitFor()

    await cardFor(shyRef).getByRole('button', { name: '安装', exact: true }).click()
    const zhReplaceDialog = page.getByRole('dialog', { name: '检查并安装 socratic-tutor' })
    assert.match(await zhReplaceDialog.textContent(), /已存在同名技能（来源：janestreet\/agent_skills@socratic-tutor）/)
    assert.match(await zhReplaceDialog.textContent(), /替换已存在的同名技能/)
    await zhReplaceDialog.getByRole('checkbox').check()
    await zhReplaceDialog.getByRole('button', { name: '确认安装', exact: true }).click()
    await zhReplaceDialog.waitFor({ state: 'hidden' })
    await page.getByRole('status').filter({ hasText: `已安装 ${shyRef}（latest）。` }).waitFor()
    assert.match(await cardFor(janeRef).locator('.registry-conflict-hint').textContent(), /已存在同名技能/)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForFunction(() => document.documentElement.scrollWidth <= 390)
    const layout = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.skill-discover-card')].map(card => {
        const box = card.getBoundingClientRect()
        const ref = card.querySelector('.registry-install-ref')
        const refBox = ref?.getBoundingClientRect()
        return {
          left: box.left, right: box.right,
          overflow: card.scrollWidth > card.clientWidth,
          refText: ref?.textContent?.trim(),
          refInside: Boolean(refBox && refBox.left >= box.left - 0.5 && refBox.right <= box.right + 0.5),
          refClipped: Boolean(ref && ref.scrollWidth > ref.clientWidth + 1),
        }
      })
      return {
        cards,
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
        uninstallCount: document.querySelectorAll('.skill-discover-card button').length > 0,
      }
    })
    assert.equal(layout.pageOverflow, false)
    assert.equal(layout.cards.length, 6)
    for (const card of layout.cards) {
      assert.ok(card.left >= -0.5 && card.right <= 390.5, `card overflows at 390px: ${JSON.stringify(card)}`)
      assert.equal(card.overflow, false)
      assert.equal(card.refInside, true)
      assert.equal(card.refClipped, false)
      assert.ok(card.refText && card.refText.includes('@'))
    }
    assert.equal(layout.uninstallCount, true)
    assert.equal(await cardFor(shyRef).getByRole('button', { name: '卸载', exact: true }).count(), 1)
    assert.equal(await cardFor(janeRef).getByRole('button', { name: '安装', exact: true }).count(), 1)

    const ws = await json(host, `/skills?workspace=${workspaceId}`)
    assert.ok(ws.some(skill => skill.name === 'socratic-tutor'))
  } finally {
    await browser?.close()
    await new Promise(resolve => skillsSh.close(resolve))
    skillsSh.closeAllConnections()
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    await rm(binDir, { recursive: true, force: true })
    await temporary.close()
  }
})

test('Chrome Agents Discover auto-installs chosen dependencies, summarizes them in the notice, and handles ambiguous/unresolved states in zh-CN and 390px', { timeout: 90_000 }, async () => {
  const temporary = await fixture()
  const binDir = await mkdtemp(join(tmpdir(), 'oma-agent-discover-bin-'))
  const previousPath = process.env.PATH
  const fakeNpx = join(binDir, 'npx')
  await writeFile(fakeNpx, `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const addIndex = args.indexOf('add')
if (addIndex === -1) process.exit(2)
const ref = args[addIndex + 1]
const name = ref.slice(ref.lastIndexOf('@') + 1)
const dir = path.join(process.cwd(), '.agents', 'skills', name)
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'SKILL.md'),
  '---\\nname: ' + name + '\\ndescription: Installed from ' + ref + '\\n---\\n\\n# ' + name + '\\n')
`, { mode: 0o755 })
  await chmod(fakeNpx, 0o755)
  process.env.PATH = [binDir, previousPath ?? ''].filter(Boolean).join(delimiter)

  const skillsSh = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    const q = new URL(req.url ?? '/', 'http://localhost').searchParams.get('q') ?? ''
    if (q === 'ambiguous-skill') {
      res.end(JSON.stringify({ skills: [
        { name: 'ambiguous-skill', source: 'one/skills', description: 'First ambiguous source.' },
        { name: 'ambiguous-skill', source: 'two/skills', description: 'Second ambiguous source.' },
      ] }))
      return
    }
    if (q === 'other-ambiguous') {
      res.end(JSON.stringify({ skills: [
        { name: 'other-ambiguous', source: 'three/skills', description: 'Third ambiguous source.' },
        { name: 'other-ambiguous', source: 'four/skills', description: 'Fourth ambiguous source.' },
      ] }))
      return
    }
    res.end(JSON.stringify({ skills: [] }))
  })
  await new Promise(resolve => skillsSh.listen(0, '127.0.0.1', resolve))
  const agentsRegistry = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      schemaVersion: 1,
      kind: 'agent',
      entries: [
        {
          name: 'Fixture Agent',
          description: 'Custom agent with ambiguous skill and MCP dependency.',
          version: '1.0.0',
          installRef: 'custom/agent-fixture@1.0.0',
          payload: {
            instructions: 'Fixture agent instructions.',
            tools: ['read'],
            memory: { enabled: false, mode: 'deferred' },
            recommendedSkills: ['ambiguous-skill'],
            recommendedMcpServers: ['deepseek-tools'],
            recommendedExtensions: [],
          },
        },
        {
          name: 'Fixture Agent Two',
          description: 'Custom agent for Chinese locale checks.',
          version: '1.0.0',
          installRef: 'custom/agent-fixture-two@1.0.0',
          payload: {
            instructions: 'Fixture agent two instructions.',
            tools: ['read'],
            memory: { enabled: false, mode: 'deferred' },
            recommendedSkills: ['other-ambiguous'],
            recommendedMcpServers: [],
            recommendedExtensions: [],
          },
        },
      ],
    }))
  })
  await new Promise(resolve => agentsRegistry.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    const host = await temporary.start()
    await json(host, '/registry/skill/sources', {
      body: {
        sources: [
          { id: 'official', name: 'Official Index', kind: 'official', enabled: true },
          { id: 'skills-sh', name: 'skills.sh', kind: 'skills-sh', url: `http://127.0.0.1:${skillsSh.address().port}`, enabled: true },
        ],
        installScope: 'workspace',
      },
    })
    await json(host, '/registry/agent/sources', {
      body: {
        sources: [
          { id: 'official', name: 'Official Index', kind: 'official', enabled: false },
          { id: 'custom-agents', name: 'Custom Agents', kind: 'custom', url: `http://127.0.0.1:${agentsRegistry.address().port}/agents.json`, enabled: true },
        ],
      },
    })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(10_000)
    await page.goto(host.url + '/?page=profiles')
    assert.equal(await page.getByRole('tab', { name: 'Discover', exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Browse Discover', exact: true }).click()
    await page.locator('.discover-filter-pill[data-kind="agent"][aria-pressed="true"]').waitFor()
    const agentCard = page.locator('.skill-discover-card').filter({ hasText: 'Fixture Agent' }).first()
    await agentCard.waitFor()
    assert.match(await agentCard.textContent(), /2 deps/)
    assert.match(await agentCard.textContent(), /1 to review/)
    await agentCard.getByRole('button', { name: 'Install', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Review & install Fixture Agent' })
    const previewDisclosure = dialog.locator('.registry-preview-disclosure')
    await previewDisclosure.waitFor()
    assert.equal(await previewDisclosure.evaluate(el => el.hasAttribute('open')), false, 'preview must be collapsed by default')
    assert.equal(await dialog.locator('.skill-preview').isVisible(), false)
    await previewDisclosure.locator('summary').click()
    assert.equal(await previewDisclosure.evaluate(el => el.hasAttribute('open')), true)
    assert.equal(await dialog.locator('.skill-preview').isVisible(), true)
    const metaGridCols = await dialog.locator('.registry-confirm-meta').evaluate(el => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length)
    assert.equal(metaGridCols, 2, 'confirm meta must use 2 columns on desktop')
    const firstMetaBtn = dialog.locator('.registry-meta-value').first()
    assert.equal(await firstMetaBtn.getAttribute('aria-expanded'), 'false')
    await firstMetaBtn.click()
    assert.equal(await firstMetaBtn.getAttribute('aria-expanded'), 'true')
    const dependencyList = dialog.locator('.registry-dependency-list')
    await dependencyList.waitFor()
    assert.match(await dependencyList.textContent(), /Multiple same-name sources found/)
    assert.equal(await dependencyList.locator('.registry-dep-status-icon[data-status="available"]').getAttribute('title'), 'Will auto-install from Official Index')
    assert.equal(await dependencyList.locator('.registry-dep-status-icon[data-status="ambiguous"]').count(), 1)
    assert.match(await dependencyList.textContent(), /Requires credentials: DEEPSEEK_API_KEY/)
    const confirm = dialog.getByRole('button', { name: 'Confirm install', exact: true })
    assert.equal(await confirm.isDisabled(), true)
    await chooseOption(dialog.getByRole('combobox', { name: 'Choose source', exact: true }), '0')
    assert.equal(await confirm.isDisabled(), false)
    await confirm.click()
    await dialog.waitFor({ state: 'hidden' })
    const notice = page.getByRole('status').filter({ hasText: 'Installed Fixture Agent (1.0.0) with 1 skill, 1 MCP server.' })
    await notice.waitFor()
    assert.match(await notice.textContent(), /DEEPSEEK_API_KEY/)
    const installedTag = agentCard.locator('.skill-installed-tag[data-status="installed"]')
    await installedTag.waitFor()
    assert.equal(await installedTag.getAttribute('aria-label'), 'Installed v1.0.0')
    const installedColors = await installedTag.evaluate(el => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--success)'
      document.body.append(probe)
      const success = getComputedStyle(probe).color
      probe.remove()
      return { actual: getComputedStyle(el).color, success }
    })
    assert.equal(installedColors.actual, installedColors.success, 'installed tag must use semantic --success color')
    const profiles = await json(host, '/profiles')
    const fixtureProfile = profiles.find(profile => profile.name === 'Fixture Agent')
    assert.ok(fixtureProfile)
    assert.ok(fixtureProfile.skillIds.length === 1)
    assert.ok(fixtureProfile.mcpServers.includes('deepseek-tools'))

    // Chinese locale + 390px shows the same dependency summary and dialog states without overflow.
    await page.evaluate(() => localStorage.setItem('ohmyagent.locale', 'zh-CN'))
    await page.reload()
    await page.locator('.discover-filter-pill[data-kind="agent"][aria-pressed="true"]').waitFor()
    const zhCard = page.locator('.skill-discover-card').filter({ hasText: 'Fixture Agent Two' })
    await zhCard.waitFor()
    assert.match(await zhCard.textContent(), /1 项依赖/)
    await zhCard.getByRole('button', { name: '安装', exact: true }).click()
    const zhDialog = page.getByRole('dialog', { name: '检查并安装 Fixture Agent Two' })
    await zhDialog.locator('.registry-dependency-list').waitFor()
    assert.equal(await zhDialog.locator('.registry-preview-disclosure').evaluate(el => el.hasAttribute('open')), false)
    assert.match(await zhDialog.textContent(), /推荐依赖/)
    assert.match(await zhDialog.textContent(), /发现多个同名来源，请选择或跳过/)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForFunction(() => document.documentElement.scrollWidth <= 390)
    const zhMetaCols = await zhDialog.locator('.registry-confirm-meta').evaluate(el => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length)
    assert.equal(zhMetaCols, 1, 'confirm meta must collapse to 1 column at 390px')
    const overflow = await zhDialog.evaluate(element => element.scrollWidth > element.clientWidth + 1)
    assert.equal(overflow, false)
    await zhDialog.getByRole('button', { name: '取消', exact: true }).click()
    await zhDialog.waitFor({ state: 'hidden' })
  } finally {
    await browser?.close()
    await new Promise(resolve => skillsSh.close(resolve))
    await new Promise(resolve => agentsRegistry.close(resolve))
    skillsSh.closeAllConnections()
    agentsRegistry.closeAllConnections()
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    await rm(binDir, { recursive: true, force: true })
    await temporary.close()
  }
})
