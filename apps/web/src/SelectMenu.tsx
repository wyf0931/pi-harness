import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { usePointerBlurGuard } from './popover-guard.ts'

export type SelectMenuOption = {
  value: string
  label: string
}

export type SelectMenuGroup = {
  label?: string
  options: SelectMenuOption[]
}

export type SelectMenuProps = {
  ariaLabel: string
  icon: ReactNode
  value: string
  fallbackLabel?: string
  groups: SelectMenuGroup[]
  disabled?: boolean
  className?: string
  onSelect: (value: string) => void
}

export function SelectMenu({ ariaLabel, icon, value, fallbackLabel, groups, disabled = false, className, onSelect }: SelectMenuProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const blurGuard = usePointerBlurGuard(open)
  const id = useId()

  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  const visible = open && !disabled

  useEffect(() => {
    if (!visible) return
    const selected = list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
      ?? list.current?.querySelector<HTMLButtonElement>('.select-menu-option')
    selected?.focus()
  }, [visible])

  function close() {
    trigger.current?.focus()
    setOpen(false)
  }

  const allOptions = groups.flatMap(group => group.options)
  const currentLabel = allOptions.find(option => option.value === value)?.label ?? fallbackLabel ?? value

  return <div className={className ? `select-menu ${className}` : 'select-menu'} ref={root}
    onPointerDown={blurGuard.press}
    onBlur={event => { if (blurGuard.closes(event)) setOpen(false) }}
    onKeyDown={event => {
      if (visible && event.key === 'Escape') { event.stopPropagation(); close() }
    }}>
    <button className="btn btn-ghost select-menu-trigger" type="button" ref={trigger} disabled={disabled}
      role="combobox" aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={visible} aria-controls={visible ? id : undefined}
      onClick={() => setOpen(current => !current)}>
      {icon}
      <span>{currentLabel}</span>
      <ChevronDown size={14} className="select-menu-chevron" aria-hidden="true" />
    </button>
    {visible && <div id={id} ref={list} className="select-menu-popover" role="listbox" aria-label={ariaLabel}
      onKeyDown={event => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.select-menu-option'))
        if (!buttons.length) return
        event.preventDefault()
        const index = buttons.findIndex(button => button === event.target)
        const next = event.key === 'Home' ? buttons[0]
          : event.key === 'End' ? buttons[buttons.length - 1]
          : event.key === 'ArrowDown' ? buttons[(index + 1) % buttons.length]
          : buttons[(index - 1 + buttons.length) % buttons.length]
        next?.focus()
      }}>
      <div className="select-menu-groups">
        {groups.filter(group => group.options.length > 0).map((group, groupIndex) => (
          <section key={group.label ?? groupIndex} aria-label={group.label}>
            {group.label && <h3>{group.label}</h3>}
            {group.options.map(option => {
              const selected = option.value === value
              return <button key={option.value} className="btn btn-ghost select-menu-option" type="button"
                role="option" aria-selected={selected}
                onClick={() => { close(); onSelect(option.value) }}>
                <span>{option.label}</span>
                {selected && <Check size={15} aria-hidden="true" />}
              </button>
            })}
          </section>
        ))}
      </div>
    </div>}
  </div>
}
