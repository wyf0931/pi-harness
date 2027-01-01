import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { en } from '../apps/web/src/i18n/en.ts'
import { zhCN } from '../apps/web/src/i18n/zh-CN.ts'
import { PROFILE_TOOL_LABEL_KEYS, profileToolLabel } from '../apps/web/src/profile-tools.ts'
import { PROFILE_TOOLS } from '../packages/protocol/index.ts'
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

test('every built-in Profile tool has explicit English and zh-CN i18n labels (#214)', () => {
  assert.deepEqual(Object.keys(PROFILE_TOOL_LABEL_KEYS).sort(), [...PROFILE_TOOLS].sort())
  for (const tool of PROFILE_TOOLS) {
    const key = PROFILE_TOOL_LABEL_KEYS[tool]
    assert.ok(key in en, `missing English i18n key ${key} for tool ${tool}`)
    assert.ok(key in zhCN, `missing zh-CN i18n key ${key} for tool ${tool}`)
    const enLabel = profileToolLabel(tool, 'en')
    const zhLabel = profileToolLabel(tool, 'zh-CN')
    assert.ok(enLabel.trim().length > 0, `empty English label for tool ${tool}`)
    assert.ok(zhLabel.trim().length > 0, `empty zh-CN label for tool ${tool}`)
    assert.notEqual(enLabel, tool, `English label must not fall back to raw ID for ${tool}`)
    assert.notEqual(zhLabel, tool, `zh-CN label must not fall back to raw ID for ${tool}`)
    assert.doesNotMatch(enLabel, /^[a-z]+_[a-z_]+$/, `raw snake_case ID leaked in English label for ${tool}: ${enLabel}`)
    assert.doesNotMatch(zhLabel, /^[a-z]+_[a-z_]+$/, `raw snake_case ID leaked in zh-CN label for ${tool}: ${zhLabel}`)
  }
  assert.equal(profileToolLabel('delegate_agent', 'zh-CN'), '委派智能体')
  assert.equal(profileToolLabel('delegate_agent', 'en'), 'Delegate agent')
})

test('user-facing UI strings unify brand to Omatelier and terminology to Agent', () => {
  assert.equal(translate('en', 'chat.composerPlaceholder'), 'Message Omatelier…')
  assert.equal(translate('zh-CN', 'chat.composerPlaceholder'), '向 Omatelier 发消息…')
  assert.equal(translate('en', 'chat.piWorking'), 'Omatelier is working')
  assert.equal(translate('zh-CN', 'chat.piWorking'), 'Omatelier 正在处理')
  assert.equal(translate('en', 'settings.enterWhileRunning'), 'Enter while Omatelier is running')
  assert.equal(translate('zh-CN', 'settings.enterWhileRunning'), 'Omatelier 运行中按 Enter')
  assert.match(translate('en', 'chat.attachFilesTitle'), /Omatelier can read text excerpts/)
  assert.match(translate('zh-CN', 'chat.attachFilesTitle'), /Omatelier 可读取文本摘要/)
  assert.doesNotMatch(translate('en', 'chat.attachFilesTitle'), /\bPi\b/)
  assert.doesNotMatch(translate('zh-CN', 'chat.attachFilesTitle'), /\bPi\b/)

  // No English user-facing display string should leak "profile" / "profiles" (excluding {profile} interpolation tokens).
  const leakedProfiles = Object.entries(en)
    .filter(([, value]) => /\bprofiles?\b/i.test(value.replace(/\{\w+\}/g, '')))
    .map(([key]) => key)
  assert.deepEqual(leakedProfiles, [])

  // Diagnostic prompts are localized, strictly scoped, and free of hardcoded personal meta-workflow jargon.
  const enPrompt = translate('en', 'trace.diagnosePrompt', { sessionId: '1042' })
  const zhPrompt = translate('zh-CN', 'trace.diagnosePromptWithRun', { sessionId: '1042', runId: 'run-7' })
  assert.ok(enPrompt.includes('session #1042'))
  assert.ok(enPrompt.includes('inspect_session_trace({ sessionId: 1042 })'))
  assert.ok(enPrompt.includes('sessionIds: [1042]'))
  assert.doesNotMatch(enPrompt, /A-class|B-class|GitHub issue/i)
  assert.ok(zhPrompt.includes('会话 #1042'))
  assert.ok(zhPrompt.includes('run-7'))
  assert.ok(zhPrompt.includes('inspect_session_trace({ sessionId: 1042 })'))
  assert.ok(zhPrompt.includes('sessionIds: [1042]'))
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

test('Settings keep concise labels and move supplemental details into field help (#162)', () => {
  assert.deepEqual([
    translate('en', 'settings.developerTools'),
    translate('en', 'settings.showChatTrace'),
    translate('en', 'settings.defaultWorkspace'),
    translate('en', 'settings.defaultWorkspaceHint'),
    translate('en', 'settings.modelRetries'),
    translate('en', 'settings.toolRoundLimits'),
    translate('en', 'settings.guardrails'),
    translate('en', 'settings.otlpTitle'),
    translate('en', 'settings.otlpAuthHeader'),
    translate('en', 'settings.otlpConfiguredPlaceholder'),
    translate('en', 'sandbox.description'),
    translate('en', 'sandbox.extraReadLabel'),
    translate('en', 'sandbox.extraWriteLabel'),
    translate('en', 'sandbox.sanitizeEnvLabel'),
  ], [
    'Harness Lab',
    'Enable Harness Lab',
    'Default workspace',
    'New chats use this folder unless you select a project workspace.',
    'Model retries',
    'Tool round limits',
    'Guardrails',
    'OpenTelemetry (OTLP) export',
    'Authorization header',
    'Configured (leave blank to keep)',
    'OS-level isolation for built-in shell and file tools.',
    'Extra readable paths',
    'Extra writable paths',
    'Strip secret environment variables',
  ])
  assert.deepEqual([
    translate('zh-CN', 'settings.developerTools'),
    translate('zh-CN', 'settings.showChatTrace'),
    translate('zh-CN', 'settings.defaultWorkspace'),
    translate('zh-CN', 'settings.defaultWorkspaceHint'),
    translate('zh-CN', 'settings.modelRetries'),
    translate('zh-CN', 'settings.toolRoundLimits'),
    translate('zh-CN', 'settings.guardrails'),
    translate('zh-CN', 'settings.otlpTitle'),
    translate('zh-CN', 'settings.otlpAuthHeader'),
    translate('zh-CN', 'settings.otlpConfiguredPlaceholder'),
    translate('zh-CN', 'sandbox.description'),
    translate('zh-CN', 'sandbox.extraReadLabel'),
    translate('zh-CN', 'sandbox.extraWriteLabel'),
    translate('zh-CN', 'sandbox.sanitizeEnvLabel'),
  ], [
    'Harness 实验室',
    '开启 Harness 实验室',
    '默认工作区',
    '未选择项目工作区时，新对话将默认使用此目录。',
    '模型重试',
    '工具轮次限制',
    '安全护栏',
    'OpenTelemetry (OTLP) 导出',
    'Authorization 请求头',
    '已配置（留空保持原值）',
    '在操作系统层隔离内置 Shell 与文件工具。',
    '额外可读路径',
    '额外可写路径',
    '剥离敏感环境变量',
  ])
  const helpExpectations = [
    ['settings.developerToolsHint', /Evaluations.*Save to eval.*chat Trace.*Session stats.*Git worktree.*OpenTelemetry.*Studio mode/i, /评测.*存入评测.*追踪.*会话统计.*Git worktree.*OpenTelemetry.*工作室模式/],
    ['settings.toolRoundLimitsHint', /one batch of tool calls.*Leave blank for no limit.*Team.*member and leader/i, /一批工具调用.*留空表示不限制.*Team.*成员和负责人/],
    ['settings.modelRetriesHint', /transient provider errors.*rate limits.*5xx.*timeouts.*dropped streams.*exponential backoff.*Quota, billing, and auth.*fail immediately/i, /瞬时服务商错误.*限流.*5xx.*超时.*流中断.*指数退避.*配额.*计费.*鉴权.*立即失败/],
    ['settings.guardrailsHint', /catastrophic host commands.*credential leaks.*doom loops.*Trace/i, /破坏性主机命令.*凭据泄露.*死循环.*Trace/],
    ['settings.otlpHint', /redacted.*OTLP\/HTTP collector.*Langfuse.*Arize Phoenix.*Jaeger.*Disabled by default.*never block chats/i, /脱敏.*OTLP\/HTTP 收集器.*Langfuse.*Arize Phoenix.*Jaeger.*默认关闭.*不会阻塞对话/],
    ['settings.otlpAuthHeaderHelp', /Optional.*Write-only.*never displayed again/i, /可选.*仅写入.*不会再次回显/],
    ['sandbox.overviewHelp', /bash, read, write, edit, ls, find, grep.*Guardrails.*fail closed.*host execution/i, /bash、read、write、edit、ls、find、grep.*护栏.*fail-closed.*宿主执行/],
    ['sandbox.scopeNote', /built-in tools.*child processes.*LLM API requests.*Host storage.*MCP servers.*Pi Extensions/i, /内置文件工具.*子进程.*LLM API 请求.*宿主存储.*MCP 服务器.*Pi 扩展/],
    ['sandbox.extraReadHelp', /One absolute path or ~\/ path per line.*outside the workspace boundary.*read/i, /每行一个绝对路径或 ~\/ 路径.*工作区边界之外.*读取/],
    ['sandbox.extraWriteHelp', /One absolute path or ~\/ path per line.*directories.*write.*also readable/i, /每行一个绝对路径或 ~\/ 路径.*写入.*同时可读/],
    ['sandbox.sanitizeEnvHelp', /API keys.*secret environment variables.*sandboxed shell commands/i, /沙箱 Shell 命令.*API Key.*敏感环境变量/],
    ['sandbox.overridesHint', /Active exceptions.*Precedence.*Global.*Workspace.*Agent/i, /偏离全局默认.*优先级.*全局.*工作区.*智能体/],
    ['sandbox.workspaceSectionHint', /Override OS sandbox policy.*workspace.*Inherit.*Settings → Sandbox/i, /为此工作区覆盖操作系统沙箱策略.*继承默认.*设置 → 沙箱/],
    ['sandbox.profileSectionHint', /Override OS sandbox policy.*agent.*Teams.*delegated subagents.*precedence/i, /智能体.*覆盖操作系统沙箱策略.*团队成员.*委派子代理.*优先级/],
    ['shortcuts.hint', /Select a shortcut.*stored in this browser.*fixed actions cannot be edited/i, /点击快捷键.*保存在当前浏览器.*固定动作不可编辑/],
    ['memory.backendHint', /private Markdown files.*SQLite FTS5.*per agent/i, /私有 Markdown 文件.*SQLite FTS5.*按智能体/],
  ]
  for (const [key, englishPattern, chinesePattern] of helpExpectations) {
    assert.match(translate('en', key), englishPattern, key)
    assert.match(translate('zh-CN', key), chinesePattern, key)
  }
  for (const key of [
    'settings.developerToolsHelpAria', 'settings.toolRoundLimitsHelpAria', 'settings.modelRetriesHelpAria',
    'settings.guardrailsHelpAria', 'settings.otlpHelpAria', 'settings.otlpAuthHeaderHelpAria',
    'sandbox.overviewHelpAria', 'sandbox.extraReadHelpAria', 'sandbox.extraWriteHelpAria',
    'sandbox.sanitizeEnvHelpAria', 'sandbox.overridesHelpAria', 'sandbox.workspaceSectionHelpAria',
    'sandbox.profileSectionHelpAria', 'shortcuts.helpAria', 'memory.backendHelpAria',
    'models.stageHelpAria', 'models.auxHelpAria',
  ]) {
    assert.ok(translate('en', key).trim().length > 0, key)
    assert.ok(translate('zh-CN', key).trim().length > 0, key)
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

    // Verify New Agent Tools tab in Chinese renders localized labels for every built-in tool with raw IDs only in tooltip (#214).
    await page.getByRole('navigation', { name: '功能导航' }).getByRole('button', { name: '智能体', exact: true }).click()
    await page.getByRole('button', { name: '新建智能体' }).click()
    const newAgentEditor = page.locator('section.profile-full-editor')
    await newAgentEditor.waitFor()
    await newAgentEditor.getByRole('tab', { name: '工具', exact: true }).click()
    const zhToolsPanel = newAgentEditor.getByRole('tabpanel', { name: '工具' })
    const zhToolsText = await zhToolsPanel.innerText()
    assert.doesNotMatch(zhToolsText, /\b(?:delegate_agent|ask_user|search_tools|get_agent|create_agent|update_agent|update_team)\b/)
    await zhToolsPanel.getByRole('group', { name: '技能与 MCP', exact: true }).waitFor()
    await newAgentEditor.locator('details.profile-advanced-disclosure > summary').getByText('路由：关 · 记忆：关 · 沙箱：默认', { exact: true }).waitFor()
    const zhOptIn = zhToolsPanel.locator('details.profile-optin-tools')
    await zhOptIn.getByText('高级与扩展工具组', { exact: true }).waitFor()
    await zhOptIn.locator('> summary').click()
    await zhToolsPanel.getByRole('group', { name: '治理与诊断', exact: true }).waitFor()
    for (const tool of PROFILE_TOOLS) {
      const label = profileToolLabel(tool, 'zh-CN')
      const item = zhToolsPanel.locator(`label.profile-tool-item[title="${tool}"]`)
      await item.waitFor()
      assert.equal((await item.innerText()).trim(), label, `zh-CN tool label mismatch for ${tool}`)
    }
    await newAgentEditor.getByRole('button', { name: '取消' }).click()
    await newAgentEditor.waitFor({ state: 'detached' })

    // Enable Harness Lab so Evaluations appears in Sidebar nav, then check Evaluations page, tabs, and dialogs in Chinese
    await page.getByRole('button', { name: '设置', exact: true }).click()
    const enableLabDialog = page.getByRole('dialog', { name: '设置' })
    await enableLabDialog.getByRole('button', { name: '通用', exact: true }).click()
    await enableLabDialog.getByRole('switch', { name: '开启 Harness 实验室' }).click()
    await enableLabDialog.getByRole('button', { name: '关闭对话框' }).click()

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

    // Check Plugin tabs in Chinese: 5 outer tabs (with unified Discover), no duplicate inner Installed/Discover tabs
    await page.getByRole('navigation', { name: '功能导航' }).getByRole('button', { name: '插件', exact: true }).click()
    const zhPluginTabs = page.getByRole('tablist', { name: '插件分区' })
    assert.deepEqual(await zhPluginTabs.getByRole('tab').allTextContents(), ['扩展', '技能', 'MCP 服务器', '命令', '发现'])
    for (const [tabLabel, installedHeading] of [
      ['扩展', '可用扩展'],
      ['技能', '可用技能'],
      ['MCP 服务器', '可用 MCP 服务器'],
      ['命令', '可用命令'],
    ]) {
      await zhPluginTabs.getByRole('tab', { name: tabLabel, exact: true }).click()
      const panel = page.getByRole('tabpanel', { name: tabLabel })
      await panel.getByRole('heading', { name: installedHeading, exact: true }).waitFor()
      assert.equal(await panel.getByRole('tab', { name: '发现', exact: true }).count(), 0)
      assert.equal(await panel.getByRole('button', { name: '浏览发现', exact: true }).count() >= 1, true)
    }
    await zhPluginTabs.getByRole('tab', { name: '发现', exact: true }).click()
    await page.getByRole('tabpanel', { name: '发现' }).getByRole('heading', { name: '发现目录', exact: true }).waitFor()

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
    assert.deepEqual(await enPluginTabs.getByRole('tab').allTextContents(), ['Extensions', 'Skills', 'MCP servers', 'Commands', 'Discover'])
    for (const [tabLabel, installedHeading] of [
      ['Extensions', 'Available extensions'],
      ['Skills', 'Available skills'],
      ['MCP servers', 'Available MCP servers'],
      ['Commands', 'Available commands'],
    ]) {
      await enPluginTabs.getByRole('tab', { name: tabLabel, exact: true }).click()
      const panel = page.getByRole('tabpanel', { name: tabLabel })
      await panel.getByRole('heading', { name: installedHeading, exact: true }).waitFor()
      assert.equal(await panel.getByRole('tab', { name: 'Discover', exact: true }).count(), 0)
      assert.equal(await panel.getByRole('button', { name: 'Browse Discover', exact: true }).count() >= 1, true)
    }
    await enPluginTabs.getByRole('tab', { name: 'Discover', exact: true }).click()
    await page.getByRole('tabpanel', { name: 'Discover' }).getByRole('heading', { name: 'Discover catalog', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Back to chat' }).click()
    assert.equal(await page.locator('.welcome').textContent(), 'What shall we work on?')
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
