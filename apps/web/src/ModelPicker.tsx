import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, Cpu } from 'lucide-react'
import { nearestThinkingLevel, type ModelChoice, type ModelSettings, type SessionModelChoice, type ThinkingLevel } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { useLoad } from './control-ui.tsx'
import { THINKING_LEVEL_LABELS, useI18n } from './i18n/index.ts'

export type ModelPickerProps = {
  label: string
  choice?: ModelChoice
  thinkingLevel?: ThinkingLevel
  disabled: boolean
  catalogRevision?: object
  onConfigure?: (choice: ModelChoice) => void
  onSelect: (choice: SessionModelChoice, label: string) => void
}

export function ModelPicker({ label, choice, thinkingLevel, disabled, catalogRevision, onConfigure, onSelect }: ModelPickerProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const loadCatalog = useCallback(() => controls.models(), [catalogRevision])
  const { data, error } = useLoad(loadCatalog, 0, true)
  const currentProvider = data?.providers.find(provider => provider.id === choice?.provider)
  const currentModel = currentProvider?.models.find(model => model.id === choice?.modelId)
  const levels = currentModel?.thinkingLevels ?? ['off']
  const level = nearestThinkingLevel(levels, thinkingLevel)
  const canAdjust = levels.length > 1 && Boolean(choice)
  const unconfigured = currentProvider?.custom && levels.length === 1 && levels[0] === 'off'
    && !currentProvider.custom.models.find(model => model.id === choice?.modelId)?.thinkingLevelMap
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  function close() {
    trigger.current?.focus()
    setOpen(false)
  }
  const visible = open && !disabled
  return <div className="model-picker" ref={root}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
    onKeyDown={event => {
      if (visible && event.key === 'Escape') { event.stopPropagation(); close() }
    }}>
    <button className="btn btn-ghost model-trigger" type="button" ref={trigger} disabled={disabled}
      aria-label={t('chat.selectModelCurrent', { label })} aria-expanded={visible} aria-controls={visible ? id : undefined}
      onClick={() => setOpen(value => !value)}>
      <Cpu size={15} /><span>{label}</span><ChevronDown size={13} />
    </button>
    {canAdjust && choice ? <label className="model-effort">
      <span>{t('chat.thinkingLevel')}</span>
      <select className="select" aria-label={t('chat.thinkingLevel')} disabled={disabled}
        value={level} onChange={event => {
          setOpen(false)
          onSelect({ ...choice, thinkingLevel: event.target.value as ThinkingLevel }, label)
        }}>
        {levels.map(item => <option key={item} value={item}>{t(THINKING_LEVEL_LABELS[item])}</option>)}
      </select>
    </label> : unconfigured && onConfigure && choice ? <button className="btn btn-ghost model-effort-configure" type="button"
      title={t('chat.thinkingNotConfiguredHint')} disabled={disabled}
      onClick={() => { setOpen(false); onConfigure(choice) }}>
      {t('chat.thinkingConfigure')}
    </button> : currentModel && <span className="model-effort-fixed" title={t('chat.thinkingFixedHint')}>
      {t('chat.thinkingLevel')} · {t(THINKING_LEVEL_LABELS[level])}
    </span>}
    {visible && <ModelOptions id={id} choice={choice} thinkingLevel={thinkingLevel} data={data} error={error}
      select={(next, name) => { close(); onSelect(next, name) }} />}
  </div>
}

function ModelOptions({ id, choice, thinkingLevel, data, error, select }: {
  id: string; choice?: ModelChoice; thinkingLevel?: ThinkingLevel; data?: ModelSettings; error: string; select: (choice: SessionModelChoice, name: string) => void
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
      if (event.target instanceof HTMLSelectElement || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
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
            onClick={() => {
              const nextLevel = nearestThinkingLevel(model.thinkingLevels ?? ['off'], preferredLevel)
              select({ provider: provider.id, modelId: model.id, thinkingLevel: nextLevel }, model.name)
            }}>
            <span>{model.name}</span>{selected && <Check size={15} />}
          </button>
        })}
      </section>)}
    </div>
  </div>
}
