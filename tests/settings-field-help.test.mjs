import { strict as assert } from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

const en = {
  settings: 'Settings',
  general: 'General',
  lab: 'Harness Lab',
  conversation: 'Conversation',
  sandbox: 'Sandbox',
  developer: {
    title: 'Harness Lab',
    switchLabel: 'Enable Harness Lab',
    help: 'Harness Lab details',
    includes: ['Evaluations', 'Save to eval', 'chat Trace', 'Session stats', 'Git worktree', 'OpenTelemetry', 'Studio mode'],
  },
  otlp: {
    title: 'OpenTelemetry (OTLP) export',
    help: 'OpenTelemetry export details',
    includes: ['Langfuse', 'Arize Phoenix', 'Jaeger', 'Disabled by default', 'never block chats'],
    authLabel: 'Authorization header',
    authHelp: 'Authorization header details',
    authIncludes: ['Optional', 'Write-only', 'never displayed again'],
  },
  conversationDetails: {
    hidden: ['Retry transient provider errors', 'A round is one batch of tool calls', 'Autonomous guardrails protect against'],
    retries: { help: 'Model retry details', includes: ['transient provider errors', 'rate limits', '5xx', 'timeouts', 'dropped streams', 'exponential backoff', 'Quota, billing, and auth', 'fail immediately'] },
    rounds: { help: 'Tool round limit details', includes: ['one batch of tool calls', 'Leave blank for no limit', 'Team', 'member and leader'] },
    guardrails: { help: 'Guardrails details', includes: ['catastrophic host commands', 'credential leaks', 'doom loops', 'Trace'] },
  },
  sandboxDetails: {
    hidden: ['Isolate built-in shell and file tools', 'Scope: isolates built-in tools', 'Precedence: Global', 'Strip API keys and secret environment variables', 'one absolute or ~/ path per line'],
    overview: { heading: 'OS sandbox', help: 'OS sandbox details', includes: ['bash, read, write, edit, ls, find, grep', 'Guardrails', 'fail closed', 'host execution', 'LLM API requests', 'Host storage', 'MCP servers', 'Pi Extensions'] },
    extraRead: { label: 'Extra readable paths', help: 'Extra readable paths details', includes: ['One absolute path', '~/ path per line', 'outside the workspace boundary', 'read'] },
    extraWrite: { label: 'Extra writable paths', help: 'Extra writable paths details', includes: ['One absolute path', '~/ path per line', 'write', 'also readable'] },
    sanitize: { label: 'Strip secret environment variables', help: 'Environment sanitization details', includes: ['API keys', 'secret environment variables', 'sandboxed shell commands'] },
    overrides: { heading: 'Overrides (0)', help: 'Sandbox override details', includes: ['Active exceptions', 'Precedence', 'Global → Workspace → Agent'] },
  },
  guardrail: {
    label: 'Guardrail mode',
    trigger: 'Autonomous (recommended)',
    options: ['Autonomous (recommended)', 'Audit only', 'Strict'],
    help: 'Guardrail mode explanations',
    includes: ['Autonomous (recommended)', 'Redact secrets', 'steer doomed loops', 'Audit only', 'without blocking or steering', 'Strict', 'external secret exfiltration'],
  },
  fields: [
    {
      label: 'Sandbox backend',
      trigger: 'Auto',
      options: ['Auto', 'macOS Seatbelt'],
      help: 'Sandbox backend explanations',
      includes: ['Auto', 'macOS Seatbelt', 'fail closed', 'sandbox-exec'],
    },
    {
      label: 'Network access',
      trigger: 'Off (recommended)',
      options: ['Off (recommended)', 'On'],
      help: 'Network access explanations',
      includes: ['Off (recommended)', 'outbound and inbound', 'loopback', 'On', 'Allow network access'],
    },
    {
      label: 'Filesystem boundary',
      trigger: 'Workspace write (recommended)',
      options: ['Workspace write (recommended)', 'Workspace strict'],
      help: 'Filesystem boundary explanations',
      includes: ['Workspace write (recommended)', 'active workspace', 'Host credentials', 'sibling workspaces', 'Workspace strict', '$HOME', 'host /tmp'],
    },
    {
      label: 'Git / SSH credentials',
      trigger: 'Blocked (strictest)',
      options: ['Blocked (strictest)', 'SSH agent (recommended)', 'Host Git / GH CLI'],
      help: 'Git and SSH credential explanations',
      includes: ['Blocked (strictest)', 'No Git or SSH credentials', 'SSH agent (recommended)', 'private keys', 'non-secret SSH metadata', 'Host Git / GH CLI', '~/.ssh', 'gh'],
    },
  ],
}

const zh = {
  settings: '设置',
  general: '通用',
  lab: 'Harness 实验室',
  conversation: '对话',
  sandbox: '沙箱',
  developer: {
    title: 'Harness 实验室',
    switchLabel: '开启 Harness 实验室',
    help: 'Harness 实验室说明',
    includes: ['评测', '存入评测', '追踪', '会话统计', 'Git worktree', 'OpenTelemetry', '工作室模式'],
  },
  otlp: {
    title: 'OpenTelemetry (OTLP) 导出',
    help: 'OpenTelemetry 导出说明',
    includes: ['Langfuse', 'Arize Phoenix', 'Jaeger', '默认关闭', '不会阻塞对话'],
    authLabel: 'Authorization 请求头',
    authHelp: 'Authorization 请求头说明',
    authIncludes: ['可选', '仅写入', '不会再次回显'],
  },
  conversationDetails: {
    hidden: ['针对瞬时服务商错误', '一轮表示一批工具调用', '自主护栏可防范破坏性主机命令'],
    retries: { help: '模型重试说明', includes: ['瞬时服务商错误', '限流', '5xx', '超时', '流中断', '指数退避', '配额', '计费', '鉴权', '立即失败'] },
    rounds: { help: '工具轮次限制说明', includes: ['一批工具调用', '留空表示不限制', 'Team', '成员和负责人'] },
    guardrails: { help: '安全护栏说明', includes: ['破坏性主机命令', '凭据泄露', '死循环', 'Trace'] },
  },
  sandboxDetails: {
    hidden: ['在操作系统内核层隔离内置', '隔离范围：', '生效优先级：', '从沙箱 Shell 命令环境中剥离 API Key', '每行一个绝对路径或 ~/ 路径）'],
    overview: { heading: '操作系统沙箱', help: '操作系统沙箱说明', includes: ['bash、read、write、edit、ls、find、grep', '护栏', 'fail-closed', '宿主执行', 'LLM API 请求', '宿主存储', 'MCP 服务器', 'Pi 扩展'] },
    extraRead: { label: '额外可读路径', help: '额外可读路径说明', includes: ['每行一个绝对路径', '~/ 路径', '工作区边界之外', '读取'] },
    extraWrite: { label: '额外可写路径', help: '额外可写路径说明', includes: ['每行一个绝对路径', '~/ 路径', '写入', '同时可读'] },
    sanitize: { label: '剥离敏感环境变量', help: '环境变量脱敏说明', includes: ['API Key', '敏感环境变量', '沙箱 Shell 命令'] },
    overrides: { heading: '例外覆盖（0）', help: '沙箱覆盖说明', includes: ['偏离全局默认', '生效优先级', '全局 → 工作区 → 智能体'] },
  },
  guardrail: {
    label: '护栏模式',
    trigger: '自主防护（推荐）',
    options: ['自主防护（推荐）', '仅审计', '严格模式'],
    help: '护栏模式说明',
    includes: ['自主防护（推荐）', '脱敏密钥', '纠偏死循环', '仅审计', '不拦截也不纠偏', '严格模式', '外部密钥外泄'],
  },
  fields: [
    {
      label: '沙箱后端',
      trigger: '自动',
      options: ['自动', 'macOS Seatbelt'],
      help: '沙箱后端说明',
      includes: ['自动', 'macOS Seatbelt', 'fail-closed', 'sandbox-exec'],
    },
    {
      label: '网络访问',
      trigger: '关闭（推荐）',
      options: ['关闭（推荐）', '开启'],
      help: '网络访问说明',
      includes: ['关闭（推荐）', '出站与入站网络', '本机环回接口', '开启', '允许访问网络'],
    },
    {
      label: '文件系统边界',
      trigger: '工作区可写（推荐）',
      options: ['工作区可写（推荐）', '严格工作区隔离'],
      help: '文件系统边界说明',
      includes: ['工作区可写（推荐）', '当前工作区', '宿主凭据', '其他工作区', '严格工作区隔离', '$HOME', '宿主 /tmp'],
    },
    {
      label: 'Git / SSH 凭据',
      trigger: '完全屏蔽（最严格）',
      options: ['完全屏蔽（最严格）', 'SSH 代理签名（推荐）', '宿主 Git / GH CLI'],
      help: 'Git 与 SSH 凭据说明',
      includes: ['完全屏蔽（最严格）', '任何 Git 或 SSH 凭据', 'SSH 代理签名（推荐）', '不暴露私钥', '非敏感 SSH 元数据', '宿主 Git / GH CLI', '~/.ssh', 'gh'],
    },
  ],
}

async function comboboxText(dialog, name) {
  const combo = dialog.getByRole('combobox', { name, exact: true })
  await combo.waitFor()
  return (await combo.locator('span').first().innerText()).trim()
}

async function optionLabels(dialog, page, name) {
  const combo = dialog.getByRole('combobox', { name, exact: true })
  await combo.click()
  const list = dialog.getByRole('listbox')
  await list.waitFor()
  const labels = (await dialog.getByRole('option').allInnerTexts()).map(text => text.trim())
  await page.keyboard.press('Escape')
  await list.waitFor({ state: 'detached' })
  return labels
}

async function checkHelp(dialog, page, { help, includes }) {
  const button = dialog.getByRole('button', { name: help, exact: true })
  await button.waitFor()
  const tip = dialog.getByRole('tooltip')

  await button.hover()
  await tip.waitFor({ state: 'visible' })
  const text = (await tip.innerText()).replace(/\s+/g, ' ')
  for (const part of includes) assert.ok(text.includes(part), `${help} tooltip should include ${JSON.stringify(part)}: ${text}`)
  const describedBy = await button.getAttribute('aria-describedby')
  assert.ok(describedBy)
  assert.equal(await tip.getAttribute('id'), describedBy)
  await page.mouse.move(1, 1)
  await tip.waitFor({ state: 'hidden' })

  await button.focus()
  await tip.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await tip.waitFor({ state: 'hidden' })
  assert.equal(await dialog.isVisible(), true, 'Escape should close the tooltip without closing Settings')
  assert.equal(await button.getAttribute('aria-describedby'), null)

  await button.click()
  await tip.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await tip.waitFor({ state: 'hidden' })
  assert.equal(await dialog.isVisible(), true, 'Escape should close a clicked tooltip without closing Settings')
  await page.mouse.move(1, 1)
}

async function checkLabelFocus(dialog, label) {
  const field = dialog.getByLabel(label, { exact: true })
  await field.waitFor()
  const id = await field.getAttribute('id')
  assert.ok(id, `${label} control should have an id`)
  await dialog.locator(`label[for="${id}"]`).click()
  assert.equal(await field.evaluate(element => document.activeElement === element), true,
    `${label} label should focus its control`)
  return field
}

async function checkDetails(locale, dialog, page) {
  await dialog.getByRole('button', { name: locale.general, exact: true }).click()
  await dialog.getByRole('button', { name: locale.developer.help, exact: true }).waitFor()
  await checkHelp(dialog, page, locale.developer)
  const generalText = await dialog.locator('.general-settings').innerText()
  assert.ok(generalText.includes(locale.developer.switchLabel), 'Harness Lab switch should use concise label')
  assert.equal(generalText.includes(locale.otlp.title), false, 'General should not contain OTLP export')
  const generalHidden = locale === zh
    ? ['开启进阶工程与评测工具：', '将脱敏后的 Pi Durable Span', 'Authorization 请求头（可选，仅写入）']
    : ['Enable advanced engineering tools:', 'Stream redacted Pi Durable spans', 'Authorization header (optional, write-only)']
  for (const hidden of generalHidden) assert.equal(generalText.includes(hidden), false, `General should hide long copy: ${hidden}`)

  // Enable Harness Lab if not yet enabled so Harness Lab section & Advanced tuning are expanded
  const labSwitch = dialog.getByRole('switch', { name: locale.developer.switchLabel })
  if (!(await labSwitch.isChecked())) await labSwitch.click()
  await dialog.getByRole('button', { name: locale.lab, exact: true }).click()
  await dialog.getByRole('button', { name: locale.otlp.help, exact: true }).waitFor()
  await checkHelp(dialog, page, locale.otlp)
  await checkHelp(dialog, page, { help: locale.otlp.authHelp, includes: locale.otlp.authIncludes })
  assert.ok(await dialog.getByLabel(locale.otlp.authLabel, { exact: true }).count() === 1)

  await dialog.getByRole('button', { name: locale.conversation, exact: true }).click()
  await dialog.getByRole('button', { name: locale.conversationDetails.retries.help, exact: true }).waitFor()
  await checkHelp(dialog, page, locale.conversationDetails.retries)
  await checkHelp(dialog, page, locale.conversationDetails.rounds)
  await checkHelp(dialog, page, locale.conversationDetails.guardrails)
  const conversationText = await dialog.locator('.conversation-settings').innerText()
  for (const hidden of locale.conversationDetails.hidden) {
    assert.equal(conversationText.includes(hidden), false, `Conversation should hide long copy: ${hidden}`)
  }

  await dialog.getByRole('button', { name: locale.sandbox, exact: true }).click()
  await dialog.locator('.sandbox-settings').waitFor()
  await dialog.getByRole('heading', { name: locale.sandboxDetails.overview.heading, exact: true }).waitFor()
  await checkHelp(dialog, page, locale.sandboxDetails.overview)
  await checkHelp(dialog, page, locale.sandboxDetails.extraRead)
  await checkHelp(dialog, page, locale.sandboxDetails.extraWrite)
  await checkHelp(dialog, page, locale.sandboxDetails.sanitize)
  await checkHelp(dialog, page, locale.sandboxDetails.overrides)
  await dialog.getByRole('heading', { name: locale.sandboxDetails.overrides.heading, exact: true }).waitFor()
  const readField = await checkLabelFocus(dialog, locale.sandboxDetails.extraRead.label)
  assert.equal(await readField.evaluate(element => element.tagName), 'TEXTAREA')
  const writeField = await checkLabelFocus(dialog, locale.sandboxDetails.extraWrite.label)
  assert.equal(await writeField.evaluate(element => element.tagName), 'TEXTAREA')
  const sanitize = dialog.getByLabel(locale.sandboxDetails.sanitize.label, { exact: true })
  const sanitizeId = await sanitize.getAttribute('id')
  assert.ok(sanitizeId)
  const sanitizeBefore = await sanitize.isChecked()
  await dialog.locator(`label[for="${sanitizeId}"]`).click()
  assert.equal(await sanitize.isChecked(), !sanitizeBefore, 'clicking sanitize label should toggle checkbox')
  await dialog.locator(`label[for="${sanitizeId}"]`).click()
  assert.equal(await sanitize.isChecked(), sanitizeBefore)
  const sandboxText = await dialog.locator('.sandbox-settings').innerText()
  for (const hidden of locale.sandboxDetails.hidden) {
    assert.equal(sandboxText.includes(hidden), false, `Sandbox should hide long copy: ${hidden}`)
  }
}

async function checkSettings(locale, dialog, page) {
  await checkDetails(locale, dialog, page)
  await dialog.getByRole('button', { name: locale.conversation, exact: true }).click()
  assert.equal(await comboboxText(dialog, locale.guardrail.label), locale.guardrail.trigger)
  assert.deepEqual(await optionLabels(dialog, page, locale.guardrail.label), locale.guardrail.options)
  await checkHelp(dialog, page, locale.guardrail)

  await dialog.getByRole('button', { name: locale.sandbox, exact: true }).click()
  await dialog.locator('.sandbox-settings').waitFor()
  for (const field of locale.fields) {
    assert.equal(await comboboxText(dialog, field.label), field.trigger)
    assert.deepEqual(await optionLabels(dialog, page, field.label), field.options)
    await checkHelp(dialog, page, field)
  }

  // Tooltips stay inside a 390px viewport without horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 })
  for (const [helpName, colorScheme] of [
    [locale.fields[2].help, 'light'],
    [locale.sandboxDetails.overview.help, 'dark'],
  ]) {
    await page.emulateMedia({ colorScheme })
    const help = dialog.getByRole('button', { name: helpName, exact: true })
    await help.click()
    const tip = dialog.getByRole('tooltip')
    await tip.waitFor({ state: 'visible' })
    const box = await tip.boundingBox()
    assert.ok(box, 'tooltip should have a bounding box at 390px')
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844,
      `tooltip should fit within 390px viewport: ${JSON.stringify(box)}`)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)
    await page.keyboard.press('Escape')
    await tip.waitFor({ state: 'hidden' })
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 1280, height: 840 })
}

test('Chrome Settings moves Guardrail and Sandbox explanations into shared ? field help (#159)', { timeout: 120_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
    await page.goto(host.url, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })

    await checkSettings(en, dialog, page)

    // Settings save still works with the concise option labels and persists after reload.
    await chooseOption(dialog.getByRole('combobox', { name: 'Network access', exact: true }), 'on')
    await dialog.getByRole('button', { name: 'Save sandbox', exact: true }).click()
    await dialog.getByText('Saved', { exact: true }).waitFor()
    assert.equal((await json(host, '/settings')).sandboxPolicy.networkMode, 'on')
    await page.reload({ waitUntil: 'networkidle' })
    const reloaded = page.getByRole('dialog', { name: 'Settings' })
    await reloaded.waitFor()
    await reloaded.getByRole('button', { name: 'Sandbox', exact: true }).click()
    assert.equal(await reloaded.getByRole('combobox', { name: 'Network access', exact: true }).getAttribute('data-value'), 'on')
    await chooseOption(reloaded.getByRole('combobox', { name: 'Network access', exact: true }), 'off')
    await reloaded.getByRole('button', { name: 'Save sandbox', exact: true }).click()
    await reloaded.getByText('Saved', { exact: true }).waitFor()

    await reloaded.getByRole('button', { name: 'Conversation', exact: true }).click()
    await chooseOption(reloaded.getByRole('combobox', { name: 'Guardrail mode', exact: true }), 'audit')
    await reloaded.getByText('Log events to Trace without blocking or steering.', { exact: true }).waitFor()
    await reloaded.getByText('Saved', { exact: true }).waitFor()
    assert.equal((await json(host, '/settings')).guardrailPolicy.mode, 'audit')
    await chooseOption(reloaded.getByRole('combobox', { name: 'Guardrail mode', exact: true }), 'autonomous')
    await reloaded.getByText('Redact secrets, steer doomed loops, and block destructive host commands.', { exact: true }).waitFor()
    await reloaded.getByText('Saved', { exact: true }).waitFor()
    assert.equal((await json(host, '/settings')).guardrailPolicy.mode, 'autonomous')

    // Optimistic Guardrail mode rolls back when persistence fails.
    await page.route('**/api/settings/guardrail-policy', route => route.fulfill({
      status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Injected guardrail error' }),
    }))
    await chooseOption(reloaded.getByRole('combobox', { name: 'Guardrail mode', exact: true }), 'strict')
    await reloaded.getByRole('alert').filter({ hasText: /Injected guardrail error/ }).waitFor()
    assert.equal(await reloaded.getByRole('combobox', { name: 'Guardrail mode', exact: true }).getAttribute('data-value'), 'autonomous')
    await page.unroute('**/api/settings/guardrail-policy')

    // Advanced tuning exposes a single dirty-gated Save button.
    const saveTuning = reloaded.getByRole('button', { name: 'Save tuning', exact: true })
    assert.equal(await saveTuning.isDisabled(), true)
    await reloaded.getByLabel('Chat maximum tool rounds').fill('15')
    assert.equal(await saveTuning.isDisabled(), false)
    await reloaded.getByLabel('Chat maximum tool rounds').fill('')
    assert.equal(await saveTuning.isDisabled(), true)

    // Profile and Workspace sandbox override fields reuse the same ? help entries.
    await reloaded.getByRole('button', { name: 'Close dialog' }).click()
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'New agent' }).click()
    const agentEditor = page.locator('section.profile-full-editor')
    await agentEditor.waitFor()
    await agentEditor.locator('details.profile-advanced-disclosure > summary').click()
    for (const name of ['Network access explanations', 'Filesystem boundary explanations', 'Git and SSH credential explanations',
      'Extra readable paths details', 'Extra writable paths details', 'Agent sandbox override details']) {
      assert.equal(await agentEditor.getByRole('button', { name, exact: true }).count(), 1, `profile sandbox section should show ${name}`)
    }
    await checkLabelFocus(agentEditor, 'Extra readable paths')
    await agentEditor.getByRole('button', { name: 'Back to Agents' }).click()
    await page.getByRole('button', { name: 'Workspace actions for workspace-two' }).click()
    await page.getByRole('button', { name: 'Workspace settings' }).click()
    const workspaceDialog = page.getByRole('dialog', { name: 'Workspace settings · workspace-two' })
    await workspaceDialog.waitFor()
    await workspaceDialog.locator('.sandbox-scope-fields').waitFor()
    for (const name of ['Network access explanations', 'Filesystem boundary explanations', 'Git and SSH credential explanations',
      'Extra readable paths details', 'Extra writable paths details', 'Workspace sandbox override details']) {
      assert.equal(await workspaceDialog.getByRole('button', { name, exact: true }).count(), 1, `workspace sandbox fields should show ${name}`)
    }
    await checkLabelFocus(workspaceDialog, 'Extra readable paths')
    await workspaceDialog.getByRole('button', { name: 'Close dialog' }).click()

    // Live switch to 简体中文 keeps concise labels and full help content.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await reloaded.getByRole('button', { name: 'General', exact: true }).click()
    await chooseOption(reloaded.getByRole('combobox', { name: 'Language', exact: true }), 'zh-CN')
    const zhDialog = page.getByRole('dialog', { name: '设置' })
    await zhDialog.waitFor()
    await checkDetails(zh, zhDialog, page)
    await zhDialog.getByRole('button', { name: '对话', exact: true }).click()
    assert.equal(await comboboxText(zhDialog, zh.guardrail.label), zh.guardrail.trigger)
    assert.deepEqual(await optionLabels(zhDialog, page, zh.guardrail.label), zh.guardrail.options)
    await checkHelp(zhDialog, page, zh.guardrail)
    await zhDialog.getByRole('button', { name: '沙箱', exact: true }).click()
    await zhDialog.locator('.sandbox-settings').waitFor()
    for (const field of zh.fields) {
      assert.equal(await comboboxText(zhDialog, field.label), field.trigger)
      assert.deepEqual(await optionLabels(zhDialog, page, field.label), field.options)
      await checkHelp(zhDialog, page, field)
    }

    // Touch tap opens and closes the same field help.
    const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
    const touchPage = await touchContext.newPage()
    await touchPage.goto(host.url + '?page=settings', { waitUntil: 'networkidle' })
    const touchDialog = touchPage.getByRole('dialog', { name: 'Settings' })
    await touchDialog.waitFor()
    await touchDialog.getByRole('button', { name: 'Conversation', exact: true }).click()
    const touchHelp = touchDialog.getByRole('button', { name: 'Guardrail mode explanations', exact: true })
    await touchHelp.tap()
    const touchTip = touchDialog.getByRole('tooltip')
    await touchTip.waitFor({ state: 'visible' })
    await touchHelp.tap()
    await touchTip.waitFor({ state: 'hidden' })
    await touchDialog.getByRole('button', { name: 'Sandbox', exact: true }).tap()
    const touchOverview = touchDialog.getByRole('button', { name: 'OS sandbox details', exact: true })
    await touchOverview.tap()
    await touchTip.waitFor({ state: 'visible' })
    await touchOverview.tap()
    await touchTip.waitFor({ state: 'hidden' })
    await touchContext.close()
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
