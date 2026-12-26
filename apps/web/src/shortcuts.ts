import { useSyncExternalStore } from 'react'
import { isImeComposing } from './keyboard.ts'
import type { MessageKey } from './i18n/index.ts'

export type ShortcutCategoryId = 'session' | 'sidebar' | 'settings' | 'input' | 'menus'

export type ShortcutActionId =
  | 'command.palette'
  | 'session.new'
  | 'session.search'
  | 'workspace.add'
  | 'session.rename'
  | 'sidebar.toggle'
  | 'files.toggle'
  | 'settings.open'
  | 'shortcuts.cheatsheet'

export type CustomizableShortcut = {
  id: ShortcutActionId
  category: ShortcutCategoryId
  labelKey: MessageKey
  descriptionKey?: MessageKey
  defaultBinding: string
}

export type FixedShortcut = {
  id: string
  category: ShortcutCategoryId
  labelKey: MessageKey
  descriptionKey?: MessageKey
  bindings: readonly string[]
  repeat?: number
}

export const SHORTCUT_STORAGE_KEY = 'ohmyagent.shortcuts'
export const SHORTCUT_ACTION_EVENT = 'ohmyagent:shortcut-action'

export const shortcutCategories: readonly { id: ShortcutCategoryId; labelKey: MessageKey }[] = [
  { id: 'session', labelKey: 'shortcuts.category.session' },
  { id: 'sidebar', labelKey: 'shortcuts.category.sidebar' },
  { id: 'settings', labelKey: 'shortcuts.category.settings' },
  { id: 'input', labelKey: 'shortcuts.category.input' },
  { id: 'menus', labelKey: 'shortcuts.category.menus' },
]

export const customizableShortcuts: readonly CustomizableShortcut[] = [
  { id: 'command.palette', category: 'session', labelKey: 'shortcuts.action.commandPalette', defaultBinding: 'Mod+K' },
  { id: 'session.new', category: 'session', labelKey: 'shortcuts.action.newSession', defaultBinding: 'Mod+N' },
  { id: 'session.search', category: 'session', labelKey: 'shortcuts.action.searchSessions', defaultBinding: 'Shift+Mod+F' },
  { id: 'workspace.add', category: 'session', labelKey: 'shortcuts.action.addWorkspace', defaultBinding: 'Mod+O' },
  { id: 'session.rename', category: 'session', labelKey: 'shortcuts.action.renameSession', defaultBinding: 'Mod+Alt+G' },
  { id: 'sidebar.toggle', category: 'sidebar', labelKey: 'shortcuts.action.toggleSidebar', defaultBinding: 'Mod+B' },
  { id: 'files.toggle', category: 'sidebar', labelKey: 'shortcuts.action.toggleFiles', defaultBinding: 'Mod+Alt+B' },
  { id: 'settings.open', category: 'settings', labelKey: 'shortcuts.action.openSettings', defaultBinding: 'Mod+,' },
  { id: 'shortcuts.cheatsheet', category: 'settings', labelKey: 'shortcuts.action.cheatsheet', defaultBinding: 'Mod+/' },
]

export const fixedShortcuts: readonly FixedShortcut[] = [
  { id: 'input.send', category: 'input', labelKey: 'shortcuts.action.sendMessage', bindings: ['Enter'] },
  { id: 'input.newline', category: 'input', labelKey: 'shortcuts.action.newLine', bindings: ['Shift+Enter'] },
  { id: 'input.complementary', category: 'input', labelKey: 'shortcuts.action.complementaryDelivery', bindings: ['Mod+Enter', 'Ctrl+Enter'] },
  { id: 'input.commandMenu', category: 'input', labelKey: 'shortcuts.action.commandMenu', descriptionKey: 'shortcuts.description.commandMenu', bindings: ['/'] },
  { id: 'input.stop', category: 'input', labelKey: 'shortcuts.action.stopGeneration', descriptionKey: 'shortcuts.description.stopGeneration', bindings: ['Escape'], repeat: 2 },
  { id: 'settings.fontIncrease', category: 'settings', labelKey: 'shortcuts.action.increaseFont', descriptionKey: 'shortcuts.description.font', bindings: ['Mod+=', 'Shift+Mod+='] },
  { id: 'settings.fontDecrease', category: 'settings', labelKey: 'shortcuts.action.decreaseFont', descriptionKey: 'shortcuts.description.font', bindings: ['Mod+-'] },
  { id: 'menus.move', category: 'menus', labelKey: 'shortcuts.action.moveSelection', bindings: ['ArrowUp', 'ArrowDown'] },
  { id: 'menus.select', category: 'menus', labelKey: 'shortcuts.action.selectItem', bindings: ['Enter'] },
  { id: 'menus.close', category: 'menus', labelKey: 'shortcuts.action.closeOverlay', bindings: ['Escape'] },
]

export type ShortcutBindings = Record<ShortcutActionId, string>

export const DEFAULT_SHORTCUT_BINDINGS: ShortcutBindings = Object.fromEntries(
  customizableShortcuts.map(action => [action.id, action.defaultBinding]),
) as ShortcutBindings

type ParsedShortcut = {
  ctrl: boolean
  alt: boolean
  shift: boolean
  mod: boolean
  key: string
}

const KEY_NAMES: Record<string, string> = {
  escape: 'Escape',
  esc: 'Escape',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  space: 'Space',
  ' ': 'Space',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
}

const KEY_DISPLAY: Record<string, string> = {
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Space: 'Space',
}

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'OS'])

export function isMacPlatform() {
  if (typeof navigator === 'undefined') return true
  const platform = navigator.platform || navigator.userAgent || ''
  return /Mac|iPhone|iPad|iPod/i.test(platform)
}

function normalizeKey(value: string, event = false): string | undefined {
  if (!value) return undefined
  if (event) {
    if (value === '+') return '='
    if (value === '_') return '-'
  }
  const named = KEY_NAMES[value.toLowerCase()]
  if (named) return named
  if (value.length === 1) return value.toUpperCase()
  return value
}

function eventKey(event: KeyboardEvent): string | undefined {
  const code = typeof event.code === 'string' ? event.code : ''
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^Numpad[0-9]$/.test(code)) return code.slice(6)
  const byCode: Record<string, string> = {
    Minus: '-', NumpadSubtract: '-', Equal: '=', NumpadAdd: '=',
    Comma: ',', Slash: '/', NumpadDivide: '/', Backquote: '`', Period: '.',
    Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\',
    Enter: 'Enter', NumpadEnter: 'Enter', Escape: 'Escape', Space: 'Space', Tab: 'Tab',
    Backspace: 'Backspace', Delete: 'Delete', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown',
    ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight',
  }
  if (byCode[code]) return byCode[code]
  return normalizeKey(event.key, true)
}

function parseShortcut(binding: string): ParsedShortcut | undefined {
  const parts = binding.trim().split('+').map(part => part.trim()).filter(Boolean)
  if (!parts.length) return undefined
  const rawKey = parts.pop()
  if (!rawKey) return undefined
  const key = normalizeKey(rawKey)
  if (!key) return undefined
  const parsed: ParsedShortcut = { ctrl: false, alt: false, shift: false, mod: false, key }
  for (const token of parts) {
    const name = token.toLowerCase()
    if (name === 'ctrl' || name === 'control') parsed.ctrl = true
    else if (name === 'alt' || name === 'option' || name === 'opt') parsed.alt = true
    else if (name === 'shift') parsed.shift = true
    else if (name === 'mod' || name === 'meta' || name === 'cmd' || name === 'command') parsed.mod = true
    else return undefined
  }
  return parsed
}

function serializeShortcut(parsed: ParsedShortcut): string {
  const tokens: string[] = []
  if (parsed.ctrl) tokens.push('Ctrl')
  if (parsed.alt) tokens.push('Alt')
  if (parsed.shift) tokens.push('Shift')
  if (parsed.mod) tokens.push('Mod')
  tokens.push(parsed.key)
  return tokens.join('+')
}

export function isValidShortcutBinding(binding: string) {
  return Boolean(parseShortcut(binding))
}

export function eventToShortcutBinding(event: KeyboardEvent): string | undefined {
  if (MODIFIER_KEYS.has(event.key) || isImeComposing(event)) return undefined
  const key = eventKey(event)
  if (!key) return undefined
  const mac = isMacPlatform()
  const parsed: ParsedShortcut = {
    ctrl: mac ? event.ctrlKey : false,
    alt: event.altKey,
    shift: event.shiftKey,
    mod: mac ? event.metaKey : event.ctrlKey,
    key,
  }
  if (!mac && event.metaKey) parsed.ctrl = true
  return serializeShortcut(parsed)
}

export function matchesShortcut(event: KeyboardEvent, binding: string): boolean {
  if (isImeComposing(event)) return false
  const parsed = parseShortcut(binding)
  if (!parsed) return false
  const key = eventKey(event)
  if (!key || key !== parsed.key) return false
  if (Boolean(event.altKey) !== parsed.alt) return false
  if (Boolean(event.shiftKey) !== parsed.shift) return false
  const wantsPrimary = parsed.mod || parsed.ctrl
  if (parsed.mod && parsed.ctrl) {
    if (!event.metaKey || !event.ctrlKey) return false
  } else if (wantsPrimary) {
    if (!(event.metaKey || event.ctrlKey)) return false
  } else if (event.metaKey || event.ctrlKey) {
    return false
  }
  return true
}

export function formatShortcut(binding: string, mac = isMacPlatform()): string {
  const parsed = parseShortcut(binding)
  if (!parsed) return binding
  const key = KEY_DISPLAY[parsed.key] ?? parsed.key
  if (mac) {
    let prefix = ''
    if (parsed.ctrl) prefix += '⌃'
    if (parsed.alt) prefix += '⌥'
    if (parsed.shift) prefix += '⇧'
    if (parsed.mod) prefix += '⌘'
    return prefix + key
  }
  const modifiers: string[] = []
  if (parsed.ctrl || parsed.mod) modifiers.push('Ctrl')
  if (parsed.alt) modifiers.push('Alt')
  if (parsed.shift) modifiers.push('Shift')
  return modifiers.length ? `${modifiers.join('+')}+${key}` : key
}

function bindingSignature(binding: string): string | undefined {
  const parsed = parseShortcut(binding)
  if (!parsed) return undefined
  return JSON.stringify({
    primary: parsed.mod || parsed.ctrl,
    alt: parsed.alt,
    shift: parsed.shift,
    key: parsed.key,
  })
}

export type ShortcutIssue =
  | { kind: 'modifier' }
  | { kind: 'conflict'; labelKey: MessageKey }

export function shortcutBindingIssue(binding: string, actionId: ShortcutActionId, bindings: ShortcutBindings): ShortcutIssue | undefined {
  const parsed = parseShortcut(binding)
  if (!parsed) return { kind: 'modifier' }
  if (!parsed.mod && !parsed.ctrl && !parsed.alt) return { kind: 'modifier' }
  const signature = bindingSignature(binding)
  if (!signature) return { kind: 'modifier' }
  for (const action of customizableShortcuts) {
    if (action.id === actionId) continue
    if (bindingSignature(bindings[action.id]) === signature) return { kind: 'conflict', labelKey: action.labelKey }
  }
  for (const action of fixedShortcuts) {
    if (action.bindings.some(fixed => bindingSignature(fixed) === signature)) {
      return { kind: 'conflict', labelKey: action.labelKey }
    }
  }
  return undefined
}

export type ShortcutState = {
  bindings: ShortcutBindings
  overrides: Partial<Record<ShortcutActionId, string>>
}

const shortcutDefaults: ShortcutState = { bindings: DEFAULT_SHORTCUT_BINDINGS, overrides: {} }
const shortcutListeners = new Set<() => void>()
let cachedShortcutState: ShortcutState | undefined

function readStoredOverrides(): Partial<Record<ShortcutActionId, string>> {
  try {
    const parsed = JSON.parse(localStorage.getItem(SHORTCUT_STORAGE_KEY) ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Partial<Record<ShortcutActionId, string>> = {}
    for (const action of customizableShortcuts) {
      const value = (parsed as Record<string, unknown>)[action.id]
      if (typeof value === 'string' && isValidShortcutBinding(value)) result[action.id] = value
    }
    return result
  } catch {
    return {}
  }
}

function buildShortcutState(overrides = readStoredOverrides()): ShortcutState {
  return {
    bindings: { ...DEFAULT_SHORTCUT_BINDINGS, ...overrides },
    overrides,
  }
}

function getShortcutSnapshot(): ShortcutState {
  if (cachedShortcutState === undefined) cachedShortcutState = buildShortcutState()
  return cachedShortcutState
}

function writeOverrides(overrides: Partial<Record<ShortcutActionId, string>>) {
  cachedShortcutState = buildShortcutState(overrides)
  try {
    localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(overrides))
  } catch {
    // Ignore storage write failures in restricted browsing modes.
  }
  for (const listener of shortcutListeners) listener()
}

function subscribeShortcuts(listener: () => void) {
  shortcutListeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== SHORTCUT_STORAGE_KEY) return
    cachedShortcutState = buildShortcutState()
    listener()
  }
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
  return () => {
    shortcutListeners.delete(listener)
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
  }
}

export function useShortcutState() {
  return useSyncExternalStore(subscribeShortcuts, getShortcutSnapshot, () => shortcutDefaults)
}

export function setShortcutBinding(actionId: ShortcutActionId, binding: string) {
  const current = getShortcutSnapshot()
  const nextOverrides = { ...current.overrides }
  if (bindingSignature(binding) === bindingSignature(DEFAULT_SHORTCUT_BINDINGS[actionId])) {
    delete nextOverrides[actionId]
  } else {
    nextOverrides[actionId] = binding
  }
  writeOverrides(nextOverrides)
}

export function resetShortcutBinding(actionId: ShortcutActionId) {
  const current = getShortcutSnapshot()
  if (!(actionId in current.overrides)) return
  const nextOverrides = { ...current.overrides }
  delete nextOverrides[actionId]
  writeOverrides(nextOverrides)
}

export function resetAllShortcuts() {
  writeOverrides({})
}

export function matchCustomShortcut(event: KeyboardEvent, bindings: ShortcutBindings): ShortcutActionId | undefined {
  for (const action of customizableShortcuts) {
    if (matchesShortcut(event, bindings[action.id])) return action.id
  }
  return undefined
}

export function emitShortcutAction(action: ShortcutActionId) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<ShortcutActionId>(SHORTCUT_ACTION_EVENT, { detail: action }))
}
