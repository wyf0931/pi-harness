// Headless-safe shim for @earendil-works/pi-tui so community Pi extensions
// that import TUI components or string helpers load cleanly inside ohmyagent.

const ESC = String.fromCharCode(0x1b)
const BEL = String.fromCharCode(0x07)
const ANSI_PATTERN = new RegExp(`${ESC}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|[@-Z\\\\-_])`, 'g')

export function stripTerminalSequences(text: string): string {
  return String(text ?? '').replace(ANSI_PATTERN, '')
}

export function visibleWidth(text: string): number {
  return stripTerminalSequences(text).length
}

export function truncateToWidth(text: string, width: number, ellipsis = '…'): string {
  const plain = String(text ?? '')
  if (width <= 0) return ''
  if (visibleWidth(plain) <= width) return plain
  const keep = Math.max(0, width - ellipsis.length)
  return stripTerminalSequences(plain).slice(0, keep) + ellipsis
}

export function wrapTextWithAnsi(text: string, width: number): string[] {
  const plain = String(text ?? '')
  if (width <= 0) return ['']
  const out: string[] = []
  for (const line of plain.split(/\r?\n/)) {
    if (line.length <= width) {
      out.push(line)
      continue
    }
    for (let i = 0; i < line.length; i += width) out.push(line.slice(i, i + width))
  }
  return out.length ? out : ['']
}

export function fuzzyFilter<T>(items: readonly T[], query: string, getText: (item: T) => string): T[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...items]
  return items.filter(item => getText(item).toLowerCase().includes(needle))
}

export function matchesKey(_data: string, _key: string): boolean {
  return false
}

export function isKeyRelease(_data: string): boolean {
  return false
}

export const Key = {
  ctrl: (key: string) => `ctrl+${key}`,
  alt: (key: string) => `alt+${key}`,
  shift: (key: string) => `shift+${key}`,
  enter: 'enter',
  escape: 'escape',
  tab: 'tab',
  backspace: 'backspace',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
}

class HeadlessComponent {
  children: unknown[] = []
  render(_width?: number): string[] { return [] }
  invalidate(): void {}
  dispose(): void {}
  addChild(child: unknown): void { this.children.push(child) }
  removeChild(child: unknown): void { this.children = this.children.filter(item => item !== child) }
  clear(): void { this.children = [] }
}

export class Text extends HeadlessComponent {
  text: string
  constructor(text = '', ..._rest: unknown[]) {
    super()
    this.text = String(text)
  }
  setText(text: string) { this.text = String(text) }
  override render(): string[] { return this.text ? this.text.split(/\r?\n/) : [] }
}

export class Box extends HeadlessComponent {
  constructor(..._args: unknown[]) { super() }
}

export class Container extends HeadlessComponent {
  constructor(..._args: unknown[]) { super() }
}

export class Markdown extends Text {
  constructor(text = '', ..._rest: unknown[]) { super(text) }
}

export class Spacer extends HeadlessComponent {
  constructor(..._args: unknown[]) { super() }
}

export class Input extends HeadlessComponent {
  value = ''
  constructor(..._args: unknown[]) { super() }
  getValue() { return this.value }
  setValue(value: string) { this.value = String(value) }
}

export class ScrollView extends HeadlessComponent {
  constructor(..._args: unknown[]) { super() }
}

export class MouseRegion extends HeadlessComponent {
  constructor(..._args: unknown[]) { super() }
}

export class TUI extends HeadlessComponent {
  terminal = { columns: 80, rows: 24 }
  requestRender(): void {}
  start(): void {}
  stop(): void {}
}
