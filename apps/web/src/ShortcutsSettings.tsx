import { useEffect, useState } from 'react'
import { Keyboard, RotateCcw } from 'lucide-react'
import { FieldHelp } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { isImeComposing } from './keyboard.ts'
import {
  customizableShortcuts,
  eventToShortcutBinding,
  fixedShortcuts,
  formatShortcut,
  resetAllShortcuts,
  resetShortcutBinding,
  setShortcutBinding,
  shortcutBindingIssue,
  shortcutCategories,
  useShortcutState,
} from './shortcuts.ts'
import type { ShortcutActionId } from './shortcuts.ts'

export function ShortcutsSettings() {
  const { t } = useI18n()
  const state = useShortcutState()
  const [editing, setEditing] = useState<ShortcutActionId>()
  const [error, setError] = useState('')
  const hasOverrides = Object.keys(state.overrides).length > 0

  useEffect(() => {
    if (!editing) return
    const actionId = editing
    function onKeyDown(event: KeyboardEvent) {
      if (event.repeat || isImeComposing(event)) return
      event.preventDefault()
      event.stopPropagation()
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
      if (event.key === 'Escape') {
        setEditing(undefined)
        setError('')
        return
      }
      if (['Control', 'Alt', 'Shift', 'Meta', 'OS'].includes(event.key)) return
      const binding = eventToShortcutBinding(event)
      if (!binding) return
      const issue = shortcutBindingIssue(binding, actionId, state.bindings)
      if (issue?.kind === 'modifier') {
        setError(t('shortcuts.errorModifier'))
        return
      }
      if (issue?.kind === 'conflict') {
        setError(t('shortcuts.errorConflict', { action: t(issue.labelKey) }))
        return
      }
      setShortcutBinding(actionId, binding)
      setEditing(undefined)
      setError('')
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [editing, state.bindings, t])

  function startEditing(actionId: ShortcutActionId) {
    setError('')
    setEditing(current => current === actionId ? undefined : actionId)
  }

  return <section className="control-list shortcuts-settings" aria-label={t('shortcuts.title')}>
    <div className="control-heading shortcuts-heading">
      <div className="field-label-with-help">
        <h2><Keyboard size={18} aria-hidden="true" />{t('shortcuts.title')}</h2>
        <FieldHelp label={t('shortcuts.helpAria')}>
          <span className="field-help-tooltip-desc">{t('shortcuts.hint')}</span>
          <span className="field-help-tooltip-desc">{t('shortcuts.platformHint')}</span>
          <span className="field-help-tooltip-desc">{t('shortcuts.omittedHint')}</span>
        </FieldHelp>
      </div>
      <button className="btn btn-ghost btn-sm" type="button" disabled={!hasOverrides}
        onClick={() => { setEditing(undefined); setError(''); resetAllShortcuts() }}>
        <RotateCcw size={14} aria-hidden="true" />{t('shortcuts.resetAll')}
      </button>
    </div>
    {error && <p role="alert" className="control-message shortcuts-error">{error}</p>}
    {shortcutCategories.map(category => {
      const editable = customizableShortcuts.filter(action => action.category === category.id)
      const fixed = fixedShortcuts.filter(action => action.category === category.id)
      if (!editable.length && !fixed.length) return null
      const headingId = 'shortcut-category-' + category.id
      return <section key={category.id} className="shortcut-category" aria-labelledby={headingId} data-category={category.id}>
        <h3 id={headingId}>{t(category.labelKey)}</h3>
        <ul className="shortcut-list">
          {editable.map(action => {
            const modified = action.id in state.overrides
            const label = t(action.labelKey)
            const binding = state.bindings[action.id]
            const active = editing === action.id
            return <li key={action.id} className="shortcut-row" data-action={action.id}>
              <div className="shortcut-info">
                <strong>{label}</strong>
                {action.descriptionKey && <span className="control-muted">{t(action.descriptionKey)}</span>}
              </div>
              <div className="shortcut-controls">
                {modified && <span className="shortcut-modified">{t('shortcuts.modified')}</span>}
                <button type="button" className="btn btn-ghost btn-sm shortcut-key-button" data-editing={active ? 'true' : undefined}
                  aria-label={t('shortcuts.editAria', { action: label })}
                  aria-pressed={active}
                  onClick={() => startEditing(action.id)}>
                  {active ? <span className="shortcut-listening">{t('shortcuts.pressKeys')}</span> : <kbd>{formatShortcut(binding)}</kbd>}
                </button>
                {modified && <button type="button" className="btn btn-ghost btn-sm shortcut-reset"
                  aria-label={t('shortcuts.resetAria', { action: label })}
                  onClick={() => { setError(''); setEditing(undefined); resetShortcutBinding(action.id) }}>
                  {t('common.reset')}
                </button>}
              </div>
            </li>
          })}
          {fixed.map(action => <li key={action.id} className="shortcut-row shortcut-fixed-row" data-fixed={action.id}>
            <div className="shortcut-info">
              <strong>{t(action.labelKey)}</strong>
              {action.descriptionKey && <span className="control-muted">{t(action.descriptionKey)}</span>}
            </div>
            <div className="shortcut-controls">
              <span className="shortcut-fixed-tag">{t('shortcuts.fixed')}</span>
              <span className="shortcut-fixed-keys">
                {action.bindings.map((binding, index) => <span key={binding + index} className="shortcut-fixed-key">
                  {index > 0 && <span className="shortcut-or" aria-hidden="true">/</span>}
                  <kbd>{formatShortcut(binding)}</kbd>
                </span>)}
                {action.repeat && action.repeat > 1 && <span className="shortcut-repeat">×{action.repeat}</span>}
              </span>
            </div>
          </li>)}
        </ul>
      </section>
    })}
  </section>
}
