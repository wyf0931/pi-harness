import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { CommandInfo } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText } from './control-ui.tsx'
import { isImeComposing } from './keyboard.ts'
import { useI18n } from './i18n/index.ts'

export function useSlashMenu(workspace: string, draft: string, setDraft: (text: string) => void, visible: boolean, session?: number) {
  const { t } = useI18n()
  const input = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const [commands, setCommands] = useState<CommandInfo[]>([])
  const [error, setError] = useState('')
  const [cursor, setCursor] = useState(0)
  const [selected, setSelected] = useState(0)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const token = /(?:^|\s)\/([a-z0-9_:-]*)$/i.exec(draft.slice(0, cursor))
  const open = visible && focused && !dismissed && Boolean(token)
  const options = token ? commands.filter(command => command.name.startsWith(token[1].toLowerCase())) : []
  const active = options.length ? selected % options.length : 0
  const invocation = /^(\s*)(\/([a-z0-9_:-]+))(?:\s+([\s\S]*))?$/i.exec(draft)
  const command = invocation && commands.find(item => item.name === invocation[3].toLowerCase())
  const highlight = command && invocation ? {
    leading: invocation[1],
    token: invocation[2],
    rest: draft.slice(invocation[1].length + invocation[2].length),
    source: command.source,
  } : undefined
  useEffect(() => {
    if (!visible || !workspace) return
    let current = true
    api.commands(workspace, session).then(items => {
      if (current) { setCommands(items); setError('') }
    }).catch(cause => { if (current) { setCommands([]); setError(errorText(cause)) } })
    return () => { current = false }
  }, [workspace, visible, session])
  useEffect(() => {
    if (open && options.length) document.getElementById(id + '-' + active)?.scrollIntoView({ block: 'nearest' })
  }, [open, active, id, options.length])

  function update(text: string, position: number) {
    setDraft(text)
    setCursor(position)
    setSelected(0)
    setDismissed(false)
  }

  function choose(item: CommandInfo) {
    if (!token) return
    const before = draft.slice(0, cursor - token[1].length - 1).trim()
    const after = draft.slice(cursor).replace(/^[a-z0-9_:-]*/i, '').trim()
    const prefix = '/' + item.name + ' '
    const text = prefix + [before, after].filter(Boolean).join(' ')
    update(text, text.length)
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(text.length, text.length)
    })
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!open || isImeComposing(event)) return false
    if (event.key === 'Escape') {
      event.stopPropagation()
      setDismissed(true)
    } else if (options.length && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const change = event.key === 'ArrowUp' ? -1 : 1
      setSelected((active + change + options.length) % options.length)
    } else if (options.length && event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
      choose(options[active])
    } else return false
    event.preventDefault()
    return true
  }

  return {
    input, open, id, activeId: open && options.length ? id + '-' + active : undefined,
    execution: command ? { command, args: invocation?.[4]?.trim() ?? '' } : undefined,
    highlight,
    keyDown, update, setCursor, setFocused,
    menu: open && <div className="slash-menu">
      <ul className="menu" id={id} aria-label={t('chat.slashCommands')} role="listbox">
        {options.map((item, index) => <li key={item.name} role="presentation">
          <button id={id + '-' + index} type="button" role="option" aria-selected={index === active} tabIndex={-1}
            className={index === active ? 'menu-active' : ''}
            onMouseDown={event => event.preventDefault()} onClick={() => choose(item)}>
            <span className="slash-option-main">
              <strong className="slash-option-name" data-source={item.source}>/{item.name}</strong>
              {item.argumentHint && !(item.source === 'skill' && item.argumentHint === 'Task') && <small className="slash-option-args"> {item.argumentHint}</small>}
              {item.description && <span className="slash-description">{item.description}</span>}
            </span>
            <span className="plugin-meta-tag">{item.source}</span>
          </button>
        </li>)}
      </ul>
      {!options.length && <p role="status">{error || t('chat.noMatchingCommands')}</p>}
    </div>,
  }
}
