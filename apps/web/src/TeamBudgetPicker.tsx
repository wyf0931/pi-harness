import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ChevronDown, ChevronRight, Gauge, RotateCcw } from 'lucide-react'
import type { TeamBudget } from '../../../packages/protocol/index.ts'
import { isImeComposing } from './keyboard.ts'
import { useI18n } from './i18n/index.ts'
import { usePointerBlurGuard } from './popover-guard.ts'

const DURATION_STOPS_MS = [5, 10, 15, 20, 30, 45, 60, 90, 120].map(m => m * 60_000)
const TOKEN_STOPS = [500_000, 1_000_000, 2_000_000, 4_000_000, 5_000_000, 10_000_000, 15_000_000, 20_000_000, 30_000_000, 50_000_000]
const DELEGATION_STOPS = [2, 5, 8, 10, 12, 16, 20, 30, 50, 100]
const CHILD_TURN_STOPS = [5, 10, 20, 30, 40, 60, 80, 100, 150, 200]

export function normalizeBudgetClient(budget?: TeamBudget): TeamBudget | undefined {
  if (!budget) return undefined
  const maxDurationMs = typeof budget.maxDurationMs === 'number' && Number.isFinite(budget.maxDurationMs) && budget.maxDurationMs > 0
    ? Math.floor(budget.maxDurationMs)
    : undefined
  const maxTotalTokens = typeof budget.maxTotalTokens === 'number' && Number.isFinite(budget.maxTotalTokens) && budget.maxTotalTokens > 0
    ? Math.floor(budget.maxTotalTokens)
    : undefined
  const maxDelegations = typeof budget.maxDelegations === 'number' && Number.isFinite(budget.maxDelegations) && budget.maxDelegations >= 1
    ? Math.floor(budget.maxDelegations)
    : undefined
  const maxChildTurns = typeof budget.maxChildTurns === 'number' && Number.isFinite(budget.maxChildTurns) && budget.maxChildTurns >= 1
    ? Math.floor(budget.maxChildTurns)
    : undefined
  if (maxDurationMs === undefined && maxTotalTokens === undefined && maxDelegations === undefined && maxChildTurns === undefined) {
    return undefined
  }
  return {
    ...(maxDurationMs !== undefined ? { maxDurationMs } : {}),
    ...(maxTotalTokens !== undefined ? { maxTotalTokens } : {}),
    ...(maxDelegations !== undefined ? { maxDelegations } : {}),
    ...(maxChildTurns !== undefined ? { maxChildTurns } : {}),
  }
}

export function budgetsEqual(a?: TeamBudget, b?: TeamBudget): boolean {
  const left = normalizeBudgetClient(a)
  const right = normalizeBudgetClient(b)
  return left?.maxDurationMs === right?.maxDurationMs
    && left?.maxTotalTokens === right?.maxTotalTokens
    && left?.maxDelegations === right?.maxDelegations
    && left?.maxChildTurns === right?.maxChildTurns
}

export function formatTeamBudgetDuration(ms: number): string {
  const safe = Math.max(0, Math.round(ms))
  if (safe < 60_000) return `${Math.max(1, Math.round(safe / 1000))}s`
  const minutes = Math.round(safe / 60_000)
  return `${minutes}m`
}

export function formatTeamBudgetTokens(tokens: number, compact = false): string {
  const safe = Math.max(0, Math.round(tokens))
  const suffix = compact ? '' : ' tok'
  if (safe >= 1_000_000) {
    const m = safe / 1_000_000
    return `${Number.isInteger(m) ? m : Number(m.toFixed(1))}M${suffix}`
  }
  if (safe >= 1_000) {
    const k = safe / 1_000
    return `${Number.isInteger(k) ? k : Number(k.toFixed(1))}k${suffix}`
  }
  return `${safe}${suffix}`
}

export function formatTeamBudgetSummary(budget?: TeamBudget, options?: { compact?: boolean; primaryOnly?: boolean }): string | undefined {
  const normalized = normalizeBudgetClient(budget)
  if (!normalized) return undefined
  const parts: string[] = []
  if (normalized.maxDurationMs !== undefined) parts.push(formatTeamBudgetDuration(normalized.maxDurationMs))
  if (normalized.maxTotalTokens !== undefined) parts.push(formatTeamBudgetTokens(normalized.maxTotalTokens, options?.compact))
  if (!options?.primaryOnly) {
    if (normalized.maxDelegations !== undefined) parts.push(`${normalized.maxDelegations} del`)
    if (normalized.maxChildTurns !== undefined) parts.push(`${normalized.maxChildTurns} turns`)
  }
  return parts.length ? parts.join(' · ') : undefined
}

function buildStops(base: readonly number[], current: number | undefined): (number | undefined)[] {
  const values = current !== undefined && !base.includes(current)
    ? [...base, current].sort((a, b) => a - b)
    : [...base]
  return [...values, undefined]
}

function BudgetSlider({
  label,
  baseStops,
  value,
  format,
  formatBound,
  unlimitedLabel,
  disabled,
  onChange,
}: {
  label: string
  baseStops: readonly number[]
  value: number | undefined
  format: (value: number) => string
  formatBound?: (value: number) => string
  unlimitedLabel: string
  disabled: boolean
  onChange: (next: number | undefined) => void
}) {
  const stops = useMemo(() => buildStops(baseStops, value), [baseStops, value])
  const [preview, setPreview] = useState<number | null | undefined>(undefined)
  const dragging = useRef(false)
  const sliderId = useId()
  const displayed = preview === undefined ? value : (preview === null ? undefined : preview)
  const index = displayed === undefined
    ? stops.length - 1
    : Math.max(0, stops.indexOf(displayed))
  const progress = stops.length > 1 ? (index / (stops.length - 1)) * 100 : 100
  const displayText = displayed === undefined ? unlimitedLabel : format(displayed)
  const minText = (formatBound ?? format)(stops[0] as number)

  useEffect(() => {
    if (!disabled && !dragging.current) setPreview(undefined)
  }, [value, disabled])

  function commit(next: number | undefined) {
    if (disabled) return
    setPreview(undefined)
    if (next !== value) onChange(next)
  }

  return (
    <div className="team-budget-slider-group">
      <div className="team-budget-slider-head">
        <label htmlFor={sliderId}>{label}</label>
        <output htmlFor={sliderId} data-unlimited={displayed === undefined || undefined}>{displayText}</output>
      </div>
      <input
        id={sliderId}
        className="team-budget-slider"
        type="range"
        min={0}
        max={stops.length - 1}
        step={1}
        value={index}
        aria-label={label}
        aria-valuetext={displayText}
        disabled={disabled}
        style={{ '--budget-progress': `${progress}%` } as CSSProperties}
        onPointerDown={() => {
          if (disabled) return
          dragging.current = true
        }}
        onPointerUp={event => {
          if (!dragging.current) return
          dragging.current = false
          commit(stops[Number(event.currentTarget.value)])
        }}
        onPointerCancel={() => {
          dragging.current = false
          setPreview(undefined)
        }}
        onChange={event => {
          if (disabled) return
          const next = stops[Number(event.currentTarget.value)]
          if (dragging.current) setPreview(next === undefined ? null : next)
          else commit(next)
        }}
      />
      <div className="team-budget-slider-bounds" aria-hidden="true">
        <span>{minText}</span>
        <span>{unlimitedLabel}</span>
      </div>
    </div>
  )
}

export function TeamBudgetPicker({
  budget,
  defaultBudget,
  busy = false,
  disabled = false,
  saving = false,
  onChange,
}: {
  budget?: TeamBudget
  defaultBudget?: TeamBudget
  busy?: boolean
  disabled?: boolean
  saving?: boolean
  onChange: (next: TeamBudget | undefined) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const blurGuard = usePointerBlurGuard(open)
  const panelId = useId()

  const normalized = normalizeBudgetClient(budget)
  const normalizedDefault = normalizeBudgetClient(defaultBudget)
  const isModified = !budgetsEqual(normalized, normalizedDefault)
  const controlsLocked = busy || disabled || saving

  const primarySummary = formatTeamBudgetSummary(normalized, { primaryOnly: true })
  const compactPrimarySummary = formatTeamBudgetSummary(normalized, { primaryOnly: true, compact: true })
  const fallbackSummary = formatTeamBudgetSummary(normalized)
  const fullSummary = formatTeamBudgetSummary(normalized) ?? t('teams.budgetOptionalPlaceholder')
  const triggerDesktopText = primarySummary ?? fallbackSummary ?? t('teams.budgetOptionalPlaceholder')
  const triggerMobileText = compactPrimarySummary ?? fallbackSummary ?? t('teams.budgetOptionalPlaceholder')
  const defaultSummary = formatTeamBudgetSummary(normalizedDefault) ?? t('teams.budgetOptionalPlaceholder')
  const advancedParts: string[] = []
  if (normalized?.maxDelegations !== undefined) advancedParts.push(`${normalized.maxDelegations} del`)
  if (normalized?.maxChildTurns !== undefined) advancedParts.push(`${normalized.maxChildTurns} turns`)
  const advancedSummary = advancedParts.length ? advancedParts.join(' · ') : t('teams.budgetOptionalPlaceholder')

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

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  function updateField<K extends keyof TeamBudget>(key: K, value: number | undefined) {
    const next: TeamBudget = { ...normalized }
    if (value === undefined) delete next[key]
    else next[key] = value
    onChange(normalizeBudgetClient(next))
  }

  const visible = open && !disabled
  const triggerAria = t('teams.composerBudgetAria', { summary: fullSummary })
  const triggerTitle = busy ? `${triggerAria} — ${t('teams.composerBudgetLockedHint')}` : triggerAria

  return (
    <div
      className="team-budget-picker"
      ref={root}
      onPointerDown={blurGuard.press}
      onBlur={event => {
        if (blurGuard.closes(event)) setOpen(false)
      }}
      onKeyDown={event => {
        if (isImeComposing(event)) return
        if (visible && event.key === 'Escape') {
          event.stopPropagation()
          trigger.current?.focus()
          setOpen(false)
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="btn btn-ghost team-budget-trigger"
        disabled={disabled}
        data-modified={isModified || undefined}
        data-unlimited={!normalized || undefined}
        aria-label={triggerAria}
        aria-expanded={visible}
        aria-controls={visible ? panelId : undefined}
        title={triggerTitle}
        onClick={() => setOpen(value => !value)}
      >
        <Gauge size={14} aria-hidden="true" />
        <span className="team-budget-trigger-prefix">{t('teams.composerBudgetChipPrefix')} · </span>
        <span className="team-budget-trigger-value team-budget-value-desktop">{triggerDesktopText}</span>
        <span className="team-budget-trigger-value team-budget-value-mobile" aria-hidden="true">{triggerMobileText}</span>
      </button>

      {visible && (
        <div
          id={panelId}
          className="team-budget-popover"
          role="region"
          aria-label={t('teams.composerBudgetTitle')}
        >
          <div className="team-budget-popover-head">
            <div className="team-budget-popover-heading">
              <Gauge size={14} aria-hidden="true" />
              <strong>{t('teams.composerBudgetTitle')}</strong>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-xs team-budget-reset"
              disabled={controlsLocked || !isModified}
              onClick={() => onChange(normalizedDefault)}
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>{t('teams.composerBudgetReset')}</span>
            </button>
          </div>
          <p className="team-budget-popover-note">
            {busy ? t('teams.composerBudgetLockedHint') : t('teams.composerBudgetScopeHint')}
          </p>

          <div className="team-budget-sliders">
            <BudgetSlider
              label={t('teams.budgetMaxDuration')}
              baseStops={DURATION_STOPS_MS}
              value={normalized?.maxDurationMs}
              format={formatTeamBudgetDuration}
              unlimitedLabel={t('teams.budgetOptionalPlaceholder')}
              disabled={controlsLocked}
              onChange={value => updateField('maxDurationMs', value)}
            />
            <BudgetSlider
              label={t('teams.budgetMaxTokens')}
              baseStops={TOKEN_STOPS}
              value={normalized?.maxTotalTokens}
              format={value => formatTeamBudgetTokens(value)}
              formatBound={value => formatTeamBudgetTokens(value, true)}
              unlimitedLabel={t('teams.budgetOptionalPlaceholder')}
              disabled={controlsLocked}
              onChange={value => updateField('maxTotalTokens', value)}
            />
          </div>

          <button
            type="button"
            className="team-budget-more-toggle"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen(value => !value)}
          >
            {moreOpen ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
            <span>{t('teams.composerBudgetMore')}</span>
            <span className="team-budget-more-summary">{advancedSummary}</span>
          </button>

          {moreOpen && (
            <div className="team-budget-sliders team-budget-sliders-more">
              <BudgetSlider
                label={t('teams.budgetMaxDelegations')}
                baseStops={DELEGATION_STOPS}
                value={normalized?.maxDelegations}
                format={value => String(value)}
                unlimitedLabel={t('teams.budgetOptionalPlaceholder')}
                disabled={controlsLocked}
                onChange={value => updateField('maxDelegations', value)}
              />
              <BudgetSlider
                label={t('teams.budgetMaxChildTurns')}
                baseStops={CHILD_TURN_STOPS}
                value={normalized?.maxChildTurns}
                format={value => String(value)}
                unlimitedLabel={t('teams.budgetOptionalPlaceholder')}
                disabled={controlsLocked}
                onChange={value => updateField('maxChildTurns', value)}
              />
            </div>
          )}

          {isModified && (
            <p className="team-budget-default-diff">
              {t('teams.composerBudgetDefaultDiff', { summary: defaultSummary })}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
