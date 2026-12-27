import { Children, Fragment, isValidElement, type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { isImeComposing } from './keyboard.ts'
import { usePointerBlurGuard } from './popover-guard.ts'

export type SelectMenuOption = {
  value: string
  label: string
  disabled?: boolean
}

export type SelectMenuGroup = {
  label?: string
  options: SelectMenuOption[]
}

export type SelectMenuProps = {
  ariaLabel: string
  ariaDescribedBy?: string
  icon?: ReactNode
  value: string
  fallbackLabel?: string
  groups: SelectMenuGroup[]
  disabled?: boolean
  className?: string
  id?: string
  pending?: boolean
  ariaRequired?: boolean
  onSelect: (value: string) => void
}

export function SelectMenu({
  ariaLabel,
  ariaDescribedBy,
  icon,
  value,
  fallbackLabel,
  groups,
  disabled = false,
  className,
  id,
  pending,
  ariaRequired,
  onSelect,
}: SelectMenuProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const blurGuard = usePointerBlurGuard(open)
  const listId = useId()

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
    const selected = list.current?.querySelector<HTMLButtonElement>('.select-menu-option[aria-selected="true"]:not(:disabled)')
      ?? list.current?.querySelector<HTMLButtonElement>('.select-menu-option:not(:disabled)')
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
      if (isImeComposing(event)) return
      if (visible && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }}>
    <button className="btn btn-ghost select-menu-trigger" id={id} type="button" ref={trigger} disabled={disabled}
      role="combobox" aria-label={ariaLabel} aria-describedby={ariaDescribedBy} aria-haspopup="listbox"
      aria-expanded={visible} aria-controls={visible ? listId : undefined} aria-required={ariaRequired || undefined}
      title={currentLabel} data-value={value} data-pending={pending ? 'true' : undefined}
      onClick={() => setOpen(current => !current)}>
      {icon}
      <span>{currentLabel}</span>
      <ChevronDown size={14} className="select-menu-chevron" aria-hidden="true" />
    </button>
    {visible && <div id={listId} ref={list} className="select-menu-popover" role="listbox" aria-label={ariaLabel}
      onKeyDown={event => {
        if (isImeComposing(event)) return
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.select-menu-option:not(:disabled)'))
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
                role="option" aria-selected={selected} disabled={option.disabled} data-value={option.value}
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

type OptionElement = ReactElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>
type GroupElement = ReactElement<{ label?: string; children?: ReactNode }>

function nodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement(node)) return nodeText((node.props as { children?: ReactNode }).children)
  return ''
}

function optionFrom(child: OptionElement): SelectMenuOption {
  const text = nodeText(child.props.children)
  return {
    value: child.props.value !== undefined ? String(child.props.value) : text,
    label: text,
    disabled: child.props.disabled,
  }
}

function parseGroups(children: ReactNode): SelectMenuGroup[] {
  const groups: SelectMenuGroup[] = []
  let loose: SelectMenuOption[] = []
  const flush = () => {
    if (loose.length) {
      groups.push({ options: loose })
      loose = []
    }
  }
  const visit = (nodes: ReactNode) => {
    Children.forEach(nodes, child => {
      if (!isValidElement(child)) return
      if (child.type === Fragment) {
        visit((child as ReactElement<{ children?: ReactNode }>).props.children)
        return
      }
      if (child.type === 'optgroup') {
        flush()
        const group = child as GroupElement
        const options: SelectMenuOption[] = []
        Children.forEach(group.props.children, option => {
          if (isValidElement(option) && option.type === 'option') options.push(optionFrom(option as OptionElement))
        })
        groups.push({ label: group.props.label, options })
        return
      }
      if (child.type === 'option') loose.push(optionFrom(child as OptionElement))
    })
  }
  visit(children)
  flush()
  return groups
}

export type SelectProps = {
  children: ReactNode
  ariaLabel: string
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  ariaDescribedBy?: string
  id?: string
  name?: string
  disabled?: boolean
  required?: boolean
  size?: 'xs' | 'sm'
  className?: string
  fallbackLabel?: string
  pending?: boolean
}

/**
 * Shared replacement for native `<select>` controls. Renders the same custom
 * listbox popover as `SelectMenu`, accepts native `<option>` / `<optgroup>`
 * children, and mirrors `name` into a hidden input so existing FormData
 * handling keeps working.
 */
export function Select({
  children,
  ariaLabel,
  value,
  defaultValue,
  onChange,
  ariaDescribedBy,
  id,
  name,
  disabled = false,
  required = false,
  size,
  className,
  fallbackLabel,
  pending,
}: SelectProps) {
  const groups = parseGroups(children)
  const allOptions = groups.flatMap(group => group.options)
  const [innerValue, setInnerValue] = useState(() =>
    defaultValue ?? allOptions.find(option => !option.disabled)?.value ?? '')
  const currentValue = value ?? innerValue
  const classes = ['select-control', size ? `select-control-${size}` : '', className ?? ''].filter(Boolean).join(' ')

  function select(next: string) {
    if (value === undefined) setInnerValue(next)
    onChange?.(next)
  }

  return <div className={classes}>
    <SelectMenu ariaLabel={ariaLabel} ariaDescribedBy={ariaDescribedBy} id={id} value={currentValue}
      fallbackLabel={fallbackLabel} groups={groups} disabled={disabled} pending={pending}
      ariaRequired={required} onSelect={select} />
    {name && <input type="hidden" name={name} value={currentValue} />}
  </div>
}
