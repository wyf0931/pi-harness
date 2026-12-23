import { nearestThinkingLevel } from '../../../packages/protocol/index.ts'
import type {
  AgentProfile, StageModelChoice, StageRoutingOption, StageRoutingSettings, ThinkingLevel,
} from '../../../packages/protocol/index.ts'
import { THINKING_LEVEL_LABELS, useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

export type StageRoleValues = {
  plan?: StageModelChoice
  execute?: StageModelChoice
  verify?: StageModelChoice | null
}

export type ResolvedStageRoutingClient = {
  enabled: boolean
  ready: boolean
  plan?: StageModelChoice
  execute?: StageModelChoice
  verify?: StageModelChoice
  maxReplans: number
}

export function resolveStageRoutingClient(global?: StageRoutingSettings, profile?: AgentProfile): ResolvedStageRoutingClient {
  const defaults = global ?? { maxReplans: 1, options: [] }
  const config = profile?.stageRouting
  const plan = config?.plan ?? defaults.plan
  const execute = config?.execute ?? defaults.execute
  const verify = config?.verify === null ? undefined : config?.verify ?? defaults.verify
  const ready = Boolean(plan && execute)
  return {
    enabled: Boolean(config?.enabled) && ready,
    ready: Boolean(config?.enabled) && ready,
    plan, execute, verify,
    maxReplans: config?.maxReplans ?? defaults.maxReplans,
  }
}

function choiceKey(choice?: StageModelChoice | null) {
  return choice ? `${choice.provider}::${choice.modelId}` : ''
}

function providerChoices(options: readonly StageRoutingOption[]) {
  const seen = new Map<string, { provider: string; providerName: string }>()
  for (const option of options) {
    if (!seen.has(option.provider)) seen.set(option.provider, { provider: option.provider, providerName: option.providerName })
  }
  return [...seen.values()]
}

export function SingleModelField({ options, value, onChange, disabled, ariaLabel }: {
  options: readonly StageRoutingOption[]
  value?: StageModelChoice
  onChange: (next: StageModelChoice | undefined) => void
  disabled?: boolean
  ariaLabel: string
}) {
  const { t } = useI18n()
  const providers = providerChoices(options)
  const providerId = value?.provider ?? ''
  const providerOptions = options.filter(option => option.provider === providerId)
  const current = options.find(option => choiceKey(option) === choiceKey(value))
  const levels = current?.thinkingLevels ?? ['off']
  const level = nearestThinkingLevel(levels, value?.thinkingLevel ?? levels[0])

  function selectProvider(nextId: string) {
    const first = options.find(option => option.provider === nextId)
    if (!first) {
      onChange(undefined)
      return
    }
    onChange({
      provider: first.provider,
      modelId: first.modelId,
      thinkingLevel: nearestThinkingLevel(first.thinkingLevels, value?.thinkingLevel ?? first.thinkingLevels[0]),
    })
  }

  function selectModel(modelId: string) {
    const next = providerOptions.find(option => option.modelId === modelId)
    if (!next) {
      onChange(undefined)
      return
    }
    onChange({
      provider: next.provider,
      modelId: next.modelId,
      thinkingLevel: nearestThinkingLevel(next.thinkingLevels, value?.thinkingLevel ?? next.thinkingLevels[0]),
    })
  }

  function selectLevel(next: ThinkingLevel) {
    if (!value) return
    onChange({ ...value, thinkingLevel: next })
  }

  return <div className="stage-single-model" role="group" aria-label={ariaLabel}>
    <div className="control-form-field">
      <span className="control-form-label">{t('profiles.defaultModelProvider')}</span>
      <Select ariaLabel={t('profiles.defaultModelProvider')} value={providerId} disabled={disabled}
        onChange={selectProvider}>
        <option value="">{t('models.chooseProvider')}</option>
        {providerId && !providers.some(item => item.provider === providerId) && <option value={providerId}>{providerId}</option>}
        {providers.map(item => <option key={item.provider} value={item.provider}>{item.providerName}</option>)}
      </Select>
    </div>
    <div className="control-form-field">
      <span className="control-form-label">{t('profiles.defaultModelModel')}</span>
      <Select ariaLabel={t('profiles.defaultModelModel')} value={value?.modelId ?? ''}
        disabled={disabled || !providerId} onChange={selectModel}>
        <option value="">{t('models.stageChooseModel')}</option>
        {value && !providerOptions.some(option => option.modelId === value.modelId) && <option value={value.modelId}>{value.modelId}</option>}
        {providerOptions.map(option => <option key={option.modelId} value={option.modelId}>{option.name}</option>)}
      </Select>
    </div>
    {value && levels.length > 1 && <div className="control-form-field">
      <span className="control-form-label">{t('chat.thinkingLevel')}</span>
      <Select ariaLabel={`${t('profiles.defaultModelModel')} · ${t('chat.thinkingLevel')}`}
        value={level} disabled={disabled} onChange={value => selectLevel(value as ThinkingLevel)}>
        {levels.map(item => <option key={item} value={item}>{t(THINKING_LEVEL_LABELS[item])}</option>)}
      </Select>
    </div>}
  </div>
}

export function StageMaxReplansField({ value, onChange, disabled }: {
  value: string
  onChange: (next: string) => void
  disabled?: boolean
}) {
  const { t } = useI18n()
  return <label className="control-form-field stage-max-replans-field">
    <span className="control-form-label">{t('models.stageMaxReplans')}</span>
    <input className="input" type="number" min={0} max={10} step={1} value={value} disabled={disabled}
      aria-label={t('models.stageMaxReplans')} onChange={event => onChange(event.target.value)} />
    <span className="control-muted">{t('models.stageMaxReplansHint')}</span>
  </label>
}

export function StageRoutingFields({ options, value, onChange, disabled, className }: {
  options: readonly StageRoutingOption[]
  value: StageRoleValues
  onChange: (next: StageRoleValues) => void
  disabled?: boolean
  className?: string
}) {
  const { t } = useI18n()
  const grouped = new Map<string, StageRoutingOption[]>()
  for (const option of options) {
    const list = grouped.get(option.providerName) ?? []
    list.push(option)
    grouped.set(option.providerName, list)
  }

  function roleField(role: 'plan' | 'execute' | 'verify', labelKey: MessageKey, hintKey: MessageKey) {
    const label = t(labelKey)
    const current = value[role]
    const key = choiceKey(current)
    const model = options.find(option => choiceKey(option) === key)
    const levels = model?.thinkingLevels ?? ['off']
    const level = nearestThinkingLevel(levels, current?.thinkingLevel ?? levels[0])
    function selectModel(nextKey: string) {
      const next = options.find(option => choiceKey(option) === nextKey)
      if (!next) {
        onChange({ ...value, [role]: role === 'verify' ? null : undefined })
        return
      }
      onChange({
        ...value,
        [role]: {
          provider: next.provider, modelId: next.modelId,
          thinkingLevel: nearestThinkingLevel(next.thinkingLevels, current?.thinkingLevel ?? next.thinkingLevels[0]),
        },
      })
    }
    function selectLevel(next: ThinkingLevel) {
      if (!current) return
      onChange({ ...value, [role]: { ...current, thinkingLevel: next } })
    }
    return <section className="stage-role-field" key={role}>
      <div className="stage-role-heading">
        <h5>{label}</h5>
        <p className="control-muted">{t(hintKey)}</p>
      </div>
      <div className="stage-role-controls">
        <div className="control-form-field min-w-0">
          <span className="control-form-label">{label}</span>
          <Select ariaLabel={label} value={key} disabled={disabled} onChange={value => selectModel(value)}>
            <option value="">
              {role === 'verify' ? t('profiles.routingNoVerify') : t('models.stageChooseModel')}
            </option>
            {[...grouped].map(([providerName, items]) => <optgroup key={providerName} label={providerName}>
              {items.map(option => <option key={choiceKey(option)} value={choiceKey(option)}>{option.name}</option>)}
            </optgroup>)}
          </Select>
        </div>
        {current && levels.length > 1 && <div className="control-form-field stage-effort-field">
          <span className="control-form-label">{t('chat.thinkingLevel')}</span>
          <Select ariaLabel={`${label} · ${t('chat.thinkingLevel')}`} value={level} disabled={disabled}
            onChange={value => selectLevel(value as ThinkingLevel)}>
            {levels.map(item => <option key={item} value={item}>{t(THINKING_LEVEL_LABELS[item])}</option>)}
          </Select>
        </div>}
      </div>
    </section>
  }

  return <div className={`stage-role-fields${className ? ' ' + className : ''}`}>
    {roleField('plan', 'models.stagePlanModel', 'models.stagePlanHint')}
    {roleField('execute', 'models.stageExecuteModel', 'models.stageExecuteHint')}
    {roleField('verify', 'models.stageVerifyModel', 'models.stageVerifyHint')}
  </div>
}
