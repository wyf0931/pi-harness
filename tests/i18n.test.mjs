import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { en } from '../apps/web/src/i18n/en.ts'
import { zhCN } from '../apps/web/src/i18n/zh-CN.ts'
import {
  formatCurrencyForLocale,
  formatDateTimeForLocale,
  formatNumberForLocale,
  formatReplyTimestampForLocale,
  translate,
} from '../apps/web/src/i18n/index.ts'
import { chooseOption, fixture } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function parseRgb(color) {
  const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color)
  assert.ok(match, `expected rgb color, got ${color}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function luminance([r, g, b]) {
  const channel = v => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrastRatio(foreground, background) {
  const l1 = luminance(parseRgb(foreground))
  const l2 = luminance(parseRgb(background))
  const [bright, dark] = l1 >= l2 ? [l1, l2] : [l2, l1]
  return (bright + 0.05) / (dark + 0.05)
}

test('zh-CN covers every English key without extras', () => {
  const english = Object.keys(en).sort()
  const chinese = Object.keys(zhCN).sort()
  assert.deepEqual(chinese.filter(key => !(key in en)), [])
  assert.deepEqual(english.filter(key => !(key in zhCN)), [])
  for (const key of chinese) assert.ok(zhCN[key].trim().length > 0, key)
})

test('placeholders match across locales', () => {
  const names = text => [...text.matchAll(/\{(\w+)[,}]/g)].map(match => match[1]).sort().join(',')
  for (const key of Object.keys(en)) assert.equal(names(zhCN[key]), names(en[key]), key)
})

test('Guardrail and Sandbox selects keep concise labels and full field help (#159)', () => {
  assert.deepEqual([
    translate('en', 'settings.guardrailAutonomous'),
    translate('en', 'settings.guardrailAudit'),
    translate('en', 'settings.guardrailStrict'),
    translate('en', 'sandbox.backendAutoOption'),
    translate('en', 'sandbox.backendMacOs'),
    translate('en', 'sandbox.networkOffOption'),
    translate('en', 'sandbox.networkOnOption'),
    translate('en', 'sandbox.fsWorkspaceWriteOption'),
    translate('en', 'sandbox.fsWorkspaceStrictOption'),
    translate('en', 'sandbox.gitCredOff'),
    translate('en', 'sandbox.gitCredSshAgent'),
    translate('en', 'sandbox.gitCredHost'),
  ], [
    'Autonomous (recommended)', 'Audit only', 'Strict',
    'Auto', 'macOS Seatbelt',
    'Off (recommended)', 'On',
    'Workspace write (recommended)', 'Workspace strict',
    'Blocked (strictest)', 'SSH agent (recommended)', 'Host Git / GH CLI',
  ])
  assert.deepEqual([
    translate('zh-CN', 'settings.guardrailAutonomous'),
    translate('zh-CN', 'settings.guardrailAudit'),
    translate('zh-CN', 'settings.guardrailStrict'),
    translate('zh-CN', 'sandbox.backendAutoOption'),
    translate('zh-CN', 'sandbox.backendMacOs'),
    translate('zh-CN', 'sandbox.networkOffOption'),
    translate('zh-CN', 'sandbox.networkOnOption'),
    translate('zh-CN', 'sandbox.fsWorkspaceWriteOption'),
    translate('zh-CN', 'sandbox.fsWorkspaceStrictOption'),
    translate('zh-CN', 'sandbox.gitCredOff'),
    translate('zh-CN', 'sandbox.gitCredSshAgent'),
    translate('zh-CN', 'sandbox.gitCredHost'),
  ], [
    '自主防护（推荐）', '仅审计', '严格模式',
    '自动', 'macOS Seatbelt',
    '关闭（推荐）', '开启',
    '工作区可写（推荐）', '严格工作区隔离',
    '完全屏蔽（最严格）', 'SSH 代理签名（推荐）', '宿主 Git / GH CLI',
  ])
  const helpExpectations = [
    ['settings.guardrailAutonomousHelp', /redact secrets/i, /脱敏密钥/],
    ['settings.guardrailAuditHelp', /Trace.*without blocking or steering/i, /Trace.*不拦截也不纠偏/],
    ['settings.guardrailStrictHelp', /external secret exfiltration/i, /外部密钥外泄/],
    ['sandbox.backendAutoHelp', /fail closed/i, /fail-closed/],
    ['sandbox.backendMacOsHelp', /sandbox-exec/i, /sandbox-exec/],
    ['sandbox.networkOffHelp', /outbound and inbound.*loopback/i, /出站与入站.*环回/],
    ['sandbox.networkOnHelp', /Allow network access/i, /允许访问网络/],
    ['sandbox.fsWorkspaceWriteHelp', /active workspace.*credentials.*sibling workspaces/i, /当前工作区.*宿主凭据.*其他工作区/],
    ['sandbox.fsWorkspaceStrictHelp', /\$HOME.*\/tmp/i, /\$HOME.*\/tmp/],
    ['sandbox.gitCredOffHelp', /no Git or SSH credentials/i, /任何 Git 或 SSH 凭据/],
    ['sandbox.gitCredSshAgentHelp', /private keys.*non-secret SSH metadata/i, /不暴露私钥.*非敏感 SSH 元数据/],
    ['sandbox.gitCredHostHelp', /\.ssh.*gh/i, /\.ssh.*gh/],
  ]
  for (const [key, englishPattern, chinesePattern] of helpExpectations) {
    assert.match(translate('en', key), englishPattern, key)
    assert.match(translate('zh-CN', key), chinesePattern, key)
  }
})

test('Plugins resource headings use Available/可用 and Discover/发现 prefixes in both locales (#137)', () => {
  assert.deepEqual([
    translate('en', 'extensions.heading'),
    translate('en', 'skills.availableHeading'),
    translate('en', 'mcp.availableHeading'),
    translate('en', 'commands.availableHeading'),
  ], ['Available extensions', 'Available skills', 'Available MCP servers', 'Available commands'])
  assert.deepEqual([
    translate('en', 'registry.discoverExtensions'),
    translate('en', 'skills.discoverHeading'),
    translate('en', 'registry.discoverMcp'),
    translate('en', 'registry.discoverCommands'),
  ], ['Discover extensions', 'Discover skills', 'Discover MCP servers', 'Discover commands'])
  assert.deepEqual([
    translate('zh-CN', 'extensions.heading'),
    translate('zh-CN', 'skills.availableHeading'),
    translate('zh-CN', 'mcp.availableHeading'),
    translate('zh-CN', 'commands.availableHeading'),
  ], ['可用扩展', '可用技能', '可用 MCP 服务器', '可用命令'])
  assert.deepEqual([
    translate('zh-CN', 'registry.discoverExtensions'),
    translate('zh-CN', 'skills.discoverHeading'),
    translate('zh-CN', 'registry.discoverMcp'),
    translate('zh-CN', 'registry.discoverCommands'),
  ], ['发现扩展', '发现技能', '发现 MCP 服务器', '发现命令'])
  // Top-level Plugins tabs keep their concise labels.
  assert.deepEqual([
    translate('en', 'plugins.tabExtensions'),
    translate('en', 'plugins.tabSkills'),
    translate('en', 'plugins.tabMcp'),
    translate('en', 'plugins.tabCommands'),
  ], ['Extensions', 'Skills', 'MCP servers', 'Commands'])
  assert.deepEqual([
    translate('zh-CN', 'plugins.tabExtensions'),
    translate('zh-CN', 'plugins.tabSkills'),
    translate('zh-CN', 'plugins.tabMcp'),
    translate('zh-CN', 'plugins.tabCommands'),
  ], ['扩展', '技能', 'MCP 服务器', '命令'])
})

test('translate interpolates, pluralizes, formats numbers/dates/currency, and falls back to English', () => {
  assert.equal(translate('en', 'sidebar.chatsRunning', { count: 1 }), '1 chat running')
  assert.equal(translate('en', 'sidebar.chatsRunning', { count: 3 }), '3 chats running')
  assert.equal(translate('zh-CN', 'sidebar.chatsRunning', { count: 3 }), '3 个对话运行中')
  assert.equal(translate('zh-CN', 'common.cancel'), '取消')
  assert.equal(translate('en', 'common.openFolder'), 'Open Folder')
  assert.equal(translate('zh-CN', 'common.openFolder'), '打开所在文件夹')
  assert.equal(translate('en', 'library.openFolderAria', { title: 'report.md' }), 'Open folder for report.md')
  assert.equal(translate('zh-CN', 'library.openFolderAria', { title: 'report.md' }), '打开 report.md 所在文件夹')
  assert.equal(translate('en', 'automations.editTaskAria', { name: 'Task' }), 'Edit scheduled task: Task')
  assert.equal(translate('zh-CN', 'automations.editTaskAria', { name: '任务' }), '编辑定时任务：任务')
  assert.equal(translate('en', 'run.reason.profile-unavailable'), 'The selected agent was unavailable.')
  assert.equal(translate('zh-CN', 'automations.profilesLoadFailed'), '无法加载智能体列表，请关闭弹窗后重试。')
  // Unknown locale safely falls back to English
  assert.equal(translate(/** @type {any} */ ('fr'), 'common.cancel'), 'Cancel')

  assert.equal(formatNumberForLocale('en', 12345.6), '12,345.6')
  assert.equal(formatCurrencyForLocale('en', 12.5, 'USD'), '$12.50')
  assert.match(formatCurrencyForLocale('zh-CN', 12.5, 'CNY'), /¥12\.50|￥12\.50/)
  const sampleDate = new Date('2026-12-15T10:30:00Z')
  assert.ok(formatDateTimeForLocale('en', sampleDate, { dateStyle: 'medium' }).includes('2026'))
  assert.ok(formatDateTimeForLocale('zh-CN', sampleDate, { dateStyle: 'medium' }).includes('2026年'))
})

test('reply timestamps show 24-hour time today and localized date plus 24-hour time on other local days (#129)', () => {
  const now = new Date(2026, 11, 21, 0, 0, 1)
  const today = new Date(2026, 11, 21, 9, 5)
  const yesterday = new Date(2026, 11, 20, 22, 39)
  const crossMonth = new Date(2026, 10, 30, 23, 59)
  const crossYear = new Date(2025, 11, 31, 0, 0)

  for (const locale of ['en', 'zh-CN']) {
    assert.equal(formatReplyTimestampForLocale(locale, today, now), '09:05')
    assert.equal(formatReplyTimestampForLocale(locale, new Date(2026, 11, 21, 22, 39), now), '22:39')
  }
  assert.equal(formatReplyTimestampForLocale('en', yesterday, now), 'Dec 20, 2026 22:39')
  assert.equal(formatReplyTimestampForLocale('zh-CN', yesterday, now), '2026年12月20日 22:39')
  assert.equal(formatReplyTimestampForLocale('en', crossMonth, new Date(2026, 11, 1, 8, 0)), 'Nov 30, 2026 23:59')
  assert.equal(formatReplyTimestampForLocale('zh-CN', crossYear, now), '2025年12月31日 00:00')

  const beforeMidnight = new Date(2026, 11, 20, 23, 59, 59)
  const afterMidnight = new Date(2026, 11, 21, 0, 0)
  assert.equal(formatReplyTimestampForLocale('en', beforeMidnight, beforeMidnight), '23:59')
  assert.equal(formatReplyTimestampForLocale('en', beforeMidnight, afterMidnight), 'Dec 20, 2026 23:59')
  for (const value of ['en', 'zh-CN'].map(locale => formatReplyTimestampForLocale(locale, yesterday, now))) {
    assert.doesNotMatch(value, /AM|PM|\bat\b/i)
  }
})

test('Chrome sidebar color mode quick switch syncs with Settings, reflects system scheme, and persists (#101)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    browser = await chromium.launch({ executablePath })
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' })
    const page = await context.newPage()
    await page.goto(host.url)

    const group = page.locator('.sidebar-color-modes')
    const lightBtn = group.locator('button[data-mode="light"]')
    const darkBtn = group.locator('button[data-mode="dark"]')
    const systemBtn = group.locator('button[data-mode="system"]')

    // Default is System, tooltip reflects actual light system scheme
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'system')
    assert.equal(await systemBtn.getAttribute('aria-pressed'), 'true')
    assert.match(await systemBtn.getAttribute('title') ?? '', /System \(Light\).*current/i)

    // Emulate OS dark mode change and verify System tooltip reflects Dark live
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.locator('.sidebar-color-modes[data-system-resolved="dark"]').waitFor()
    assert.match(await systemBtn.getAttribute('title') ?? '', /System \(Dark\).*current/i)

    // Switch Light -> Dark -> System directly from sidebar and check contrast + persistence
    await lightBtn.click()
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'light')
    assert.equal(await lightBtn.getAttribute('aria-pressed'), 'true')
    const lightContrast = await lightBtn.evaluate(async el => {
      await Promise.allSettled(el.getAnimations().map(animation => animation.finished))
      const style = getComputedStyle(el)
      return { fg: style.color, bg: style.backgroundColor }
    })
    assert.ok(contrastRatio(lightContrast.fg, lightContrast.bg) >= 4.5, 'active light mode icon contrast too low')

    // Keyboard activation for Dark mode
    await darkBtn.focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark')
    assert.equal(await darkBtn.getAttribute('aria-pressed'), 'true')
    const settingsLink = await page.locator('.sidebar-settings-link').boundingBox()
    const colorModes = await group.boundingBox()
    assert.ok(settingsLink && colorModes)
    assert.ok(settingsLink.x + settingsLink.width <= colorModes.x, 'Settings and color mode controls should sit side by side')
    assert.ok(Math.abs(settingsLink.y + settingsLink.height / 2 - colorModes.y - colorModes.height / 2) <= 1,
      'Settings and color mode controls should be vertically aligned')
    const darkContrast = await darkBtn.evaluate(async el => {
      await Promise.allSettled(el.getAnimations().map(animation => animation.finished))
      const style = getComputedStyle(el)
      return { fg: style.color, bg: style.backgroundColor }
    })
    assert.ok(contrastRatio(darkContrast.fg, darkContrast.bg) >= 4.5, 'active dark mode icon contrast too low')

    // Persistence after reload
    await page.reload()
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark')
    assert.equal(await darkBtn.getAttribute('aria-pressed'), 'true')

    // Bidirectional sync with Settings -> Appearance without overwriting theme/font sizes
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    assert.equal(await settings.getByRole('button', { name: 'Dark', exact: true }).getAttribute('aria-pressed'), 'true')

    await chooseOption(settings.getByRole('combobox', { name: 'Theme', exact: true }), 'pinterest')
    await settings.getByRole('button', { name: 'Light', exact: true }).click()
    await settings.getByRole('button', { name: 'Close dialog' }).click()

    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'light')
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'pinterest')
    assert.equal(await lightBtn.getAttribute('aria-pressed'), 'true')

    // Switch back to System from sidebar and ensure palette is preserved
    await systemBtn.click()
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'system')
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'pinterest')

    // Narrow viewport (390px) drawer: Settings button must not be squeezed or overflow
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Open navigation' }).click()
    const footerBox = await page.evaluate(() => {
      const footer = document.querySelector('.sidebar-footer')
      const settingsBtn = document.querySelector('.sidebar-settings-link')
      const switcher = document.querySelector('.sidebar-color-modes')
      if (!footer || !settingsBtn || !switcher) return null
      const f = footer.getBoundingClientRect()
      const s = settingsBtn.getBoundingClientRect()
      const c = switcher.getBoundingClientRect()
      return {
        overflow: footer.scrollWidth > footer.clientWidth + 1,
        settingsWidth: s.width,
        switcherWidth: c.width,
        noOverlap: s.right <= c.left + 1,
        sameRow: Math.abs(s.top - c.top) < 12,
        fitsFooter: c.right <= f.right + 1,
      }
    })
    assert.ok(footerBox, 'sidebar footer elements missing')
    assert.equal(footerBox.overflow, false, 'sidebar footer overflows horizontally')
    assert.ok(footerBox.settingsWidth >= 90, `Settings button squeezed to ${footerBox.settingsWidth}px`)
    assert.equal(footerBox.noOverlap, true, 'Settings button overlaps color mode switcher')
    assert.equal(footerBox.sameRow, true, 'Settings button and color mode switcher wrapped onto two lines')
    assert.equal(footerBox.fitsFooter, true, 'color mode switcher clipped by footer')
  } finally {
    await browser?.close()
    await temporary.close()
  }
})

test('Chrome switches i18n between English (default) and Simplified Chinese with persistence and layout safety (#102)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url)

    // Default is English
    assert.equal(await page.locator('html').getAttribute('lang'), 'en')
    assert.equal(await page.locator('.welcome').textContent(), 'What shall we work on?')
    assert.equal(await page.title(), 'Omatelier')
    assert.equal(await page.locator('.brand').innerText(), 'Omatelier')
    for (const selector of ['.brand img', '.welcome img']) {
      assert.equal(await page.locator(selector).evaluate(async image => {
        await image.decode()
        return image.naturalWidth
      }), 64)
    }
    assert.deepEqual(await page.locator('link[rel="icon"]').evaluateAll(links => Promise.all(links.map(async link => {
      const icon = new Image()
      icon.src = link.href
      await icon.decode()
      return [icon.naturalWidth, icon.naturalHeight]
    }))), [[16, 16], [32, 32], [64, 64]])
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settingsEn = page.getByRole('dialog', { name: 'Settings' })
    await settingsEn.getByRole('button', { name: 'General', exact: true }).click()

    // Set non-default appearance first to verify language change does NOT reset appearance
    await settingsEn.getByRole('button', { name: 'Dark', exact: true }).click()
    await chooseOption(settingsEn.getByRole('combobox', { name: 'Theme', exact: true }), 'apple')

    // Switch language to 简体中文 — updates immediately without reload
    await chooseOption(settingsEn.getByRole('combobox', { name: 'Language', exact: true }), 'zh-CN')
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN')
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark')
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'apple')

    const settingsZh = page.getByRole('dialog', { name: '设置' })
    await settingsZh.waitFor()
    assert.equal(await settingsZh.getByRole('heading', { name: '外观' }).isVisible(), true)

    // Check every Settings section in Chinese
    for (const [sectionLabel, expectedHeading] of [
      ['对话', '消息投递'],
      ['模型', '模型'],
      ['技能', '技能发现'],
      ['记忆', '本地记忆存储'],
    ]) {
      await settingsZh.getByRole('button', { name: sectionLabel, exact: true }).click()
      await settingsZh.getByRole('heading', { name: expectedHeading }).waitFor()
    }

    await settingsZh.getByRole('button', { name: '关闭对话框' }).click()

    // Verify persistence after reload
    await page.reload()
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN')
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark')
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'apple')
    assert.equal(await page.locator('.welcome').textContent(), '今天想做点什么？')

    // Visit primary pages in Chinese and check headings + absence of raw keys
    const navChecks = [
      ['智能体', '智能体'],
      ['团队协作', '团队编排'],
      ['文件库', '对话文件'],
      ['插件', '可用扩展'],
      ['定时任务', '定时任务'],
    ]
    for (const [navLabel, headingText] of navChecks) {
      await page.getByRole('navigation', { name: '功能导航' }).getByRole('button', { name: navLabel, exact: true }).click()
      await page.getByRole('heading', { name: headingText, level: 2 }).waitFor()
      const bodyText = await page.locator('body').innerText()
      assert.doesNotMatch(bodyText, /\b(?:common|nav|sidebar|settings|profiles|teams|plugins|mcp|skills|commands|memory|trace|evals)\.[a-zA-Z]+\b/)
    }

    // Check Evaluations page, tabs, and dialogs in Chinese
    await page.getByRole('navigation', { name: '功能导航' }).getByRole('button', { name: '评测', exact: true }).click()
    await page.getByRole('tab', { name: '数据集（0）', exact: true }).waitFor()
    await page.getByRole('tab', { name: '运行记录（0）', exact: true }).waitFor()
    await page.getByRole('tab', { name: '对比', exact: true }).waitFor()
    await page.getByRole('tab', { name: '评分器', exact: true }).waitFor()

    // Open key Evaluations dialogs and verify Chinese headings/labels + no raw keys
    await page.getByRole('button', { name: '新建数据集', exact: true }).click()
    const newDatasetDialog = page.getByRole('dialog', { name: '新建评测数据集' })
    await newDatasetDialog.waitFor()
    assert.doesNotMatch(await newDatasetDialog.innerText(), /\bevals\.[a-zA-Z]+\b/)
    await newDatasetDialog.getByRole('button', { name: '关闭对话框' }).click()

    await page.getByRole('button', { name: 'HuggingFace Hub', exact: true }).click()
    const hfDialog = page.getByRole('dialog', { name: '从 HuggingFace Datasets Hub 导入' })
    await hfDialog.waitFor()
    assert.doesNotMatch(await hfDialog.innerText(), /\bevals\.[a-zA-Z]+\b/)
    await hfDialog.getByRole('button', { name: '关闭对话框' }).click()

    await page.getByRole('button', { name: '评测设置', exact: true }).click()
    const evalSettingsDialog = page.getByRole('dialog', { name: '评测设置' })
    await evalSettingsDialog.waitFor()
    assert.doesNotMatch(await evalSettingsDialog.innerText(), /\bevals\.[a-zA-Z]+\b/)
    await evalSettingsDialog.getByRole('button', { name: '关闭对话框' }).click()

    await page.getByRole('tab', { name: '评分器', exact: true }).click()
    await page.getByRole('button', { name: '新建评分器预设', exact: true }).click()
    const presetDialog = page.getByRole('dialog', { name: '新建可复用评分器预设' })
    await presetDialog.waitFor()
    assert.doesNotMatch(await presetDialog.innerText(), /\bevals\.[a-zA-Z]+\b/)
    await presetDialog.getByRole('button', { name: '关闭对话框' }).click()

    // Check Plugin tabs in Chinese: concise outer tabs and Available/Discover headings on all four pages
    await page.getByRole('navigation', { name: '功能导航' }).getByRole('button', { name: '插件', exact: true }).click()
    const zhPluginTabs = page.getByRole('tablist', { name: '插件分区' })
    assert.deepEqual(await zhPluginTabs.getByRole('tab').allTextContents(), ['扩展', '技能', 'MCP 服务器', '命令'])
    for (const [tabLabel, installedHeading, discoverHeading] of [
      ['扩展', '可用扩展', '发现扩展'],
      ['技能', '可用技能', '发现技能'],
      ['MCP 服务器', '可用 MCP 服务器', '发现 MCP 服务器'],
      ['命令', '可用命令', '发现命令'],
    ]) {
      await zhPluginTabs.getByRole('tab', { name: tabLabel, exact: true }).click()
      const panel = page.getByRole('tabpanel', { name: tabLabel })
      await panel.getByRole('heading', { name: installedHeading, exact: true }).waitFor()
      await panel.getByRole('tab', { name: '发现', exact: true }).click()
      await panel.getByRole('heading', { name: discoverHeading, exact: true }).waitFor()
      await panel.getByRole('tab', { name: '已安装', exact: true }).click()
      await panel.getByRole('heading', { name: installedHeading, exact: true }).waitFor()
    }

    // Verify 390px narrow layout in Chinese has no horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)

    // Switch back to English and verify full restoration
    await page.getByRole('button', { name: '打开导航' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    const settingsBack = page.getByRole('dialog', { name: '设置' })
    await settingsBack.getByRole('button', { name: '通用', exact: true }).click()
    await chooseOption(settingsBack.getByRole('combobox', { name: '语言', exact: true }), 'en')
    assert.equal(await page.locator('html').getAttribute('lang'), 'en')
    const settingsRestored = page.getByRole('dialog', { name: 'Settings' })
    await settingsRestored.waitFor()
    await settingsRestored.getByRole('button', { name: 'Close dialog' }).click()
    const enPluginTabs = page.getByRole('tablist', { name: 'Plugin sections' })
    assert.deepEqual(await enPluginTabs.getByRole('tab').allTextContents(), ['Extensions', 'Skills', 'MCP servers', 'Commands'])
    for (const [tabLabel, installedHeading, discoverHeading] of [
      ['Extensions', 'Available extensions', 'Discover extensions'],
      ['Skills', 'Available skills', 'Discover skills'],
      ['MCP servers', 'Available MCP servers', 'Discover MCP servers'],
      ['Commands', 'Available commands', 'Discover commands'],
    ]) {
      await enPluginTabs.getByRole('tab', { name: tabLabel, exact: true }).click()
      const panel = page.getByRole('tabpanel', { name: tabLabel })
      await panel.getByRole('heading', { name: installedHeading, exact: true }).waitFor()
      await panel.getByRole('tab', { name: 'Discover', exact: true }).click()
      await panel.getByRole('heading', { name: discoverHeading, exact: true }).waitFor()
      await panel.getByRole('tab', { name: 'Installed', exact: true }).click()
      await panel.getByRole('heading', { name: installedHeading, exact: true }).waitFor()
    }
    await page.getByRole('button', { name: 'Back to chat' }).click()
    assert.equal(await page.locator('.welcome').textContent(), 'What shall we work on?')
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
