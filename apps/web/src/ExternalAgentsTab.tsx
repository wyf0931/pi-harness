import { useCallback, useEffect, useId, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react'
import { EXTERNAL_EFFORT_LEVELS, EXTERNAL_PERMISSION_MODES } from '../../../packages/protocol/index.ts'
import type {
  ExternalAgentsOverview,
  ExternalEffortLevel,
  ExternalEngineId,
  ExternalEngineTestResult,
  ExternalEngineUpdateInput,
  ExternalEngineView,
  ExternalPermissionMode,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText, FieldHelp } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

const PERMISSION_LABEL_KEYS: Record<ExternalPermissionMode, MessageKey> = {
  'read-only': 'externalAgents.permReadOnly',
  'workspace-write': 'externalAgents.permWorkspaceWrite',
  'full-access': 'externalAgents.permFullAccess',
}

const EFFORT_LABEL_KEYS: Record<ExternalEffortLevel, MessageKey> = {
  default: 'externalAgents.effortDefault',
  low: 'externalAgents.effortLow',
  medium: 'externalAgents.effortMedium',
  high: 'externalAgents.effortHigh',
  xhigh: 'externalAgents.effortXHigh',
  max: 'externalAgents.effortMax',
}

const CUSTOM_MODEL_SENTINEL = '__custom__'

function splitArgTokens(raw: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current)
        current = ''
      }
    } else {
      current += ch
    }
  }
  if (current) tokens.push(current)
  return tokens
}

function EngineIcon({ id }: { id: ExternalEngineId }) {
  if (id === 'antigravity') return <Sparkles size={17} aria-hidden="true" />
  if (id === 'codex') return <Terminal size={17} aria-hidden="true" />
  if (id === 'claude-code') return <Bot size={17} aria-hidden="true" />
  return <Wrench size={17} aria-hidden="true" />
}

function StatusPill({ engine }: { engine: ExternalEngineView }) {
  const { t } = useI18n()
  const { installStatus, authStatus, version } = engine.detection
  if (installStatus !== 'installed') {
    return (
      <span className="ext-status-pill is-missing" data-status="missing">
        {t('externalAgents.statusNotInstalled')}
      </span>
    )
  }
  if (authStatus === 'unauthenticated') {
    return (
      <span className="ext-status-pill is-warn" data-status="unauthenticated">
        <KeyRound size={12} aria-hidden="true" />
        <span>{t('externalAgents.statusAuthRequired')}</span>
      </span>
    )
  }
  return (
    <span className="ext-status-pill is-ready" data-status="ready">
      <CheckCircle2 size={12} aria-hidden="true" />
      <span>{version ? t('externalAgents.statusReadyVersion', { version }) : t('externalAgents.statusReady')}</span>
    </span>
  )
}

function EngineCard({
  engine,
  globalPermission,
  expanded,
  onToggleExpand,
  onUpdated,
}: {
  engine: ExternalEngineView
  globalPermission: ExternalPermissionMode
  expanded: boolean
  onToggleExpand: () => void
  onUpdated: (overview: ExternalAgentsOverview) => void
}) {
  const { t } = useI18n()
  const baseId = useId()
  const { copy: copyHint, status: copyStatus } = useClipboardFeedback()

  const [command, setCommand] = useState(engine.config.command)
  const [model, setModel] = useState(engine.config.model)
  const [customModelMode, setCustomModelMode] = useState(() =>
    Boolean(engine.config.model && !engine.detection.models.some(item => item.id === engine.config.model)),
  )
  const [effort, setEffort] = useState<ExternalEffortLevel>(engine.config.effort)
  const [permissionMode, setPermissionMode] = useState<ExternalPermissionMode | 'inherit'>(engine.config.permissionMode)
  const [extraArgs, setExtraArgs] = useState<string[]>(engine.config.extraArgs)
  const [argInput, setArgInput] = useState('')
  const [pendingEnv, setPendingEnv] = useState<Record<string, string>>({})
  const [removedEnvKeys, setRemovedEnvKeys] = useState<string[]>([])
  const [newEnvKey, setNewEnvKey] = useState('')
  const [newEnvVal, setNewEnvVal] = useState('')
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [optimisticEnabled, setOptimisticEnabled] = useState<boolean | null>(null)
  const [refreshingModels, setRefreshingModels] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<ExternalEngineTestResult>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    setCommand(engine.config.command)
    setModel(engine.config.model)
    setCustomModelMode(Boolean(engine.config.model && !engine.detection.models.some(item => item.id === engine.config.model)))
    setEffort(engine.config.effort)
    setPermissionMode(engine.config.permissionMode)
    setExtraArgs(engine.config.extraArgs)
    setPendingEnv({})
    setRemovedEnvKeys([])
  }, [engine.config, engine.detection.models])

  const effectivePermission = permissionMode === 'inherit' ? globalPermission : permissionMode
  const isDirty = command.trim() !== engine.config.command
    || model.trim() !== engine.config.model
    || effort !== engine.config.effort
    || permissionMode !== engine.config.permissionMode
    || JSON.stringify(extraArgs) !== JSON.stringify(engine.config.extraArgs)
    || Object.keys(pendingEnv).length > 0
    || removedEnvKeys.length > 0

  const existingEnvKeys = engine.config.envKeys.filter(key => !removedEnvKeys.includes(key))
  const combinedEnvRows: Array<{ key: string; preview: string; unsaved?: boolean }> = [
    ...existingEnvKeys.map(key => ({
      key,
      preview: key in pendingEnv ? pendingEnv[key] : (engine.config.envPreview[key] ?? '***'),
      unsaved: key in pendingEnv,
    })),
    ...Object.entries(pendingEnv)
      .filter(([key]) => !existingEnvKeys.includes(key))
      .map(([key, value]) => ({ key, preview: value, unsaved: true })),
  ]

  const enabledChecked = optimisticEnabled ?? engine.config.enabled

  async function toggleEnabled(nextEnabled: boolean) {
    setOptimisticEnabled(nextEnabled)
    setToggling(true)
    setError('')
    setNotice('')
    try {
      const updated = await controls.updateExternalEngine(engine.id, { enabled: nextEnabled })
      onUpdated(updated)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setOptimisticEnabled(null)
      setToggling(false)
    }
  }

  function addArgTokens(raw: string) {
    const tokens = splitArgTokens(raw)
    if (!tokens.length) return
    setExtraArgs(current => [...current, ...tokens])
    setArgInput('')
    setNotice('')
  }

  function removeArgAt(index: number) {
    setExtraArgs(current => current.filter((_, i) => i !== index))
    setNotice('')
  }

  function addEnvRow() {
    const key = newEnvKey.trim()
    if (!key) return
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      setError(t('externalAgents.envKeyInvalid'))
      return
    }
    setError('')
    setRemovedEnvKeys(current => current.filter(item => item !== key))
    setPendingEnv(current => ({ ...current, [key]: newEnvVal }))
    setNewEnvKey('')
    setNewEnvVal('')
    setNotice('')
  }

  function removeEnvKey(key: string) {
    setPendingEnv(current => {
      if (!(key in current)) return current
      const next = { ...current }
      delete next[key]
      return next
    })
    if (engine.config.envKeys.includes(key)) {
      setRemovedEnvKeys(current => current.includes(key) ? current : [...current, key])
    }
    setNotice('')
  }

  function resetDraft() {
    setCommand(engine.config.command)
    setModel(engine.config.model)
    setCustomModelMode(Boolean(engine.config.model && !engine.detection.models.some(item => item.id === engine.config.model)))
    setEffort(engine.config.effort)
    setPermissionMode(engine.config.permissionMode)
    setExtraArgs(engine.config.extraArgs)
    setPendingEnv({})
    setRemovedEnvKeys([])
    setArgInput('')
    setNewEnvKey('')
    setNewEnvVal('')
    setError('')
    setNotice('')
  }

  async function saveChanges() {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const pendingArgs = argInput.trim() ? [...extraArgs, ...splitArgTokens(argInput)] : extraArgs
      if (argInput.trim()) {
        setExtraArgs(pendingArgs)
        setArgInput('')
      }
      const payload: ExternalEngineUpdateInput = {
        command: command.trim() || engine.defaultCommand,
        model: model.trim(),
        effort,
        permissionMode,
        extraArgs: pendingArgs,
        ...(Object.keys(pendingEnv).length ? { env: pendingEnv } : {}),
        ...(removedEnvKeys.length ? { removeEnvKeys: removedEnvKeys } : {}),
      }
      const updated = await controls.updateExternalEngine(engine.id, payload)
      onUpdated(updated)
      setPendingEnv({})
      setRemovedEnvKeys([])
      setNotice(t('common.saved'))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setSaving(false)
    }
  }

  async function runTest() {
    setTesting(true)
    setError('')
    try {
      const res = await controls.testExternalEngine(engine.id)
      setTestResult(res)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setTesting(false)
    }
  }

  async function refreshModels() {
    setRefreshingModels(true)
    setError('')
    try {
      await controls.refreshExternalEngineModels(engine.id)
      const updated = await controls.externalAgents(false)
      onUpdated(updated)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setRefreshingModels(false)
    }
  }

  const selectModelValue = customModelMode
    ? CUSTOM_MODEL_SENTINEL
    : model && engine.detection.models.some(item => item.id === model)
      ? model
      : ''

  const hintCommand = engine.detection.installStatus !== 'installed'
    ? engine.installHint
    : engine.detection.authStatus === 'unauthenticated'
      ? engine.loginHint
      : undefined

  return (
    <article
      className="control-card surface-card ext-engine-card"
      data-engine={engine.id}
      data-installed={engine.detection.installStatus === 'installed' ? 'true' : 'false'}
      data-enabled={engine.config.enabled ? 'true' : 'false'}
    >
      <div className="ext-engine-head">
        <button
          type="button"
          className="ext-engine-summary-btn"
          aria-expanded={expanded}
          aria-controls={`${baseId}-body`}
          onClick={onToggleExpand}
        >
          <span className="plugin-icon-box ext-engine-icon">
            <EngineIcon id={engine.id} />
          </span>
          <span className="ext-engine-title-col">
            <span className="ext-engine-title-row">
              <strong>{engine.displayName}</strong>
              <span className="ext-engine-vendor">{engine.vendor}</span>
              <span className="plugin-meta-tag">{t('externalAgents.cliBadge')}</span>
            </span>
            <code className="ext-cmd-preview" title={engine.commandPreview}>{engine.commandPreview}</code>
          </span>
        </button>

        <div className="ext-engine-controls">
          <StatusPill engine={engine} />
          <label className="ext-toggle-label" title={t('externalAgents.toggleEnableAria', { name: engine.displayName })}>
            <input
              type="checkbox"
              className="toggle toggle-sm"
              aria-label={t('externalAgents.toggleEnableAria', { name: engine.displayName })}
              checked={enabledChecked}
              disabled={toggling}
              onChange={event => void toggleEnabled(event.target.checked)}
            />
          </label>
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-square"
            aria-label={expanded ? t('externalAgents.collapseConfig', { name: engine.displayName }) : t('externalAgents.expandConfig', { name: engine.displayName })}
            aria-expanded={expanded}
            aria-controls={`${baseId}-body`}
            onClick={onToggleExpand}
          >
            {expanded ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {hintCommand && (
        <div className="ext-hint-strip" role="note">
          <span className="ext-hint-text">
            {engine.detection.installStatus !== 'installed'
              ? t('externalAgents.installGuidance')
              : t('externalAgents.loginGuidance')}
          </span>
          <code className="ext-hint-code">{hintCommand}</code>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => void copyHint(hintCommand)}
            aria-label={t('externalAgents.copyCommandAria', { command: hintCommand })}
          >
            {copyStatus === 'copied' ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            <span>{copyStatus === 'copied' ? t('common.copied') : t('common.copy')}</span>
          </button>
        </div>
      )}

      {expanded && (
        <div className="ext-engine-body" id={`${baseId}-body`}>
          <p className="control-muted ext-engine-desc">{engine.description}</p>
          {engine.detection.resolvedPath && (
            <p className="ext-resolved-path">
              <span>{t('externalAgents.resolvedBinary')}</span>
              <code>{engine.detection.resolvedPath}</code>
              {engine.detection.authDetail && <span> · {engine.detection.authDetail}</span>}
            </p>
          )}

          <div className="ext-form-grid">
            <label className="ext-field">
              <span className="control-form-label">{t('externalAgents.fieldCommand')}</span>
              <input
                className="input"
                value={command}
                placeholder={engine.defaultCommand}
                onChange={event => { setCommand(event.target.value); setNotice('') }}
              />
            </label>

            <div className="ext-field">
              <div className="ext-field-label-row">
                <span className="control-form-label">{t('externalAgents.fieldModel')}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  disabled={refreshingModels || engine.detection.installStatus !== 'installed'}
                  onClick={() => void refreshModels()}
                  title={t('externalAgents.refreshModels')}
                >
                  <RefreshCw size={12} className={refreshingModels ? 'animate-spin' : ''} aria-hidden="true" />
                  <span>{t('externalAgents.refreshModels')}</span>
                </button>
              </div>
              <Select
                ariaLabel={t('externalAgents.fieldModelAria', { name: engine.displayName })}
                value={selectModelValue}
                onChange={value => {
                  setNotice('')
                  if (value === CUSTOM_MODEL_SENTINEL) {
                    setCustomModelMode(true)
                  } else {
                    setCustomModelMode(false)
                    setModel(value)
                  }
                }}
              >
                <option value="">{t('externalAgents.modelAgentDefault')}</option>
                {engine.detection.models.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.name ? `${item.name} (${item.id})` : item.id}
                  </option>
                ))}
                <option value={CUSTOM_MODEL_SENTINEL}>{t('externalAgents.modelCustomOption')}</option>
              </Select>
              {customModelMode && (
                <input
                  className="input ext-custom-model-input"
                  value={model}
                  placeholder={t('externalAgents.modelCustomPlaceholder')}
                  onChange={event => { setModel(event.target.value); setNotice('') }}
                />
              )}
            </div>

            <div className="ext-field">
              <span className="control-form-label">{t('externalAgents.fieldEffort')}</span>
              <Select
                ariaLabel={t('externalAgents.fieldEffortAria', { name: engine.displayName })}
                value={effort}
                onChange={value => { setEffort(value as ExternalEffortLevel); setNotice('') }}
              >
                {EXTERNAL_EFFORT_LEVELS.map(level => (
                  <option key={level} value={level}>{t(EFFORT_LABEL_KEYS[level])}</option>
                ))}
              </Select>
            </div>

            <div className="ext-field">
              <span className="control-form-label">{t('externalAgents.fieldPermission')}</span>
              <Select
                ariaLabel={t('externalAgents.fieldPermissionAria', { name: engine.displayName })}
                value={permissionMode}
                onChange={value => { setPermissionMode(value as ExternalPermissionMode | 'inherit'); setNotice('') }}
              >
                <option value="inherit">
                  {t('externalAgents.permInherit', { mode: t(PERMISSION_LABEL_KEYS[globalPermission]) })}
                </option>
                {EXTERNAL_PERMISSION_MODES.map(mode => (
                  <option key={mode} value={mode}>{t(PERMISSION_LABEL_KEYS[mode])}</option>
                ))}
              </Select>
            </div>
          </div>

          {effectivePermission === 'full-access' && (
            <div className="ext-warning-banner" role="alert">
              <ShieldAlert size={15} aria-hidden="true" />
              <span>{t('externalAgents.fullAccessWarning')}</span>
            </div>
          )}

          {engine.sandboxNote && (
            <p className="control-muted ext-sandbox-note">{engine.sandboxNote}</p>
          )}

          <div className="ext-field ext-field-wide">
            <div className="ext-field-label-row">
              <span className="control-form-label">{t('externalAgents.fieldExtraArgs')}</span>
              <FieldHelp label={t('externalAgents.fieldExtraArgs')}>
                <p>{t('externalAgents.extraArgsHelp')}</p>
              </FieldHelp>
            </div>
            <div className="ext-chips-box">
              {extraArgs.map((arg, index) => (
                <span className="ext-arg-chip" key={`${arg}-${index}`}>
                  <code>{arg}</code>
                  <button
                    type="button"
                    className="ext-arg-chip-remove"
                    aria-label={t('externalAgents.removeArgAria', { arg })}
                    onClick={() => removeArgAt(index)}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </span>
              ))}
              <input
                className="ext-arg-input"
                value={argInput}
                placeholder={t('externalAgents.extraArgsPlaceholder')}
                aria-label={t('externalAgents.extraArgsInputAria', { name: engine.displayName })}
                onChange={event => setArgInput(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    addArgTokens(argInput)
                  } else if (event.key === 'Backspace' && !argInput && extraArgs.length > 0) {
                    removeArgAt(extraArgs.length - 1)
                  }
                }}
              />
              {argInput.trim() && (
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => addArgTokens(argInput)}
                >
                  <Plus size={12} aria-hidden="true" />
                  <span>{t('externalAgents.addArg')}</span>
                </button>
              )}
            </div>
            {engine.recommendedArgs.length > 0 && (
              <div className="ext-suggestions">
                <span className="ext-suggestions-label">{t('externalAgents.suggestedArgs')}</span>
                {engine.recommendedArgs.map(item => {
                  const alreadyAdded = extraArgs.includes(item.arg)
                  return (
                    <button
                      key={item.arg}
                      type="button"
                      className="ext-suggestion-chip"
                      disabled={alreadyAdded}
                      title={item.description}
                      onClick={() => addArgTokens(item.arg)}
                    >
                      <span>+ {item.arg}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="ext-field ext-field-wide">
            <div className="ext-field-label-row">
              <span className="control-form-label">{t('externalAgents.fieldEnv')}</span>
              <FieldHelp label={t('externalAgents.fieldEnv')}>
                <p>{t('externalAgents.envHelp')}</p>
              </FieldHelp>
            </div>
            {combinedEnvRows.length > 0 && (
              <ul className="ext-env-list" role="list">
                {combinedEnvRows.map(row => (
                  <li key={row.key} className="ext-env-row">
                    <code>{row.key}</code>
                    <span className="ext-env-eq">=</span>
                    <code className="ext-env-val">{row.preview}</code>
                    {row.unsaved && <span className="plugin-meta-tag">{t('externalAgents.unsavedBadge')}</span>}
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs btn-square destructive-trigger"
                      aria-label={t('externalAgents.removeEnvAria', { key: row.key })}
                      onClick={() => removeEnvKey(row.key)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="ext-env-add">
              <input
                className="input input-sm"
                placeholder={t('externalAgents.envKeyPlaceholder')}
                aria-label={t('externalAgents.envKeyPlaceholder')}
                value={newEnvKey}
                onChange={event => setNewEnvKey(event.target.value)}
              />
              <input
                className="input input-sm"
                placeholder={t('externalAgents.envValuePlaceholder')}
                aria-label={t('externalAgents.envValuePlaceholder')}
                value={newEnvVal}
                onChange={event => setNewEnvVal(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    addEnvRow()
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={!newEnvKey.trim()}
                onClick={addEnvRow}
              >
                <Plus size={14} aria-hidden="true" />
                <span>{t('externalAgents.addEnv')}</span>
              </button>
            </div>
          </div>

          {testResult && (
            <div className={`ext-test-result ${testResult.ok ? 'is-ok' : 'is-fail'}`} role="status">
              <div className="ext-test-head">
                {testResult.ok
                  ? <CheckCircle2 size={14} aria-hidden="true" />
                  : <XCircle size={14} aria-hidden="true" />}
                <strong>{testResult.detail}</strong>
              </div>
              <ul className="ext-test-checks" role="list">
                {testResult.checks.map(check => (
                  <li key={check.name} className={check.passed ? 'is-ok' : 'is-fail'}>
                    <span>{check.passed ? '✓' : '✗'} {check.name}:</span> {check.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {error && <p className="ext-error" role="alert">{error}</p>}

          <div className="ext-card-footer">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={testing}
              onClick={() => void runTest()}
            >
              {testing ? t('externalAgents.testing') : t('externalAgents.testConnection')}
            </button>
            <div className="ext-card-footer-right">
              {notice && <span className="control-muted" role="status">{notice}</span>}
              {isDirty && (
                <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={resetDraft}>
                  {t('common.reset')}
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={saving || (!isDirty && !argInput.trim())}
                onClick={() => void saveChanges()}
              >
                {saving ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  )
}

export function ExternalAgentsTab() {
  const { t } = useI18n()
  const [data, setData] = useState<ExternalAgentsOverview>()
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [savingGlobal, setSavingGlobal] = useState(false)
  const [error, setError] = useState('')
  const [expandedId, setExpandedId] = useState<ExternalEngineId | null>(null)

  const load = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true)
    else setLoading(true)
    setError('')
    try {
      const overview = await controls.externalAgents(forceRefresh)
      setData(overview)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void load(false)
  }, [load])

  async function updateDefaultPermission(mode: ExternalPermissionMode) {
    setSavingGlobal(true)
    setError('')
    try {
      const updated = await controls.updateExternalAgentsSettings({ defaultPermissionMode: mode })
      setData(updated)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setSavingGlobal(false)
    }
  }

  if (loading && !data) {
    return <p className="control-muted" role="status">{t('common.loading')}</p>
  }

  if (error && !data) {
    return <p role="alert">{error}</p>
  }

  if (!data) return null

  return (
    <div className="ext-agents-root">
      <section className="control-card surface-card ext-global-card" aria-label={t('externalAgents.globalSettingsAria')}>
        <div className="ext-global-row">
          <div className="ext-global-copy">
            <div className="ext-field-label-row">
              <h3>{t('externalAgents.defaultPermission')}</h3>
              <FieldHelp label={t('externalAgents.defaultPermission')}>
                <p>{t('externalAgents.permissionHelpIntro')}</p>
                <ul>
                  <li><strong>{t('externalAgents.permReadOnly')}</strong>: {t('externalAgents.permReadOnlyDesc')}</li>
                  <li><strong>{t('externalAgents.permWorkspaceWrite')}</strong>: {t('externalAgents.permWorkspaceWriteDesc')}</li>
                  <li><strong>{t('externalAgents.permFullAccess')}</strong>: {t('externalAgents.permFullAccessDesc')}</li>
                </ul>
              </FieldHelp>
            </div>
            <p className="control-muted">{t('externalAgents.defaultPermissionHint')}</p>
          </div>
          <div className="ext-global-select">
            <Select
              ariaLabel={t('externalAgents.defaultPermission')}
              value={data.defaultPermissionMode}
              disabled={savingGlobal}
              onChange={value => void updateDefaultPermission(value as ExternalPermissionMode)}
            >
              <option value="read-only">{t('externalAgents.permReadOnly')}</option>
              <option value="workspace-write">{t('externalAgents.permWorkspaceWriteRecommended')}</option>
              <option value="full-access">{t('externalAgents.permFullAccess')}</option>
            </Select>
          </div>
        </div>
        {data.defaultPermissionMode === 'full-access' && (
          <div className="ext-warning-banner" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{t('externalAgents.fullAccessWarning')}</span>
          </div>
        )}
      </section>

      <div className="ext-list-toolbar">
        <div className="ext-list-summary">
          <strong>{t('externalAgents.detectedHeading')}</strong>
          <span className="plugin-meta-tag">
            {t('externalAgents.detectedCount', { detected: data.detectedCount, total: data.engines.length })}
          </span>
          {data.enabledCount > 0 && (
            <span className="plugin-meta-tag">
              {t('externalAgents.enabledCount', { count: data.enabledCount })}
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={refreshing}
          onClick={() => void load(true)}
        >
          <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{refreshing ? t('externalAgents.refreshing') : t('externalAgents.refresh')}</span>
        </button>
      </div>

      {error && <p className="ext-error" role="alert">{error}</p>}

      <div className="ext-engine-list">
        {data.engines.map(engine => (
          <EngineCard
            key={engine.id}
            engine={engine}
            globalPermission={data.defaultPermissionMode}
            expanded={expandedId === engine.id}
            onToggleExpand={() => setExpandedId(current => current === engine.id ? null : engine.id)}
            onUpdated={setData}
          />
        ))}
      </div>
    </div>
  )
}
