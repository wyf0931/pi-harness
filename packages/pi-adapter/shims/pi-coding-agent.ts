import { homedir } from 'node:os'
import { extname, join } from 'node:path'

export const CONFIG_DIR_NAME = '.pi'
export const VERSION = '1.10.0'
export const DEFAULT_MAX_LINES = 2000
export const DEFAULT_MAX_BYTES = 51_200
export const DEFAULT_COMPACTION_SETTINGS = {}
export const CURRENT_SESSION_VERSION = 3
export const VIRTUAL_MODEL_STATE_ENTRY = 'virtual-model-state'
export const SHELL_COMMAND_ENV_VAR = 'PI_SHELL'

export function getAgentDir(): string {
  return process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent')
}

export function getDocsPath(): string { return '' }
export function getExamplesPath(): string { return '' }
export function getPackageDir(): string { return '' }
export function getReadmePath(): string { return '' }

export function defineTool<T>(tool: T): T {
  return tool
}

export function convertToLlm<T>(messages: T): T {
  return messages
}

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

export function truncateHead(text: string, options: { maxLines?: number; maxBytes?: number } = {}) {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const lines = String(text ?? '').split(/\r?\n/)
  const kept: string[] = []
  let bytes = 0
  let truncatedBy: 'lines' | 'bytes' | null = null
  for (const line of lines) {
    const lineBytes = Buffer.byteLength(line) + (kept.length ? 1 : 0)
    if (kept.length >= maxLines) { truncatedBy = 'lines'; break }
    if (bytes + lineBytes > maxBytes) { truncatedBy = 'bytes'; break }
    kept.push(line)
    bytes += lineBytes
  }
  return {
    content: kept.join('\n'),
    truncated: truncatedBy !== null,
    truncatedBy,
    totalLines: lines.length,
    totalBytes: Buffer.byteLength(String(text ?? '')),
    outputLines: kept.length,
    outputBytes: bytes,
    firstLineExceedsLimit: kept.length === 0 && lines.length > 0 && truncatedBy === 'bytes',
    maxLines,
    maxBytes,
  }
}

export function truncateTail(text: string, options: { maxLines?: number; maxBytes?: number } = {}) {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const lines = String(text ?? '').split(/\r?\n/)
  const kept: string[] = []
  let bytes = 0
  let truncatedBy: 'lines' | 'bytes' | null = null
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    const lineBytes = Buffer.byteLength(line) + (kept.length ? 1 : 0)
    if (kept.length >= maxLines) { truncatedBy = 'lines'; break }
    if (bytes + lineBytes > maxBytes) { truncatedBy = 'bytes'; break }
    kept.unshift(line)
    bytes += lineBytes
  }
  return {
    content: kept.join('\n'),
    truncated: truncatedBy !== null,
    truncatedBy,
    totalLines: lines.length,
    totalBytes: Buffer.byteLength(String(text ?? '')),
    outputLines: kept.length,
    outputBytes: bytes,
    lastLinePartial: false,
    maxLines,
    maxBytes,
  }
}

export function truncateLine(text: string, maxWidth: number): string {
  const value = String(text ?? '')
  return value.length > maxWidth ? value.slice(0, Math.max(0, maxWidth)) : value
}

export function keyText(key: string): string {
  return String(key ?? '')
}

export function keyHint(key: string, description: string): string {
  return `${key} ${description}`.trim()
}

export function rawKeyHint(key: string, description: string): string {
  return `${key} ${description}`.trim()
}

export function getLanguageFromPath(filePath: string): string | undefined {
  const ext = extname(filePath).toLowerCase().slice(1)
  return ext || undefined
}

export function highlightCode(code: string): string[] {
  return String(code ?? '').split(/\r?\n/)
}

export function getMarkdownTheme(): Record<string, (text: string) => string> {
  const id = (text: string) => text
  return new Proxy({}, { get: () => id })
}

export function getSelectListTheme(): Record<string, ((text: string) => string) | string> {
  const id = (text: string) => text
  return {
    selectedPrefix: id,
    selectedText: id,
    description: id,
    scrollInfo: id,
    noMatch: id,
    cursor: '',
  }
}

export function getSettingsListTheme(): Record<string, ((text: string, selected: boolean) => string) | string> {
  const id = (text: string) => text
  return {
    label: id,
    value: id,
    description: id,
    cursor: '>',
    hint: id,
  }
}

export function initTheme(_themeName?: string, _enableWatcher?: boolean): void {}

export function getAvailableThemes(): string[] { return [] }

export function getAvailableThemesWithPaths(): { name: string; path: string | undefined }[] { return [] }

export function getThemeByName(_name: string): Theme | undefined { return undefined }

export function setTheme(_name: string, _enableWatcher?: boolean): { success: boolean; error?: string } {
  return { success: false, error: 'TUI themes are unavailable in headless mode.' }
}

export class Theme {
  readonly name?: string
  readonly sourcePath?: string
  constructor(..._args: unknown[]) {}
  style(text: string, _options: unknown): string { return String(text ?? '') }
  fg(_color: string, text: string): string { return String(text ?? '') }
  bg(_color: string, text: string): string { return String(text ?? '') }
  bold(text: string): string { return String(text ?? '') }
  italic(text: string): string { return String(text ?? '') }
  underline(text: string): string { return String(text ?? '') }
  inverse(text: string): string { return String(text ?? '') }
  strikethrough(text: string): string { return String(text ?? '') }
  getFgAnsi(_color: string): string { return '' }
  getBgAnsi(_color: string): string { return '' }
  getColorMode(): 'truecolor' { return 'truecolor' }
  getThinkingBorderColor(_level: string): (text: string) => string { return (text: string) => text }
  getBashModeBorderColor(): (text: string) => string { return (text: string) => text }
}

export function notifyTerminal(_message: string): void {}

export class DynamicBorder {
  private readonly color: (text: string) => string
  constructor(color?: (text: string) => string) {
    this.color = color ?? ((text: string) => text)
  }
  invalidate(): void {}
  render(width: number): string[] {
    return [this.color('─'.repeat(Math.max(1, width)))]
  }
}

export class KeybindingsManager {
  constructor(..._args: unknown[]) {}
  matches(_data: string, _keybinding: string): boolean { return false }
  getKeys(_keybinding: string): string[] { return [] }
  getDefinition(_keybinding: string): { defaultKeys: string | string[]; description?: string } {
    return { defaultKeys: [] }
  }
  getConflicts(): Record<string, unknown>[] { return [] }
  setUserBindings(_bindings: unknown): void {}
  getUserBindings(): Record<string, unknown> { return {} }
  getResolvedBindings(): Record<string, unknown> { return {} }
}

class HeadlessComponent {
  children: unknown[] = []
  focused = false
  render(_width?: number): string[] { return [] }
  invalidate(): void {}
  dispose(): void {}
  addChild(child: unknown): void { this.children.push(child) }
  removeChild(child: unknown): void { this.children = this.children.filter(item => item !== child) }
  clear(): void { this.children = [] }
}

export class ArminComponent extends HeadlessComponent {}
export class AssistantMessageComponent extends HeadlessComponent {}
export class BashExecutionComponent extends HeadlessComponent {}
export class BorderedLoader extends HeadlessComponent {}
export class BranchSummaryMessageComponent extends HeadlessComponent {}
export class CompactionSummaryMessageComponent extends HeadlessComponent {}
export class CustomEditor extends HeadlessComponent {}
export class CustomMessageComponent extends HeadlessComponent {}
export class ExtensionEditorComponent extends HeadlessComponent {}
export class ExtensionInputComponent extends HeadlessComponent {}
export class ExtensionSelectorComponent extends HeadlessComponent {}
export class FooterComponent extends HeadlessComponent {}
export class LoginDialogComponent extends HeadlessComponent {}
export class ModelSelectorComponent extends HeadlessComponent {}
export class OAuthSelectorComponent extends HeadlessComponent {}
export class SessionSelectorComponent extends HeadlessComponent {}
export class SettingsSelectorComponent extends HeadlessComponent {}
export class ShowImagesSelectorComponent extends HeadlessComponent {}
export class SkillInvocationMessageComponent extends HeadlessComponent {}
export class ThemeSelectorComponent extends HeadlessComponent {}
export class ThinkingSelectorComponent extends HeadlessComponent {}
export class ToolExecutionComponent extends HeadlessComponent {}
export class TreeSelectorComponent extends HeadlessComponent {}
export class UserMessageComponent extends HeadlessComponent {}
export class UserMessageSelectorComponent extends HeadlessComponent {}

export function renderDiff(_options: unknown): string[] { return [] }

export function truncateToVisualLines(text: string, _maxLines: number): { lines: string[]; visualLineCount: number } {
  const lines = String(text ?? '').split(/\r?\n/)
  return { lines, visualLineCount: lines.length }
}

export function createReadOnlyTools(): Record<string, unknown>[] { return [] }
export function createCodingTools(): Record<string, unknown>[] { return [] }
export function createReadTool(..._args: unknown[]): Record<string, unknown> { return {} }
export function createWriteTool(..._args: unknown[]): Record<string, unknown> { return {} }
export function createEditTool(..._args: unknown[]): Record<string, unknown> { return {} }
export function createBashTool(..._args: unknown[]): Record<string, unknown> { return {} }
export function createFindTool(..._args: unknown[]): Record<string, unknown> { return {} }
export function createGrepTool(..._args: unknown[]): Record<string, unknown> { return {} }
export function createLsTool(..._args: unknown[]): Record<string, unknown> { return {} }
export function createPowerShellTool(..._args: unknown[]): Record<string, unknown> { return {} }
export function createBashToolDefinition(..._args: unknown[]): Record<string, unknown> { return {} }
export function createEditToolDefinition(..._args: unknown[]): Record<string, unknown> { return {} }
export function createFindToolDefinition(..._args: unknown[]): Record<string, unknown> { return {} }
export function createGrepToolDefinition(..._args: unknown[]): Record<string, unknown> { return {} }
export function createLsToolDefinition(..._args: unknown[]): Record<string, unknown> { return {} }
export function createPowerShellToolDefinition(..._args: unknown[]): Record<string, unknown> { return {} }
export function createReadToolDefinition(..._args: unknown[]): Record<string, unknown> { return {} }
export function createWriteToolDefinition(..._args: unknown[]): Record<string, unknown> { return {} }
export function createLocalBashOperations(..._args: unknown[]): Record<string, unknown> { return {} }
export function createLocalPowerShellOperations(..._args: unknown[]): Record<string, unknown> { return {} }

export function createEventBus() {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>()
  return {
    on(event: string, listener: (...args: unknown[]) => void) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {
        const current = listeners.get(event)
        if (current) listeners.set(event, current.filter(item => item !== listener))
      }
    },
    emit(event: string, ...args: unknown[]) {
      for (const listener of listeners.get(event) ?? []) listener(...args)
    },
  }
}

export class SessionManager {
  private entries: unknown[] = []
  private sessionId = 'in-memory'
  static inMemory() {
    return new SessionManager()
  }
  getEntries() { return this.entries }
  getBranch() { return this.entries }
  getSessionId() { return this.sessionId }
  getSessionFile() { return undefined }
  getCwd() { return process.cwd() }
  getLeafId() { return null }
  getLeafEntry() { return undefined }
  getEntry(_id: string) { return undefined }
  getHeader() { return { type: 'session', version: CURRENT_SESSION_VERSION, id: this.sessionId, timestamp: new Date().toISOString(), cwd: process.cwd() } }
}

export class AgentSession {
  sessionManager = SessionManager.inMemory()
  async compact(..._args: unknown[]): Promise<undefined> {
    return undefined
  }
}

export class AgentSessionRuntime {
  sessionManager = SessionManager.inMemory()
}

export class ModelRegistry {
  getApiKey = async () => undefined
  getAvailable = () => []
  getAll = () => []
  find = () => undefined
  isUsingOAuth = () => false
}

export class ModelRuntime {
  async getApiKey(): Promise<undefined> { return undefined }
}

export class CredentialSynchronizationError extends Error {}

export class DefaultPackageManager {}
export class DefaultResourceLoader {}
export class ExtensionRunner {}
export class ProjectTrustStore {}
export class SettingsManager {}
export class RpcClient {}
export class InteractiveMode {}

export async function main(): Promise<void> {}
export async function runPrintMode(): Promise<void> {}
export async function runRpcMode(): Promise<void> {}

export function createExtensionRuntime(..._args: unknown[]): Record<string, unknown> { return {} }
export function discoverAndLoadExtensions(..._args: unknown[]): Promise<never[]> { return Promise.resolve([]) }
export function wrapRegisteredTool<T>(tool: T): T { return tool }
export function wrapRegisteredTools<T>(tools: T): T { return tools }
export function isBashToolResult(_result: unknown): boolean { return false }
export function isEditToolResult(_result: unknown): boolean { return false }
export function isFindToolResult(_result: unknown): boolean { return false }
export function isGrepToolResult(_result: unknown): boolean { return false }
export function isLsToolResult(_result: unknown): boolean { return false }
export function isPowerShellToolResult(_result: unknown): boolean { return false }
export function isReadToolResult(_result: unknown): boolean { return false }
export function isToolCallEventType(_type: string, _event: unknown): boolean { return false }
export function isWriteToolResult(_result: unknown): boolean { return false }

export function parseArgs(_args: string[]): Record<string, unknown> { return {} }
export function parseSkillBlock(text: string): { name?: string; content: string } { return { content: String(text ?? '') } }
export function readStoredCredential(_provider: string): Promise<undefined> { return Promise.resolve(undefined) }
export function calculateContextTokens(_messages: unknown[]): number { return 0 }
export function collectEntriesForBranchSummary(): never[] { return [] }
export function compact(): Promise<undefined> { return Promise.resolve(undefined) }
export function estimateTokens(text: string): number { return Math.ceil(String(text ?? '').length / 4) }
export function findCutPoint(): undefined { return undefined }
export function findTurnStartIndex(): undefined { return undefined }
export function generateBranchSummary(): Promise<undefined> { return Promise.resolve(undefined) }
export function generateSummary(): Promise<undefined> { return Promise.resolve(undefined) }
export function generateSummaryWithUsage(): Promise<undefined> { return Promise.resolve(undefined) }
export function getLastAssistantUsage(): undefined { return undefined }
export function prepareBranchEntries(): never[] { return [] }
export function serializeConversation(messages: unknown[]): string { return JSON.stringify(messages ?? []) }
export function shouldCompact(_tokens: number, _limit: number): boolean { return false }
export function resolveCliModel(): undefined { return undefined }
export function resolveModelScopeWithDiagnostics(): { models: never[]; diagnostics: never[] } { return { models: [], diagnostics: [] } }
export function loadProjectContextFiles(): never[] { return [] }
export function createAgentSession(): Promise<Record<string, unknown>> { return Promise.resolve({}) }
export function createAgentSessionFromServices(): Promise<Record<string, unknown>> { return Promise.resolve({}) }
export function createAgentSessionRuntime(): Promise<Record<string, unknown>> { return Promise.resolve({}) }
export function createAgentSessionServices(): Promise<Record<string, unknown>> { return Promise.resolve({}) }
export function buildContextEntries(): never[] { return [] }
export function buildSessionContext(): Record<string, unknown> { return {} }
export function buildSessionProjection(): Record<string, unknown> { return {} }
export function getLatestCompactionEntry(): undefined { return undefined }
export function migrateSessionEntries(entries: unknown[]): unknown[] { return entries }
export function parseSessionEntries(entries: unknown[]): unknown[] { return entries }
export function sessionEntryToContextMessages(): never[] { return [] }
export function formatSkillsForPrompt(): string { return '' }
export function loadSkills(): { skills: never[]; diagnostics: never[] } { return { skills: [], diagnostics: [] } }
export function loadSkillsFromDir(): { skills: never[]; diagnostics: never[] } { return { skills: [], diagnostics: [] } }
export function createSyntheticSourceInfo(path: string): { path: string; scope: string; source: string } {
  return { path, scope: 'user', source: 'local' }
}
export function generateDiffString(): string { return '' }
export function generateUnifiedPatch(): string { return '' }
export function formatReadLineRange(): string { return '' }
export function hasTrustRequiringProjectResources(): boolean { return false }
export function createCodemodeExtension(): Record<string, unknown> { return {} }
export function createMcpExtension(): Record<string, unknown> { return {} }
export function createToolSearchExtension(): Record<string, unknown> { return {} }
export function copyToClipboard(_text: string): Promise<void> { return Promise.resolve() }
export function parseFrontmatter(text: string): { frontmatter: Record<string, string>; body: string } {
  const source = String(text ?? '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source)
  if (!match) return { frontmatter: {}, body: source }
  const frontmatter: Record<string, string> = {}
  for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(':')
    if (separator <= 0) continue
    frontmatter[line.slice(0, separator).trim()] = line.slice(separator + 1).trim()
  }
  return { frontmatter, body: match[2] }
}
export function stripFrontmatter(text: string): string { return parseFrontmatter(text).body }
export function convertToPng(..._args: unknown[]): Promise<undefined> { return Promise.resolve(undefined) }
export function formatDimensionNote(..._args: unknown[]): string { return '' }
export function resizeImage(..._args: unknown[]): Promise<undefined> { return Promise.resolve(undefined) }
export function detectSupportedImageMimeTypeFromFile(): Promise<undefined> { return Promise.resolve(undefined) }
export function getPowerShellConfig(): Record<string, unknown> { return {} }
export function getShellConfig(): Record<string, unknown> { return {} }
export function withFileMutationQueue<T>(_path: string, operation: () => T | Promise<T>): Promise<T> {
  return Promise.resolve(operation())
}
