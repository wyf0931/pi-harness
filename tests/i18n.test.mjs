import assert from 'node:assert/strict'
import test from 'node:test'
import { en } from '../apps/web/src/i18n/en.ts'
import { zhCN } from '../apps/web/src/i18n/zh-CN.ts'
import { translate } from '../apps/web/src/i18n/index.ts'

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

test('translate interpolates, pluralizes, and falls back to English', () => {
  assert.equal(translate('en', 'sidebar.chatsRunning', { count: 1 }), '1 chat running')
  assert.equal(translate('en', 'sidebar.chatsRunning', { count: 3 }), '3 chats running')
  assert.equal(translate('zh-CN', 'sidebar.chatsRunning', { count: 3 }), '3 个对话运行中')
  assert.equal(translate('zh-CN', 'common.cancel'), '取消')
})
