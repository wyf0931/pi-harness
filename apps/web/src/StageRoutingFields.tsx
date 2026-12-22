import { DEFAULT_STAGE_ROUTING, nearestThinkingLevel } from '../../../packages/protocol/index.ts'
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
  mode: 'inherit' | 'off' | 'custom'
  plan?: StageModelChoice
  execute?: StageModelChoice
  verify?: StageModelChoice
  maxReplans: number
}

export function resolveStageRoutingClient(global?: StageRoutingSettings, profile?: AgentProfile): ResolvedStageRoutingClient {
  const base = global ?? { ...DEFAULT_STAGE_ROUTING, options: [], status: 'disabled' as const }
  const override = profile?.stageRouting
  if (override?.mode === 'off') {
    return { enabled: false, ready: false, mode: 'off', plan: base.plan, execute: base.execute, verify: base.verify, maxReplans: base.maxReplans }
  }
  if (override?.mode === 'custom') {
    const plan = override.plan ?? base.plan
    const execute = override.execute ?? base.execute
    const verify = override.verify === null ? undefined : override.verify ?? base.verify
    const exists = (choice?: StageModelChoice) => Boolean(choice && base.options.some(option =>
      option.provider === choice.provider && option.modelId === choice.modelId))
    return {
      enabled: true, ready: Boolean(plan && execute && exists(plan) && exists(execute) && (!verify || exists(verify))),
      mode: 'custom', plan, execute, verify, maxReplans: override.maxReplans ?? base.maxReplans,
    }
  }
  return {
    enabled: base.enabled, ready: base.enabled && base.status === 'ready', mode: 'inherit',
    plan: base.plan, execute: base.execute, verify: base.verify, maxReplans: base.maxReplans,
  }
}

function choiceKey(choice?: StageModelChoice) {
  return choice ? `${choice.provider}::${choice.modelId}` : ''
}

export function StageRoutingFields({ options, value, onChange, disabled, verifyInherit, className }: {
  options: readonly StageRoutingOption[]
  value: StageRoleValues
  onChange: (next: StageRoleValues) => void
  disabled?: boolean
  verifyInherit?: boolean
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
    const key = choiceKey(current ?? undefined)
    const model = options.find(option => choiceKey(option) === key)
    const levels = model?.thinkingLevels ?? ['off']
    const level = nearestThinkingLevel(levels, current?.thinkingLevel ?? levels[0])
    function selectModel(nextKey: string) {
      const next = options.find(option => choiceKey(option) === nextKey)
      if (!next) {
        onChange({ ...value, [role]: role === 'verify' ? (nextKey === '__off__' ? null : verifyInherit ? undefined : undefined) : undefined })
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
    const modelValue = role === 'verify' && current === null ? '__off__' : key
    return <section className="stage-role-field" key={role}>
      <div className="stage-role-heading">
        <h5>{label}</h5>
        <p className="control-muted">{t(hintKey)}</p>
      </div>
      <div className="stage-role-controls">
        <div className="control-form-field min-w-0">
          <span className="control-form-label">{label}</span>
          <Select ariaLabel={label} value={modelValue} disabled={disabled}
            onChange={value => selectModel(value)}>
            {role === 'verify' && verifyInherit
              ? <>
                <option value="">{t('profiles.routingInheritValue')}</option>
                <option value="__off__">{t('profiles.routingNoVerify')}</option>
              </>
              : <option value="">{t('models.stageChooseModel')}</option>}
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
