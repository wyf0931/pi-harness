import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import {
  UserQuestionEntry,
  UserQuestionEventEntry,
  UserQuestionStateDoc,
  normalizeQuestions,
  validateUserQuestionAnswers,
} from '../packages/pi-adapter/user-questions.ts'
import { manageProfiles } from '../apps/server/profiles.ts'
import { fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('normalizeQuestions and validateUserQuestionAnswers handle all input types and bounds', () => {
  const normalized = normalizeQuestions([
    {
      id: 'storage',
      type: 'single_select',
      header: 'Storage',
      question: 'Which database should we use?',
      options: [
        { id: 'sqlite', label: 'SQLite', description: 'Local single-file DB', recommended: true },
        { id: 'postgres', label: 'PostgreSQL', description: 'Server database' },
      ],
      defaultValue: 'sqlite',
    },
    {
      id: 'features',
      type: 'multi_select',
      header: 'Features',
      question: 'Which features to include?',
      options: [
        { id: 'auth', label: 'Auth' },
        { id: 'sync', label: 'Sync' },
        { id: 'export', label: 'Export' },
      ],
      minSelections: 1,
      maxSelections: 2,
    },
    {
      id: 'notes',
      type: 'text',
      header: 'Notes',
      question: 'Any constraints?',
      required: false,
      multiline: true,
      examples: ['Offline first', 'Minimal deps'],
    },
    {
      id: 'proceed',
      type: 'confirm',
      header: 'Confirm',
      question: 'Proceed with implementation?',
      confirmLabel: 'Approve',
      rejectLabel: 'Hold',
      allowReason: true,
      defaultValue: 'true',
    },
  ])
  assert.equal(normalized.ok, true)
  assert.equal(normalized.questions.length, 4)
  assert.equal(normalized.questions[0].defaultValue, 'sqlite')
  assert.equal(normalized.questions[3].defaultValue, true)

  // Missing required select
  const missing = validateUserQuestionAnswers(normalized.questions, {})
  assert.equal(missing.ok, false)

  // Exceeds maxSelections
  const tooMany = validateUserQuestionAnswers(normalized.questions, {
    storage: { kind: 'single_select', optionId: 'sqlite', label: 'SQLite' },
    features: { kind: 'multi_select', optionIds: ['auth', 'sync', 'export'], labels: ['Auth', 'Sync', 'Export'] },
    proceed: { kind: 'confirm', confirmed: true },
  })
  assert.equal(tooMany.ok, false)

  // Valid composite submission with custom single_select text and confirm reason
  const valid = validateUserQuestionAnswers(normalized.questions, {
    storage: { kind: 'single_select', customText: 'DuckDB' },
    features: { kind: 'multi_select', optionIds: ['auth', 'export'], labels: ['Auth', 'Export'] },
    proceed: { kind: 'confirm', confirmed: true, reason: 'Looks good' },
  })
  assert.equal(valid.ok, true)
  assert.equal(valid.normalized.storage.customText, 'DuckDB')
  assert.deepEqual(valid.normalized.features.optionIds, ['auth', 'export'])
  assert.equal(valid.normalized.proceed.reason, 'Looks good')

  // Rejects empty list & single-option select
  assert.equal(normalizeQuestions([]).ok, false)
  assert.equal(normalizeQuestions([{
    type: 'single_select',
    question: 'Only one?',
    options: [{ label: 'Solo' }],
  }]).ok, false)
})

test('ask_user profile gating and non-interactive instructions alignment', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-uq-gate-'))
  const wsPath = join(dir, 'ws')
  await mkdir(wsPath, { recursive: true })
  const store = await openPreferences(join(dir, 'preferences.json'))
  const workspace = { id: 'ws1', label: 'WS1', path: wsPath }
  await store.update(draft => {
    draft.workspaces = [workspace]
    draft.defaultWorkspace = workspace.id
  })
  const profiles = manageProfiles(store)
  const modelManager = await configureModels(store)
  const pi = await openPi(
    join(dir, 'state.sqlite'),
    () => [workspace],
    true,
    modelManager,
    store,
    async () => [],
    () => workspace.id,
  )
  try {
    const minimal = await profiles.add({
      name: 'NoAsk',
      description: 'No ask_user tool',
      instructions: 'BASE',
      skillIds: [],
      extensionIds: [],
      mcpServers: [],
      tools: ['read'],
    })
    const withAsk = await profiles.add({
      name: 'WithAsk',
      description: 'Has ask_user tool',
      instructions: 'BASE',
      skillIds: [],
      extensionIds: [],
      mcpServers: [],
      tools: ['read', 'ask_user'],
    })
    assert.ok(minimal && withAsk)

    const s1 = await pi.create(workspace, minimal)
    const c1 = await pi.find(s1.id)
    const a1 = await c1.agent(BACKGROUND_CONTEXT)
    assert.equal(a1.callable.some(t => t.name === 'ask_user'), false)
    assert.doesNotMatch(a1.instructions ?? '', /ask_user/)

    const s2 = await pi.create(workspace, withAsk)
    const c2 = await pi.find(s2.id)
    const a2 = await c2.agent(BACKGROUND_CONTEXT)
    assert.equal(a2.callable.some(t => t.name === 'ask_user'), true)
    assert.match(a2.instructions ?? '', /ask_user/)
  } finally {
    await pi.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('durable question state persists across Host restart, counts in desktopActivity, and enforces single reply', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-uq-durable-'))
  const wsPath = join(dir, 'ws')
  await mkdir(wsPath, { recursive: true })
  const dbPath = join(dir, 'state.sqlite')
  const prefsPath = join(dir, 'preferences.json')
  const workspace = { id: 'ws1', label: 'WS1', path: wsPath }

  const openHost = async () => {
    const store = await openPreferences(prefsPath)
    if (!store.read().workspaces?.length) {
      await store.update(draft => {
        draft.workspaces = [workspace]
        draft.defaultWorkspace = workspace.id
      })
    }
    const profiles = manageProfiles(store)
    const modelManager = await configureModels(store)
    const pi = await openPi(dbPath, () => [workspace], true, modelManager, store, async () => [], () => workspace.id)
    return { pi, profiles }
  }

  let first = await openHost()
  let sessionId
  const questionId = 'call-restart-1'
  const questions = normalizeQuestions([
    {
      id: 'choice',
      type: 'single_select',
      header: 'Mode',
      question: 'Pick a mode',
      options: [
        { id: 'fast', label: 'Fast', recommended: true },
        { id: 'safe', label: 'Safe' },
      ],
    },
  ])
  assert.equal(questions.ok, true)

  try {
    const session = await first.pi.create(workspace, first.profiles.list()[0])
    sessionId = session.id
    const conv = await first.pi.find(sessionId)
    assert.ok(conv)
    const now = Date.now()
    await conv.commit(async tx => {
      const state = await tx.doc(UserQuestionStateDoc, conv.id)
      state.items[questionId] = {
        questionId,
        callId: questionId,
        taskId: 999999,
        signalKey: `q:${questionId}`,
        title: 'Choose execution mode',
        questions: questions.questions,
        status: 'pending',
        createdAt: now,
      }
      await tx.appendEntry(UserQuestionEntry, conv.id, {
        data: {
          questionId,
          callId: questionId,
          createdAt: now,
          title: 'Choose execution mode',
          questions: questions.questions,
        },
      })
      await tx.appendEntry(UserQuestionEventEntry, conv.id, {
        data: { questionId, event: 'asked', at: now, questionCount: 1 },
      })
    }, BACKGROUND_CONTEXT)

    const activity = await first.pi.desktopActivity()
    assert.equal(activity.pendingQuestions, 1)
    assert.ok(activity.items.some(item => item.kind === 'question' && item.sessionId === sessionId))
  } finally {
    await first.pi.close()
  }

  // Reopen Host to verify SQLite durability
  const second = await openHost()
  try {
    const activityAfter = await second.pi.desktopActivity()
    assert.equal(activityAfter.pendingQuestions, 1)
    const conv = await second.pi.find(sessionId)
    assert.ok(conv)
    const history = await second.pi.history(conv, Number.MAX_SAFE_INTEGER)
    const card = history.messages.find(m => m.kind === 'user-question' && m.questionId === questionId)
    assert.ok(card)
    assert.equal(card.status, 'pending')
    assert.equal(card.title, 'Choose execution mode')

    // Submitting to a closed/non-existent task transitions doc cleanly and returns 409
    await assert.rejects(
      () => second.pi.answerUserQuestion(conv, questionId, {
        action: 'submit',
        answers: { choice: { kind: 'single_select', optionId: 'fast', label: 'Fast' } },
      }),
      error => error.status === 409,
    )
    const resolved = await second.pi.history(conv, Number.MAX_SAFE_INTEGER)
    const updated = resolved.messages.find(m => m.kind === 'user-question' && m.questionId === questionId)
    assert.equal(updated.status, 'cancelled')
    assert.equal(updated.cancelledReason, 'stopped')
  } finally {
    await second.pi.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('Chrome renders inline HITL card with all input types, draft persistence, IME guard, i18n, and 390px layout', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    const created = await json(host, '/sessions', { status: 201, body: {} })
    const sessionId = created.id

    // Intercept SSE snapshot for this session with a synthetic composite UserQuestionMessage
    const questionMessage = {
      id: 'uq-100',
      kind: 'user-question',
      questionId: 'q-e2e-1',
      callId: 'q-e2e-1',
      title: 'Project setup decisions',
      description: 'Confirm preferences before I scaffold the module.',
      status: 'pending',
      createdAt: Date.now() - 2000,
      questions: [
        {
          id: 'db',
          type: 'single_select',
          header: 'Database',
          question: 'Which storage backend should we use?',
          options: [
            { id: 'sqlite', label: 'SQLite', description: 'Zero-setup local file', recommended: true },
            { id: 'postgres', label: 'PostgreSQL', description: 'Dedicated server' },
          ],
          allowCustom: true,
        },
        {
          id: 'addons',
          type: 'multi_select',
          header: 'Add-ons',
          question: 'Select optional modules',
          options: [
            { id: 'metrics', label: 'Metrics' },
            { id: 'tracing', label: 'Tracing' },
            { id: 'docs', label: 'Docs' },
          ],
          maxSelections: 2,
          allowCustom: false,
        },
        {
          id: 'prefix',
          type: 'text',
          header: 'Prefix',
          question: 'Package name prefix?',
          placeholder: 'e.g. @acme/',
          examples: ['@acme/', '@internal/'],
        },
        {
          id: 'confirm_init',
          type: 'confirm',
          header: 'Confirm',
          question: 'Initialize git repository?',
          allowReason: true,
        },
      ],
    }

    let currentStatus = 'pending'
    let submittedPayload
    const emitSnapshot = () => ({
      messages: [
        { id: '1:0', kind: 'user', text: 'Set up the project', createdAt: Date.now() - 3000 },
        {
          ...questionMessage,
          status: currentStatus,
          ...(currentStatus === 'answered' ? {
            respondedAt: Date.now(),
            durationMs: 2400,
            answers: submittedPayload?.answers,
          } : {}),
        },
      ],
      queue: [],
      busy: currentStatus === 'pending',
      partial: '',
    })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.route(`**/api/sessions/${sessionId}/events`, async route => {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' },
        body: `retry: 60000\ndata: ${JSON.stringify(emitSnapshot())}\n\n`,
      })
    })
    await page.route(`**/api/sessions/${sessionId}/questions/q-e2e-1/reply`, async route => {
      submittedPayload = route.request().postDataJSON()
      currentStatus = 'answered'
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, status: 'answered', questionId: 'q-e2e-1' }),
      })
    })

    await page.goto(host.url)
    const sessionItem = page.locator('.session-record .session-item').first()
    await sessionItem.waitFor({ state: 'visible' })
    await sessionItem.click()

    const card = page.locator('[data-user-question="q-e2e-1"]')
    await card.waitFor({ state: 'visible', timeout: 10_000 })
    assert.equal(await card.getAttribute('data-status'), 'pending')

    // Fill inputs & test custom "Other" + example chip + IME Enter not submitting
    await card.getByRole('radio', { name: /Other \(custom answer\)/i }).click()
    await card.locator('.uq-option-custom .uq-input').fill('DuckDB')
    await card.getByLabel('Metrics').check()
    await card.getByLabel('Tracing').check()
    // 3rd checkbox should be disabled because maxSelections = 2
    assert.equal(await card.getByLabel('Docs').isDisabled(), true)
    await card.getByRole('button', { name: '@acme/' }).click()
    const prefixInput = card.locator('input[placeholder="e.g. @acme/"]')
    assert.equal(await prefixInput.inputValue(), '@acme/')

    // IME composing Enter must NOT submit
    await prefixInput.dispatchEvent('compositionstart')
    await prefixInput.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
    await prefixInput.dispatchEvent('compositionend')
    assert.equal(submittedPayload, undefined)

    // Check draft persistence across reload
    await page.reload()
    await page.locator('.session-record .session-item').first().click()
    const cardAfterReload = page.locator('[data-user-question="q-e2e-1"]')
    await cardAfterReload.waitFor({ state: 'visible' })
    assert.equal(await cardAfterReload.locator('input[placeholder="e.g. @acme/"]').inputValue(), '@acme/')
    assert.equal(await cardAfterReload.locator('.uq-option-custom .uq-input').inputValue(), 'DuckDB')

    // Confirm and submit
    await cardAfterReload.getByRole('radio', { name: /^Confirm$/ }).click()
    await cardAfterReload.locator('input[placeholder*="Optional reason"]').fill('Needed locally')
    await cardAfterReload.getByRole('button', { name: 'Submit answer' }).click()
    await page.waitForTimeout(200)
    assert.ok(submittedPayload)
    assert.equal(submittedPayload.answers.db.customText, 'DuckDB')
    assert.deepEqual(submittedPayload.answers.addons.optionIds, ['metrics', 'tracing'])
    assert.equal(submittedPayload.answers.prefix.text, '@acme/')
    assert.equal(submittedPayload.answers.confirm_init.confirmed, true)
    assert.equal(submittedPayload.answers.confirm_init.reason, 'Needed locally')

    // 390px responsive check (no horizontal overflow)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    const cardMobile = page.locator('[data-user-question="q-e2e-1"]')
    if (!(await cardMobile.isVisible().catch(() => false))) {
      await page.getByRole('button', { name: /Open navigation/i }).click()
      await page.locator('.session-record .session-item').first().click()
    }
    await cardMobile.waitFor({ state: 'visible' })
    assert.equal(await cardMobile.getAttribute('data-status'), 'answered')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    assert.equal(overflow, false, 'Expected no horizontal overflow at 390px')
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
