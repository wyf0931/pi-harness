import {
  DEFAULT_EXTERNAL_AGENTS_SETTINGS,
  EXTERNAL_EFFORT_LEVELS,
  EXTERNAL_ENGINE_IDS,
  EXTERNAL_PERMISSION_MODES,
  externalProfileId,
  parseExternalEngineId,
} from '../../protocol/index.ts'
import type {
  AgentProfile,
  ExternalAgentsGlobalUpdateInput,
  ExternalAgentsOverview,
  ExternalAgentsSettings,
  ExternalEffortLevel,
  ExternalEngineConfig,
  ExternalEngineDetection,
  ExternalEngineId,
  ExternalEnginePublicConfig,
  ExternalEngineTestCheck,
  ExternalEngineTestResult,
  ExternalEngineUpdateInput,
  ExternalEngineView,
  ExternalPermissionMode,
} from '../../protocol/index.ts'
import type { PreferenceStore } from '../preferences.ts'
import { redactTextFields, sensitiveField } from '../redaction.ts'
import { antigravityDriver } from './drivers/antigravity.ts'
import { claudeCodeDriver } from './drivers/claude-code.ts'
import { codexDriver } from './drivers/codex.ts'
import { piCliDriver } from './drivers/pi-cli.ts'
import { ExternalLiveTracker } from './bridge.ts'
import { resolveCliExecutable } from './probe.ts'
import { ExternalAgentSupervisor } from './supervisor.ts'
import type { ActiveExternalRunInfo } from './supervisor.ts'
import type {
  ExternalAgentDriver,
  ExternalExecutionRequest,
  ExternalExecutionResult,
  ResolvedEngineConfig,
} from './types.ts'

const DETECTION_CACHE_TTL_MS = 60_000

function isPermissionMode(value: unknown): value is ExternalPermissionMode {
  return typeof value === 'string' && (EXTERNAL_PERMISSION_MODES as readonly string[]).includes(value)
}

function isEffortLevel(value: unknown): value is ExternalEffortLevel {
  return typeof value === 'string' && (EXTERNAL_EFFORT_LEVELS as readonly string[]).includes(value)
}

export function normalizeExternalAgentsSettings(raw?: Partial<ExternalAgentsSettings>): ExternalAgentsSettings {
  const defaultPermissionMode = isPermissionMode(raw?.defaultPermissionMode)
    ? raw.defaultPermissionMode
    : DEFAULT_EXTERNAL_AGENTS_SETTINGS.defaultPermissionMode
  const maxConcurrent = typeof raw?.maxConcurrent === 'number' && Number.isFinite(raw.maxConcurrent)
    ? Math.max(1, Math.min(8, Math.floor(raw.maxConcurrent)))
    : DEFAULT_EXTERNAL_AGENTS_SETTINGS.maxConcurrent
  const defaultTimeoutMs = typeof raw?.defaultTimeoutMs === 'number' && Number.isFinite(raw.defaultTimeoutMs)
    ? Math.max(10_000, Math.min(3_600_000, Math.floor(raw.defaultTimeoutMs)))
    : DEFAULT_EXTERNAL_AGENTS_SETTINGS.defaultTimeoutMs
  const engines: Partial<Record<ExternalEngineId, ExternalEngineConfig>> = {}
  const rawEngines = raw?.engines && typeof raw.engines === 'object' ? raw.engines : {}
  for (const id of EXTERNAL_ENGINE_IDS) {
    const item = rawEngines[id]
    if (!item || typeof item !== 'object') continue
    const extraArgs = Array.isArray(item.extraArgs)
      ? item.extraArgs
        .filter((arg): arg is string => typeof arg === 'string')
        .map(arg => arg.trim())
        .filter(Boolean)
        .slice(0, 64)
      : undefined
    const envEntries: Record<string, string> = {}
    if (item.env && typeof item.env === 'object') {
      for (const [k, v] of Object.entries(item.env)) {
        if (typeof v !== 'string') continue
        const trimmedKey = k.trim()
        if (!trimmedKey || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmedKey)) continue
        envEntries[trimmedKey] = v
      }
    }
    const timeoutMs = typeof item.timeoutMs === 'number' && Number.isFinite(item.timeoutMs)
      ? Math.max(10_000, Math.min(3_600_000, Math.floor(item.timeoutMs)))
      : undefined
    engines[id] = {
      enabled: Boolean(item.enabled),
      ...(typeof item.command === 'string' && item.command.trim() ? { command: item.command.trim() } : {}),
      ...(typeof item.model === 'string' && item.model.trim() ? { model: item.model.trim() } : {}),
      ...(isEffortLevel(item.effort) && item.effort !== 'default' ? { effort: item.effort } : {}),
      ...(isPermissionMode(item.permissionMode) ? { permissionMode: item.permissionMode } : {}),
      ...(extraArgs?.length ? { extraArgs } : {}),
      ...(Object.keys(envEntries).length ? { env: envEntries } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    }
  }
  return {
    defaultPermissionMode,
    maxConcurrent,
    defaultTimeoutMs,
    engines,
  }
}

function maskEnvPreview(env: Record<string, string> | undefined): { envKeys: string[]; envPreview: Record<string, string> } {
  const entries = Object.entries(env ?? {}).sort(([a], [b]) => a.localeCompare(b))
  const envKeys = entries.map(([key]) => key)
  const envPreview: Record<string, string> = {}
  for (const [key, value] of entries) {
    envPreview[key] = sensitiveField.test(key) ? '***' : redactTextFields(value).slice(0, 120)
  }
  return { envKeys, envPreview }
}

export type ExternalAgentsManagerOptions = {
  drivers?: readonly ExternalAgentDriver[]
  env?: NodeJS.ProcessEnv
  homeDir?: string
}

export class ExternalAgentsManager {
  private readonly store: PreferenceStore
  private readonly drivers = new Map<ExternalEngineId, ExternalAgentDriver>()
  private readonly detectionCache = new Map<ExternalEngineId, { command: string; detection: ExternalEngineDetection }>()
  private readonly supervisor: ExternalAgentSupervisor
  readonly liveTracker = new ExternalLiveTracker()
  private readonly detectEnv?: NodeJS.ProcessEnv
  private readonly homeDir?: string

  constructor(store: PreferenceStore, options: ExternalAgentsManagerOptions = {}) {
    this.store = store
    this.detectEnv = options.env
    this.homeDir = options.homeDir
    const initialDrivers = options.drivers ?? [
      antigravityDriver,
      codexDriver,
      claudeCodeDriver,
      piCliDriver,
    ]
    for (const driver of initialDrivers) {
      this.drivers.set(driver.id, driver)
    }
    this.supervisor = new ExternalAgentSupervisor(() => this.settings().maxConcurrent)
  }

  registerDriver(driver: ExternalAgentDriver): void {
    this.drivers.set(driver.id, driver)
    this.detectionCache.delete(driver.id)
  }

  getDriver(id: ExternalEngineId): ExternalAgentDriver | undefined {
    return this.drivers.get(id)
  }

  listDrivers(): ExternalAgentDriver[] {
    return EXTERNAL_ENGINE_IDS
      .map(id => this.drivers.get(id))
      .filter((driver): driver is ExternalAgentDriver => Boolean(driver))
  }

  settings(): ExternalAgentsSettings {
    return normalizeExternalAgentsSettings(this.store.read().externalAgents)
  }

  resolveEngineConfig(id: ExternalEngineId): ResolvedEngineConfig {
    const driver = this.drivers.get(id)
    if (!driver) throw new Error(`Unknown external agent driver "${id}".`)
    const all = this.settings()
    const stored = all.engines[id]
    return {
      id,
      enabled: Boolean(stored?.enabled),
      command: stored?.command?.trim() || driver.defaultCommand,
      ...(stored?.model?.trim() ? { model: stored.model.trim() } : {}),
      effort: stored?.effort ?? 'default',
      permissionMode: stored?.permissionMode ?? all.defaultPermissionMode,
      extraArgs: [...(stored?.extraArgs ?? [])],
      env: { ...stored?.env },
      timeoutMs: stored?.timeoutMs ?? all.defaultTimeoutMs,
    }
  }

  private publicConfigOf(id: ExternalEngineId): ExternalEnginePublicConfig {
    const all = this.settings()
    const stored = all.engines[id]
    const resolved = this.resolveEngineConfig(id)
    const { envKeys, envPreview } = maskEnvPreview(stored?.env)
    return {
      enabled: resolved.enabled,
      command: resolved.command,
      model: resolved.model ?? '',
      effort: resolved.effort ?? 'default',
      permissionMode: stored?.permissionMode ?? 'inherit',
      effectivePermissionMode: resolved.permissionMode,
      extraArgs: resolved.extraArgs,
      envKeys,
      envPreview,
      ...(stored?.timeoutMs !== undefined ? { timeoutMs: stored.timeoutMs } : {}),
    }
  }

  async detectEngine(id: ExternalEngineId, force = false, includeModels = false): Promise<ExternalEngineDetection> {
    const driver = this.drivers.get(id)
    if (!driver) {
      return {
        installStatus: 'error',
        authStatus: 'unknown',
        models: [],
        checkedAt: Date.now(),
        error: `Unknown external engine "${id}".`,
      }
    }
    const cfg = this.resolveEngineConfig(id)
    const cached = this.detectionCache.get(id)
    if (!force && !includeModels && cached && cached.command === cfg.command && (Date.now() - cached.detection.checkedAt) < DETECTION_CACHE_TTL_MS) {
      return cached.detection
    }
    try {
      const detection = await driver.detect({
        command: cfg.command,
        env: this.detectEnv,
        homeDir: this.homeDir,
        includeModels,
      })
      this.detectionCache.set(id, { command: cfg.command, detection })
      return detection
    } catch (error) {
      const detection: ExternalEngineDetection = {
        installStatus: 'error',
        authStatus: 'unknown',
        models: [],
        checkedAt: Date.now(),
        error: redactTextFields(error instanceof Error ? error.message : String(error)).slice(0, 240),
      }
      this.detectionCache.set(id, { command: cfg.command, detection })
      return detection
    }
  }

  async refreshModels(id: ExternalEngineId): Promise<ExternalEngineView> {
    const driver = this.drivers.get(id)
    if (!driver) throw new Error(`Unknown external engine "${id}".`)
    const detection = await this.detectEngine(id, true, true)
    if (detection.installStatus === 'installed' && driver.listModels) {
      const cfg = this.resolveEngineConfig(id)
      const models = await driver.listModels({
        command: cfg.command,
        env: this.detectEnv,
        homeDir: this.homeDir,
        includeModels: true,
      }).catch(() => detection.models)
      const updated: ExternalEngineDetection = { ...detection, models, checkedAt: Date.now() }
      this.detectionCache.set(id, { command: cfg.command, detection: updated })
    }
    return this.viewOf(id, false)
  }

  async viewOf(id: ExternalEngineId, forceRefresh = false): Promise<ExternalEngineView> {
    const driver = this.drivers.get(id)
    if (!driver) throw new Error(`Unknown external engine "${id}".`)
    const detection = await this.detectEngine(id, forceRefresh)
    const resolved = this.resolveEngineConfig(id)
    return {
      id: driver.id,
      profileId: externalProfileId(driver.id),
      displayName: driver.displayName,
      vendor: driver.vendor,
      description: driver.description,
      defaultCommand: driver.defaultCommand,
      loginHint: driver.loginHint,
      installHint: driver.installHint,
      homepage: driver.homepage,
      ...(driver.sandboxNote ? { sandboxNote: driver.sandboxNote } : {}),
      capabilities: { ...driver.capabilities, permissionModes: [...driver.capabilities.permissionModes] },
      recommendedArgs: [...driver.recommendedArgs],
      detection,
      config: this.publicConfigOf(id),
      commandPreview: driver.formatCommandPreview(resolved),
    }
  }

  async overview(forceRefresh = false): Promise<ExternalAgentsOverview> {
    const settings = this.settings()
    const engines = await Promise.all(this.listDrivers().map(driver => this.viewOf(driver.id, forceRefresh)))
    const detectedCount = engines.filter(engine => engine.detection.installStatus === 'installed').length
    const enabledCount = engines.filter(engine => engine.config.enabled).length
    return {
      defaultPermissionMode: settings.defaultPermissionMode,
      maxConcurrent: settings.maxConcurrent,
      defaultTimeoutMs: settings.defaultTimeoutMs,
      detectedCount,
      enabledCount,
      engines,
    }
  }

  async updateGlobal(input: ExternalAgentsGlobalUpdateInput): Promise<ExternalAgentsOverview> {
    await this.store.update(draft => {
      const current = normalizeExternalAgentsSettings(draft.externalAgents)
      draft.externalAgents = normalizeExternalAgentsSettings({
        ...current,
        ...(input.defaultPermissionMode !== undefined ? { defaultPermissionMode: input.defaultPermissionMode } : {}),
        ...(input.maxConcurrent !== undefined ? { maxConcurrent: input.maxConcurrent } : {}),
        ...(input.defaultTimeoutMs !== undefined ? { defaultTimeoutMs: input.defaultTimeoutMs } : {}),
      })
    })
    return this.overview(false)
  }

  async updateEngine(id: ExternalEngineId, input: ExternalEngineUpdateInput): Promise<ExternalAgentsOverview> {
    const driver = this.drivers.get(id)
    if (!driver) throw new Error(`Unknown external engine "${id}".`)
    let commandChanged = false
    await this.store.update(draft => {
      const current = normalizeExternalAgentsSettings(draft.externalAgents)
      const prev = current.engines[id] ?? { enabled: false }
      const nextEnv = { ...prev.env }
      if (input.removeEnvKeys?.length) {
        for (const key of input.removeEnvKeys) delete nextEnv[key]
      }
      if (input.env) {
        for (const [k, v] of Object.entries(input.env)) {
          const trimmedKey = k.trim()
          if (!trimmedKey || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmedKey)) continue
          nextEnv[trimmedKey] = v
        }
      }
      const nextCommand = input.command !== undefined ? input.command.trim() : prev.command
      if (nextCommand !== prev.command) commandChanged = true
      const nextConfig: ExternalEngineConfig = {
        enabled: input.enabled !== undefined ? input.enabled : prev.enabled,
        ...(nextCommand ? { command: nextCommand } : {}),
        ...(input.model !== undefined
          ? (input.model.trim() ? { model: input.model.trim() } : {})
          : (prev.model ? { model: prev.model } : {})),
        ...(input.effort !== undefined
          ? (input.effort !== 'default' ? { effort: input.effort } : {})
          : (prev.effort ? { effort: prev.effort } : {})),
        ...(input.permissionMode !== undefined
          ? (input.permissionMode !== 'inherit' ? { permissionMode: input.permissionMode } : {})
          : (prev.permissionMode ? { permissionMode: prev.permissionMode } : {})),
        ...(input.extraArgs !== undefined
          ? (input.extraArgs.length ? { extraArgs: input.extraArgs.map(arg => arg.trim()).filter(Boolean) } : {})
          : (prev.extraArgs?.length ? { extraArgs: prev.extraArgs } : {})),
        ...(Object.keys(nextEnv).length ? { env: nextEnv } : {}),
        ...(input.timeoutMs !== undefined
          ? (input.timeoutMs !== null ? { timeoutMs: input.timeoutMs } : {})
          : (prev.timeoutMs !== undefined ? { timeoutMs: prev.timeoutMs } : {})),
      }
      draft.externalAgents = normalizeExternalAgentsSettings({
        ...current,
        engines: {
          ...current.engines,
          [id]: nextConfig,
        },
      })
    })
    if (commandChanged) {
      this.detectionCache.delete(id)
      await this.detectEngine(id, true, false)
    }
    return this.overview(false)
  }

  async testEngine(id: ExternalEngineId): Promise<ExternalEngineTestResult> {
    const driver = this.drivers.get(id)
    if (!driver) {
      return {
        ok: false,
        engineId: id,
        detail: `Unknown external engine "${id}".`,
        commandPreview: id,
        checks: [{ name: 'driver', passed: false, detail: `Unknown engine "${id}".` }],
      }
    }
    const cfg = this.resolveEngineConfig(id)
    const commandPreview = driver.formatCommandPreview(cfg)
    const checks: ExternalEngineTestCheck[] = []
    const resolved = resolveCliExecutable(cfg.command, { env: this.detectEnv, homeDir: this.homeDir })
    checks.push({
      name: 'executable',
      passed: resolved.found,
      detail: resolved.found
        ? `Found ${resolved.resolvedPath}`
        : `Command "${cfg.command}" not found on PATH. ${driver.installHint}`,
    })
    if (!resolved.found) {
      return {
        ok: false,
        engineId: id,
        detail: checks[0].detail,
        commandPreview,
        checks,
      }
    }
    const detection = await this.detectEngine(id, true, true)
    checks.push({
      name: 'version',
      passed: Boolean(detection.version),
      detail: detection.version ? `Version ${detection.version}` : 'Could not determine CLI version.',
    })
    const authPassed = detection.authStatus === 'ready'
    checks.push({
      name: 'authentication',
      passed: authPassed,
      detail: authPassed
        ? (detection.authDetail || 'Local CLI authentication ready.')
        : (detection.authDetail || `Sign in via \`${driver.loginHint}\`.`),
    })
    checks.push({
      name: 'command',
      passed: true,
      detail: `${commandPreview} (${cfg.permissionMode})`,
    })
    const ok = checks.every(check => check.passed)
    return {
      ok,
      engineId: id,
      detail: ok
        ? `${driver.displayName} is ready (${cfg.permissionMode}).`
        : checks.find(check => !check.passed)?.detail ?? `${driver.displayName} check failed.`,
      commandPreview,
      checks,
    }
  }

  listEnabledEngines(): Array<{ driver: ExternalAgentDriver; config: ResolvedEngineConfig; profileId: string }> {
    return this.listDrivers()
      .map(driver => ({
        driver,
        config: this.resolveEngineConfig(driver.id),
        profileId: externalProfileId(driver.id),
      }))
      .filter(entry => entry.config.enabled)
  }

  asVirtualProfile(id: ExternalEngineId): AgentProfile | undefined {
    const driver = this.drivers.get(id)
    if (!driver) return undefined
    const cfg = this.resolveEngineConfig(id)
    return {
      id: externalProfileId(id),
      name: driver.displayName,
      description: `[External CLI · ${driver.vendor} · ${cfg.permissionMode}] ${driver.description}`,
      instructions: '',
      skillIds: [],
      extensionIds: [],
      mcpServers: [],
    }
  }

  findExternalProfile(profileId: string, includeDisabled = false): AgentProfile | undefined {
    const engineId = parseExternalEngineId(profileId)
    if (!engineId) return undefined
    const cfg = this.resolveEngineConfig(engineId)
    if (!includeDisabled && !cfg.enabled) return undefined
    return this.asVirtualProfile(engineId)
  }

  resolveTarget(query: string): { driver: ExternalAgentDriver; config: ResolvedEngineConfig; profileId: string } | undefined {
    const trimmed = query.trim()
    if (!trimmed) return undefined
    const lower = trimmed.toLowerCase()
    const byId = parseExternalEngineId(trimmed)
    if (byId) {
      const driver = this.drivers.get(byId)
      if (!driver) return undefined
      return { driver, config: this.resolveEngineConfig(byId), profileId: externalProfileId(byId) }
    }
    for (const driver of this.listDrivers()) {
      if (
        driver.displayName.toLowerCase() === lower
        || driver.defaultCommand.toLowerCase() === lower
        || externalProfileId(driver.id).toLowerCase() === lower
      ) {
        return { driver, config: this.resolveEngineConfig(driver.id), profileId: externalProfileId(driver.id) }
      }
    }
    return undefined
  }

  async execute(engineId: ExternalEngineId, req: ExternalExecutionRequest): Promise<ExternalExecutionResult> {
    const driver = this.drivers.get(engineId)
    if (!driver) {
      return {
        ok: false,
        status: 'failed',
        engineId,
        engineName: engineId,
        text: '',
        error: `Unknown external agent "${engineId}".`,
        exitCode: null,
        durationMs: 0,
        commandPreview: engineId,
      }
    }
    const cfg = this.resolveEngineConfig(engineId)
    if (!cfg.enabled) {
      return {
        ok: false,
        status: 'failed',
        engineId,
        engineName: driver.displayName,
        text: '',
        error: `External CLI "${driver.displayName}" is disabled. Enable it in Agents → Local CLIs first.`,
        exitCode: null,
        durationMs: 0,
        commandPreview: driver.formatCommandPreview(cfg),
      }
    }
    return this.supervisor.execute(driver, cfg, req)
  }

  activeRuns(): ActiveExternalRunInfo[] {
    return this.supervisor.activeRuns()
  }

  async close(): Promise<void> {
    await this.supervisor.close()
  }
}
