// Headless-safe shim for @earendil-works/pi-tui so community Pi extensions
// that import TUI components or string helpers load cleanly inside omatelier.

const ESC = String.fromCharCode(0x1b)
const BEL = String.fromCharCode(0x07)
const ANSI_PATTERN = new RegExp(`${ESC}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|[@-Z\\\\-_])`, 'g')

export const CURSOR_MARKER = '\u001b_pi:c\u0007'
export const TUI_KEYBINDINGS: Record<string, { defaultKeys: string | string[]; description?: string }> = {}

export function stripTerminalSequences(text: string): string {
  return String(text ?? '').replace(ANSI_PATTERN, '')
}

export function replaceControlCharacters(text: string): string {
  let result = ''
  for (const char of String(text ?? '')) {
    const code = char.codePointAt(0) ?? 0
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) continue
    result += char
  }
  return result
}

export function visibleWidth(text: string): number {
  return stripTerminalSequences(text).length
}

export function truncateToWidth(text: string, width: number, ellipsis = '…', _pad = false): string {
  const plain = String(text ?? '')
  if (width <= 0) return ''
  if (visibleWidth(plain) <= width) return plain
  const keep = Math.max(0, width - ellipsis.length)
  return stripTerminalSequences(plain).slice(0, keep) + ellipsis
}

export function sliceByColumn(line: string, startCol: number, length: number, _strict = false): string {
  const plain = stripTerminalSequences(String(line ?? ''))
  const start = Math.max(0, startCol)
  return plain.slice(start, start + Math.max(0, length))
}

export function getOsc8LinkAtColumn(_line: string, _column: number): string | undefined {
  return undefined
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

export function fuzzyMatch(query: string, text: string): { score: number; matches: number[] } | null {
  const needle = query.trim().toLowerCase()
  const haystack = text.toLowerCase()
  if (!needle) return { score: 0, matches: [] }
  const index = haystack.indexOf(needle)
  if (index < 0) return null
  return { score: index, matches: [...needle].map((_, offset) => index + offset) }
}

export function matchesKey(_data: string, _key: string): boolean {
  return false
}

export function isKeyRelease(_data: string): boolean {
  return false
}

export function isKeyRepeat(_data: string): boolean {
  return false
}

export function isKittyProtocolActive(): boolean {
  return false
}

export function setKittyProtocolActive(_active: boolean): void {}

export function parseKey(_data: string): string | undefined {
  return undefined
}

export function decodeKittyPrintable(_data: string): string | undefined {
  return undefined
}

export function decodePrintableKey(_data: string): string | undefined {
  return undefined
}

export const Key = {
  ctrl: (key: string) => `ctrl+${key}`,
  alt: (key: string) => `alt+${key}`,
  shift: (key: string) => `shift+${key}`,
  enter: 'enter',
  escape: 'escape',
  tab: 'tab',
  backspace: 'backspace',
  delete: 'delete',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  home: 'home',
  end: 'end',
  pageUp: 'pageUp',
  pageDown: 'pageDown',
  space: 'space',
}

export class KeybindingsManager {
  constructor(_definitions: unknown = {}, _userBindings: unknown = {}) {}
  matches(_data: string, _keybinding: string): boolean { return false }
  getKeys(_keybinding: string): string[] { return [] }
  getDefinition(_keybinding: string): { defaultKeys: string | string[]; description?: string } {
    return { defaultKeys: [] }
  }
  getConflicts(): unknown[] { return [] }
  setUserBindings(_userBindings: unknown): void {}
  getUserBindings(): Record<string, unknown> { return {} }
  getResolvedBindings(): Record<string, unknown> { return {} }
}

const defaultKeybindings = new KeybindingsManager()

export function getKeybindings(): KeybindingsManager {
  return defaultKeybindings
}

export function setKeybindings(_keybindings: KeybindingsManager): void {}

export function getSelectPageIndex(
  _keybindings: KeybindingsManager,
  _data: string,
  _selectedIndex: number,
  _itemCount: number,
  _pageSize: number,
): number | undefined {
  return undefined
}

export type TerminalColorMode = '256color' | 'truecolor'
export type ImageProtocol = 'kitty' | 'iterm2' | null

export interface TerminalCapabilities {
  images: ImageProtocol
  trueColor: boolean
  hyperlinks: boolean
}

let capabilities: TerminalCapabilities = { images: null, trueColor: true, hyperlinks: false }
let cellDimensions = { widthPx: 8, heightPx: 16 }

export function getCapabilities(): TerminalCapabilities {
  return capabilities
}

export function detectCapabilities(_tmuxForwardsHyperlink?: () => boolean): TerminalCapabilities {
  return capabilities
}

export function setCapabilities(caps: TerminalCapabilities): void {
  capabilities = { ...caps }
}

export function setCapabilityOverrides(overrides: Partial<TerminalCapabilities>): void {
  capabilities = { ...capabilities, ...overrides }
}

export function resetCapabilitiesCache(): void {
  capabilities = { images: null, trueColor: true, hyperlinks: false }
}

export function getTerminalColorMode(_capabilities?: TerminalCapabilities): TerminalColorMode {
  return 'truecolor'
}

export function getCellDimensions(): { widthPx: number; heightPx: number } {
  return cellDimensions
}

export function setCellDimensions(dims: { widthPx: number; heightPx: number }): void {
  cellDimensions = { ...dims }
}

export function allocateImageId(): number {
  return 1
}

export function encodeKitty(_base64Data: string, _options?: Record<string, unknown>): string {
  return ''
}

export function encodeITerm2(_base64Data: string, _options?: Record<string, unknown>): string {
  return ''
}

export function deleteKittyImage(_imageId: number): string {
  return ''
}

export function deleteAllKittyImages(): string {
  return ''
}

export function renderImage(
  _base64Data: string,
  _imageDimensions: { widthPx: number; heightPx: number },
  _options?: Record<string, unknown>,
): { sequence: string; columns: number; rows: number; imageId?: number } | null {
  return null
}

export function calculateImageRows(
  _imageDimensions: { widthPx: number; heightPx: number },
  _targetWidthCells: number,
  _cellDimensions?: { widthPx: number; heightPx: number },
): number {
  return 0
}

export function getPngDimensions(_base64Data: string): { widthPx: number; heightPx: number } | null { return null }
export function getJpegDimensions(_base64Data: string): { widthPx: number; heightPx: number } | null { return null }
export function getGifDimensions(_base64Data: string): { widthPx: number; heightPx: number } | null { return null }
export function getWebpDimensions(_base64Data: string): { widthPx: number; heightPx: number } | null { return null }
export function getImageDimensions(_base64Data: string, _mimeType: string): { widthPx: number; heightPx: number } | null { return null }

export function hyperlink(text: string, _url: string): string {
  return String(text ?? '')
}

export function imageFallback(_mimeType: string, _dimensions?: { widthPx: number; heightPx: number }, filename?: string): string {
  return filename ?? ''
}

export function indexedColor(index: number): { kind: 'indexed'; index: number } {
  return { kind: 'indexed', index }
}

export function rgbColor(r: number, g: number, b: number): { kind: 'rgb'; r: number; g: number; b: number } {
  return { kind: 'rgb', r, g, b }
}

export function oklchColor(l: number, c: number, h: number): { kind: 'oklch'; l: number; c: number; h: number } {
  return { kind: 'oklch', l, c, h }
}

export function okhslColor(_h: number, _s: number, _l: number): { kind: 'rgb'; r: number; g: number; b: number } {
  return { kind: 'rgb', r: 0, g: 0, b: 0 }
}

export function colorToOkhsl(_color: unknown): { h: number; s: number; l: number } {
  return { h: 0, s: 0, l: 0 }
}

export function colorToOklch(_color: unknown): { l: number; c: number; h: number } {
  return { l: 0, c: 0, h: 0 }
}

export function parseColor(value: string | number): { kind: 'rgb'; r: number; g: number; b: number } {
  if (typeof value === 'number') return { kind: 'rgb', r: value, g: value, b: value }
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim())
  if (hex) {
    const n = Number.parseInt(hex[1], 16)
    return { kind: 'rgb', r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff }
  }
  return { kind: 'rgb', r: 0, g: 0, b: 0 }
}

export function colorToRgb(_color: unknown): { r: number; g: number; b: number } {
  return { r: 0, g: 0, b: 0 }
}

export function colorToHex(_color: unknown): string {
  return '#000000'
}

export type ColorValue =
  | { kind: 'indexed'; index: number }
  | { kind: 'rgb'; r: number; g: number; b: number }
  | { kind: 'oklch'; l: number; c: number; h: number }

export type TuiMouseEventResult = {
  handled?: boolean
  capture?: boolean
  focus?: boolean
  render?: boolean
}

export function mixColors(first: ColorValue, _second: ColorValue, _amount: number, _space?: string): ColorValue {
  return first
}

export function foregroundAnsi(_color: unknown, _mode: TerminalColorMode): string { return '' }
export function backgroundAnsi(_color: unknown, _mode: TerminalColorMode): string { return '' }
export function styleText(text: string, _options: unknown, _mode: TerminalColorMode): string { return String(text ?? '') }
export function styleTextWithAnsi(text: string, _fgAnsi: string | undefined, _bgAnsi: string | undefined, _options: unknown): string {
  return String(text ?? '')
}
export function oklabToOkhslLightness(lightness: number): number { return lightness }

export function isFocusable(component: unknown): component is { focused: boolean } {
  return Boolean(component && typeof component === 'object' && 'focused' in component)
}

export function isViewportTUI(_tui: unknown): boolean {
  return false
}

export function renderFakeCursor(text: string): string {
  return String(text ?? '')
}

export function compositeTuiLine(_baseLine: string, _overlayLine: string, _startCol: number, _overlayWidth: number, _totalWidth: number): string {
  return ''
}

class HeadlessComponent {
  children: unknown[] = []
  focused = false
  capturesViewportInput = false
  render(_width?: number): string[] { return [] }
  invalidate(): void {}
  dispose(): void {}
  handleInput(_data: string): void {}
  handleMouse(_event: unknown): TuiMouseEventResult | undefined { return undefined }
  addChild(child: unknown): void { this.children.push(child) }
  removeChild(child: unknown): void { this.children = this.children.filter(item => item !== child) }
  clear(): void { this.children = [] }
}

export class Component extends HeadlessComponent {}

export class Text extends HeadlessComponent {
  text: string
  constructor(text = '', ..._rest: unknown[]) {
    super()
    this.text = String(text)
  }
  setText(text: string) { this.text = String(text) }
  getText() { return this.text }
  override render(): string[] { return this.text ? this.text.split(/\r?\n/) : [] }
}

export class Box extends HeadlessComponent {
  constructor(..._args: unknown[]) { super() }
}

export class Container extends HeadlessComponent {
  constructor(..._args: unknown[]) { super() }
  override render(width?: number): string[] {
    return this.children.flatMap(child => {
      const component = child as { render?: (width?: number) => string[] }
      return typeof component.render === 'function' ? component.render(width) : []
    })
  }
}

export class Markdown extends Text {
  constructor(text = '', ..._rest: unknown[]) { super(text) }
}

export class Spacer extends HeadlessComponent {
  constructor(..._args: unknown[]) { super() }
}

export class Input extends HeadlessComponent {
  value = ''
  onSubmit?: (value: string) => void
  constructor(..._args: unknown[]) { super() }
  getValue() { return this.value }
  setValue(value: string) { this.value = String(value) }
  submit() { this.onSubmit?.(this.value) }
}

export class ScrollView extends Container {
  constructor(..._args: unknown[]) { super(..._args) }
  scrollTo(_options?: unknown): void {}
  scrollBy(_lines: number): void {}
  getScrollOffset(): number { return 0 }
}

export class MouseRegion extends HeadlessComponent {
  constructor(..._args: unknown[]) { super() }
}

export class Editor extends HeadlessComponent {
  onSubmit?: (text: string) => void
  onChange?: (text: string) => void
  disableSubmit = false
  borderColor = (text: string) => text
  private text = ''
  private paddingX = 0
  private autocompleteMaxVisible = 5
  constructor(..._args: unknown[]) { super() }
  getText() { return this.text }
  setText(text: string) { this.text = String(text) }
  addToHistory(_text: string): void {}
  setAutocompleteProvider(_provider: unknown): void {}
  getPaddingX() { return this.paddingX }
  setPaddingX(padding: number) { this.paddingX = padding }
  getAutocompleteMaxVisible() { return this.autocompleteMaxVisible }
  setAutocompleteMaxVisible(maxVisible: number) { this.autocompleteMaxVisible = maxVisible }
}

export class Loader extends Text {
  private running = false
  constructor(_ui?: unknown, _spinnerColorFn?: unknown, _messageColorFn?: unknown, message = '', _indicator?: unknown) {
    super(message)
  }
  start(): void { this.running = true }
  stop(): void { this.running = false }
  isRunning(): boolean { return this.running }
  setMessage(message: string): void { this.setText(message) }
  setIndicator(_indicator?: unknown): void {}
}

export class CancellableLoader extends Loader {
  onAbort?: () => void
  cancel(): void { this.onAbort?.() }
}

export class SelectList extends HeadlessComponent {
  onSelect?: (item: { value: string; label: string; description?: string }) => void
  onCancel?: () => void
  onSelectionChange?: (item: { value: string; label: string; description?: string }) => void
  private items: { value: string; label: string; description?: string }[]
  private selectedIndex = 0
  constructor(items: { value: string; label: string; description?: string }[] = [], _maxVisible = 10, _theme?: unknown, _layout?: unknown) {
    super()
    this.items = Array.isArray(items) ? [...items] : []
    this.capturesViewportInput = true
  }
  setFilter(filter: string): void {
    const needle = filter.trim().toLowerCase()
    if (!needle) return
    const index = this.items.findIndex(item => item.label.toLowerCase().includes(needle) || item.value.toLowerCase().includes(needle))
    if (index >= 0) this.selectedIndex = index
  }
  setSelectedIndex(index: number): void { this.selectedIndex = Math.max(0, index) }
  getSelectedItem() { return this.items[this.selectedIndex] ?? null }
  override render(): string[] { return this.items.map(item => item.label) }
}

export class SettingsList extends HeadlessComponent {
  private items: { id: string; label: string; description?: string; currentValue: string; values?: string[] }[]
  constructor(
    items: { id: string; label: string; description?: string; currentValue: string; values?: string[] }[] = [],
    _maxVisible = 10,
    _theme?: unknown,
    private onChange?: (id: string, newValue: string) => void,
    private onCancel?: () => void,
    _options?: unknown,
  ) {
    super()
    this.items = Array.isArray(items) ? items.map(item => ({ ...item })) : []
    this.capturesViewportInput = true
  }
  updateValue(id: string, newValue: string): void {
    const item = this.items.find(entry => entry.id === id)
    if (item) item.currentValue = newValue
  }
  selectItem(_id: string): void {}
  setValue(id: string, value: string): void {
    this.updateValue(id, value)
    this.onChange?.(id, value)
  }
  cancel(): void { this.onCancel?.() }
  override render(): string[] {
    return this.items.map(item => `${item.label}: ${item.currentValue}`)
  }
}

export class TruncatedText extends Text {
  constructor(text = '', ..._rest: unknown[]) { super(text) }
}

export class HStack extends Container {
  constructor(..._args: unknown[]) { super(..._args) }
}

export class VStack extends Container {
  constructor(..._args: unknown[]) { super(..._args) }
}

export class Image extends HeadlessComponent {
  constructor(..._args: unknown[]) { super() }
}

export function setImageTranscoder(_transcoder: unknown): void {}

export class TUI extends HeadlessComponent {
  terminal = { columns: 80, rows: 24 }
  requestRender(): void {}
  start(): void {}
  stop(): void {}
  setFocus(_component: unknown): void {}
}

export class TuiMainScreen extends TUI {
  constructor(..._args: unknown[]) { super() }
}

export class TuiAltScreen extends TUI {
  constructor(..._args: unknown[]) { super() }
}

export class ProcessTerminal {
  columns = 80
  rows = 24
  write(_data: string): void {}
  start(_onInput: (data: string) => void): void {}
  stop(): void {}
}

export class StdinBuffer {
  constructor(..._args: unknown[]) {}
  on(_event: string, _listener: (...args: unknown[]) => void): void {}
  destroy(): void {}
}

export class CombinedAutocompleteProvider {
  constructor(..._args: unknown[]) {}
}

export function getNativeClipboard(): { read: () => Promise<string>; write: (text: string) => Promise<void> } {
  return { read: async () => '', write: async () => {} }
}

export function renderLatex(text: string): string {
  return String(text ?? '')
}

export function formatProgramResume(_command: string): string { return '' }
export function formatProgramResumeClear(_command: string): string { return '' }
export function takeProgramResumeToken(): string | undefined { return undefined }
export function formatProgramStatus(status: string): string { return String(status ?? '') }
export function isAppleTerminalSession(): boolean { return false }
export function parseTerminalColorSchemeReport(_data: string): undefined { return undefined }
export function getGraphemeSegmenter(): Intl.Segmenter { return new Intl.Segmenter(undefined, { granularity: 'grapheme' }) }
export function getWordSegmenter(): Intl.Segmenter { return new Intl.Segmenter(undefined, { granularity: 'word' }) }
