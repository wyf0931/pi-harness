import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Check, ChevronDown, Cpu } from 'lucide-react'
import { nearestThinkingLevel, type ModelChoice, type ModelSettings, type SessionModelChoice, type StageModelChoice, type StageRole, type ThinkingLevel } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { useLoad } from './control-ui.tsx'
import { isImeComposing } from './keyboard.ts'
import { THINKING_LEVEL_LABELS, useI18n, type MessageKey } from './i18n/index.ts'
import { usePointerBlurGuard } from './popover-guard.ts'

export type ModelPickerStageRouting = {
  enabled: boolean
  ready: boolean
  stage?: StageRole
  plan?: StageModelChoice
  execute?: StageModelChoice
  verify?: StageModelChoice
  onToggle?: (enabled: boolean) => void
}

export type ModelPickerProps = {
  label: string
  choice?: ModelChoice
  thinkingLevel?: ThinkingLevel
  disabled: boolean
  saving?: boolean
  catalogRevision?: object
  stageRouting?: ModelPickerStageRouting
  onSelect: (choice: SessionModelChoice, label: string) => void
  onOpenSettings?: () => void
}

const STAGE_ROLE_KEYS: Record<StageRole, MessageKey> = {
  plan: 'stage.plan', execute: 'stage.execute', verify: 'stage.verify',
}

function modelNameOf(data: ModelSettings | undefined, choice: StageModelChoice | undefined) {
  if (!choice) return undefined
  return data?.providers.find(provider => provider.id === choice.provider)?.models.find(model => model.id === choice.modelId)?.name
    ?? choice.modelId
}

export function ModelPicker({ label, choice, thinkingLevel, disabled, saving, catalogRevision, stageRouting, onSelect, onOpenSettings }: ModelPickerProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const blurGuard = usePointerBlurGuard(open)
  const id = useId()
  const loadCatalog = useCallback(() => controls.models(), [catalogRevision])
  const { data, error } = useLoad(loadCatalog, 0, true)
  const stageActive = Boolean(stageRouting?.enabled)
  const stageRole = stageRouting?.stage ?? 'plan'
  const stageChoice = stageActive ? stageRouting?.[stageRole] : undefined
  const activeChoice: StageModelChoice | undefined = stageChoice ?? choice
  const currentModel = data?.providers.find(provider => provider.id === activeChoice?.provider)?.models.find(model => model.id === activeChoice?.modelId)
  const levels = currentModel?.thinkingLevels ?? ['off']
  const level = nearestThinkingLevel(levels, activeChoice?.thinkingLevel ?? thinkingLevel)
  const effortLabel = levels.length > 1 || level !== 'off' ? t(THINKING_LEVEL_LABELS[level]) : undefined
  const displayLabel = stageActive ? t('chat.stageRouting') : label
  const activeStageModel = stageActive && stageChoice ? modelNameOf(data, stageChoice) : undefined
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || isImeComposing(event)) return
      event.stopPropagation()
      trigger.current?.focus()
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])

  function close() {
    trigger.current?.focus()
    setOpen(false)
  }
  const visible = open && !disabled
  return <div className="model-picker" ref={root}
    onPointerDown={blurGuard.press}
    onBlur={event => {
      if (saving && event.target instanceof HTMLInputElement && event.target.getAttribute('role') === 'switch') return
      if (blurGuard.closes(event)) setOpen(false)
    }}
    onKeyDown={event => {
      if (isImeComposing(event)) return
      if (visible && event.key === 'Escape') { event.stopPropagation(); close() }
    }}>
    <button className="btn btn-ghost model-trigger" type="button" ref={trigger} disabled={disabled}
      aria-label={t('chat.selectModelCurrent', { label: displayLabel })} aria-expanded={visible} aria-controls={visible ? id : undefined}
      title={stageActive && activeStageModel ? `${t('chat.stageRouting')} · ${activeStageModel}` : undefined}
      onClick={() => setOpen(value => !value)}>
      <Cpu size={15} aria-hidden="true" />
      {stageActive && <span className="model-stage-pill">{t(STAGE_ROLE_KEYS[stageRole])}</span>}
      <span className="model-trigger-name">{displayLabel}</span>
      {effortLabel && <span className="model-effort-value" aria-label={t('chat.thinkingLevel') + ' ' + effortLabel}>{effortLabel}</span>}
      <ChevronDown size={13} aria-hidden="true" />
    </button>
    {visible && <ModelOptions id={id} choice={choice} label={label} thinkingLevel={thinkingLevel} data={data} error={error}
      saving={Boolean(saving)} select={onSelect} stageRouting={stageRouting} stageActive={stageActive}
      onOpenSettings={onOpenSettings ? () => { setOpen(false); onOpenSettings() } : undefined} />}
  </div>
}

const EFFORT_STOP_LABELS: Record<ThinkingLevel, MessageKey> = {
  ...THINKING_LEVEL_LABELS,
  minimal: 'chat.thinkingMinimalShort', medium: 'chat.thinkingMediumShort',
  xhigh: 'chat.thinkingXhighShort', max: 'chat.thinkingMaxShort',
}

function EffortSlider({ levels, level, saving, select }: {
  levels: readonly ThinkingLevel[]; level: ThinkingLevel; saving: boolean; select: (level: ThinkingLevel) => void
}) {
  const { t } = useI18n()
  const [preview, setPreview] = useState<ThinkingLevel>()
  const dragging = useRef(false)
  const displayed = preview ?? level
  const index = Math.max(0, levels.indexOf(displayed))
  const progress = index / (levels.length - 1) * 100
  useEffect(() => { if (!saving && !dragging.current) setPreview(undefined) }, [level, saving])

  function commit(next: ThinkingLevel) {
    if (saving) return
    if (next === level) { setPreview(undefined); return }
    setPreview(next)
    select(next)
  }
  return <section className="model-effort-panel" aria-label={t('chat.thinkingLevel')}
    style={{ '--effort-count': levels.length } as CSSProperties}>
    <div className="model-effort-heading">
      <span>{t('chat.thinkingLevel')}</span>
      <output>{t(THINKING_LEVEL_LABELS[displayed])}</output>
    </div>
    <input className="model-effort-slider" type="range" min={0} max={levels.length - 1} step={1} value={index}
      aria-label={t('chat.thinkingLevel')} aria-valuetext={t(THINKING_LEVEL_LABELS[displayed])}
      aria-disabled={saving} style={{ '--effort-progress': progress + '%' } as CSSProperties}
      onPointerDown={event => {
        if (saving) { event.preventDefault(); return }
        dragging.current = true
      }}
      onPointerUp={event => {
        if (!dragging.current) return
        dragging.current = false
        commit(levels[Number(event.currentTarget.value)])
      }}
      onPointerCancel={() => { dragging.current = false; setPreview(undefined) }}
      onKeyDown={event => { if (saving && event.key !== 'Tab' && event.key !== 'Escape') event.preventDefault() }}
      onChange={event => {
        if (saving) return
        const next = levels[Number(event.target.value)]
        if (dragging.current) setPreview(next)
        else commit(next)
      }} />
    <div className="model-effort-stops">
      {levels.map(item => <button key={item} className="model-effort-stop" type="button" tabIndex={-1}
        aria-label={t(THINKING_LEVEL_LABELS[item])} aria-pressed={item === displayed} aria-disabled={saving}
        onClick={() => commit(item)}>{t(EFFORT_STOP_LABELS[item])}</button>)}
    </div>
  </section>
}

function ModelOptions({ id, choice, label, thinkingLevel, data, error, saving, select, stageRouting, stageActive, onOpenSettings }: {
  id: string; choice?: ModelChoice; label: string; thinkingLevel?: ThinkingLevel; data?: ModelSettings; error: string; saving: boolean
  select: (choice: SessionModelChoice, name: string) => void
  stageRouting?: ModelPickerStageRouting; stageActive: boolean
  onOpenSettings?: () => void
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [])
  const currentModel = data?.providers.find(provider => provider.id === choice?.provider)?.models.find(model => model.id === choice?.modelId)
  const levels = currentModel?.thinkingLevels ?? ['off']
  const currentLevel = nearestThinkingLevel(levels, thinkingLevel)
  const preferredLevel = thinkingLevel ?? currentLevel
  const needle = query.trim().toLowerCase()
  const groups = data?.providers.filter(provider => provider.enabled && provider.configured).flatMap(provider => {
    const models = (provider.name + ' ' + provider.id).toLowerCase().includes(needle) ? provider.models
      : provider.models.filter(model => (model.name + ' ' + model.id).toLowerCase().includes(needle))
    return models.length ? [{ ...provider, models }] : []
  })
  return <div id={id} className="model-options" role="region" aria-label={t('chat.availableModels')}
    onKeyDown={event => {
      if (isImeComposing(event)) return
      if (event.key === 'Enter' && event.target === input.current) event.preventDefault()
      if (event.target instanceof HTMLInputElement && event.target.type === 'range') return
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.model-option'))
      if (!buttons.length) return
      event.preventDefault()
      const index = buttons.findIndex(button => button === event.target)
      const next = event.key === 'ArrowDown' ? buttons[index + 1] : buttons[index < 0 ? buttons.length - 1 : index - 1]
      const target = next ?? input.current
      target?.focus()
    }}>
    <input ref={input} className="input model-search" type="search" aria-label={t('chat.searchModels')}
      placeholder={t('chat.searchModelsPlaceholder')} value={query} onChange={event => setQuery(event.target.value)} />
    <div className="model-groups">
      {stageRouting && <section className="model-orchestration" aria-label={t('chat.stageRouting')} data-active={stageRouting.enabled || undefined}>
        <div className="model-orchestration-head">
          <span className="model-orchestration-title">{t('chat.stageRouting')}</span>
          {stageRouting.ready && stageRouting.onToggle && <input className="toggle toggle-sm" type="checkbox" role="switch"
            aria-label={t('chat.stageRoutingToggle')} checked={stageRouting.enabled} disabled={saving}
            onChange={event => stageRouting.onToggle?.(event.target.checked)} />}
        </div>
        {stageRouting.ready ? <div className="model-orchestration-roles">
          <div className="model-orchestration-role">
            <span className="model-orchestration-role-label">{t('chat.orchestrationPlanner')}:</span>
            <span className="model-orchestration-role-model">{modelNameOf(data, stageRouting.plan) ?? '—'}</span>
          </div>
          <div className="model-orchestration-role">
            <span className="model-orchestration-role-label">{t('chat.orchestrationExecutor')}:</span>
            <span className="model-orchestration-role-model">{modelNameOf(data, stageRouting.execute) ?? '—'}</span>
          </div>
          {stageRouting.verify && <div className="model-orchestration-role">
            <span className="model-orchestration-role-label">{t('chat.orchestrationVerifier')}:</span>
            <span className="model-orchestration-role-model">{modelNameOf(data, stageRouting.verify) ?? '—'}</span>
          </div>}
        </div> : <p className="model-orchestration-hint">{t('chat.stageRoutingUnavailable')}</p>}
      </section>}
      {!data && !error && <p role="status">{t('chat.loadingModels')}</p>}
      {error && <p role="alert">{error}</p>}
      {groups?.length === 0 && <div className="model-empty">
        <p>{needle ? t('chat.noMatchingModels') : t('chat.configureProviderHint')}</p>
        {!needle && onOpenSettings && <button className="btn btn-sm btn-primary" type="button" onClick={onOpenSettings}>{t('chat.openModelsSettings')}</button>}
      </div>}
      {groups?.map(provider => <section key={provider.id} aria-label={provider.name}>
        <h3>{provider.name}</h3>
        {provider.models.map(model => {
          const selected = !stageActive && choice?.provider === provider.id && choice.modelId === model.id
          return <button key={model.id} className="btn btn-ghost model-option" type="button" aria-pressed={selected}
            aria-disabled={saving} onClick={() => {
              if (saving || selected) return
              const nextLevel = nearestThinkingLevel(model.thinkingLevels ?? ['off'], preferredLevel)
              select({ provider: provider.id, modelId: model.id, thinkingLevel: nextLevel }, model.name)
            }}>
            <span>{model.name}</span>{selected && <Check size={15} aria-hidden="true" />}
          </button>
        })}
      </section>)}
    </div>
    {!stageActive && choice && levels.length > 1 && <EffortSlider key={choice.provider + ':' + choice.modelId} levels={levels} level={currentLevel}
      saving={saving} select={next => select({ ...choice, thinkingLevel: next }, label)} />}
  </div>
}
