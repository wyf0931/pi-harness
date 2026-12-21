import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Check, ChevronDown, Cpu } from 'lucide-react'
import { nearestThinkingLevel, type ModelChoice, type ModelSettings, type SessionModelChoice, type ThinkingLevel } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { useLoad } from './control-ui.tsx'
import { THINKING_LEVEL_LABELS, useI18n, type MessageKey } from './i18n/index.ts'

export type ModelPickerProps = {
  label: string
  choice?: ModelChoice
  thinkingLevel?: ThinkingLevel
  disabled: boolean
  saving?: boolean
  catalogRevision?: object
  onSelect: (choice: SessionModelChoice, label: string) => void
}

export function ModelPicker({ label, choice, thinkingLevel, disabled, saving, catalogRevision, onSelect }: ModelPickerProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const pointerDownInside = useRef(false)
  const id = useId()
  const loadCatalog = useCallback(() => controls.models(), [catalogRevision])
  const { data, error } = useLoad(loadCatalog, 0, true)
  const currentModel = data?.providers.find(provider => provider.id === choice?.provider)?.models.find(model => model.id === choice?.modelId)
  const levels = currentModel?.thinkingLevels ?? ['off']
  const level = nearestThinkingLevel(levels, thinkingLevel)
  const effortLabel = levels.length > 1 || level !== 'off' ? t(THINKING_LEVEL_LABELS[level]) : undefined
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    function release() { pointerDownInside.current = false }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      trigger.current?.focus()
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      pointerDownInside.current = false
    }
  }, [open])
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])

  function close() {
    trigger.current?.focus()
    setOpen(false)
  }
  const visible = open && !disabled
  return <div className="model-picker" ref={root}
    onPointerDown={() => { pointerDownInside.current = true }}
    onBlur={event => {
      if (event.currentTarget.contains(event.relatedTarget)) return
      // WebKit does not focus buttons on click, so the search input blurs with a null relatedTarget
      // before the option's click handler runs. Keep the popover open until the pointer gesture ends.
      if (pointerDownInside.current) return
      setOpen(false)
    }}
    onKeyDown={event => {
      if (visible && event.key === 'Escape') { event.stopPropagation(); close() }
    }}>
    <button className="btn btn-ghost model-trigger" type="button" ref={trigger} disabled={disabled}
      aria-label={t('chat.selectModelCurrent', { label })} aria-expanded={visible} aria-controls={visible ? id : undefined}
      onClick={() => setOpen(value => !value)}>
      <Cpu size={15} aria-hidden="true" /><span className="model-trigger-name">{label}</span>
      {effortLabel && <span className="model-effort-value" aria-label={t('chat.thinkingLevel') + ' ' + effortLabel}>{effortLabel}</span>}
      <ChevronDown size={13} aria-hidden="true" />
    </button>
    {visible && <ModelOptions id={id} choice={choice} label={label} thinkingLevel={thinkingLevel} data={data} error={error}
      saving={Boolean(saving)} select={onSelect} />}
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

function ModelOptions({ id, choice, label, thinkingLevel, data, error, saving, select }: {
  id: string; choice?: ModelChoice; label: string; thinkingLevel?: ThinkingLevel; data?: ModelSettings; error: string; saving: boolean
  select: (choice: SessionModelChoice, name: string) => void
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
      {!data && !error && <p role="status">{t('chat.loadingModels')}</p>}
      {error && <p role="alert">{error}</p>}
      {groups?.length === 0 && <p>{needle ? t('chat.noMatchingModels') : t('chat.configureProviderHint')}</p>}
      {groups?.map(provider => <section key={provider.id} aria-label={provider.name}>
        <h3>{provider.name}</h3>
        {provider.models.map(model => {
          const selected = choice?.provider === provider.id && choice.modelId === model.id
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
    {choice && levels.length > 1 && <EffortSlider key={choice.provider + ':' + choice.modelId} levels={levels} level={currentLevel}
      saving={saving} select={next => select({ ...choice, thinkingLevel: next }, label)} />}
  </div>
}
