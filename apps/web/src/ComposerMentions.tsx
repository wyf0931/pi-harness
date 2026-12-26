import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'
import { FileText, Sparkles } from 'lucide-react'
import type { CommandInfo } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { isImeComposing } from './keyboard.ts'
import { useI18n } from './i18n/index.ts'

export type MentionOption =
  | { kind: 'file'; key: string; label: string; insert: string }
  | { kind: 'skill'; key: string; label: string; description?: string; insert: string }

function findMentionMatch(draft: string, cursor: number): { start: number; query: string } | null {
  const before = draft.slice(0, cursor)
  const match = /(?:^|\s)(@([^\s@]*))$/.exec(before)
  if (!match) return null
  const token = match[1]
  return {
    start: cursor - token.length,
    query: match[2],
  }
}

export function useMentionMenu({
  workspace,
  draft,
  setDraft,
  input,
  visible,
  disabled,
  session,
}: {
  workspace: string
  draft: string
  setDraft: (text: string) => void
  input: RefObject<HTMLTextAreaElement | null>
  visible: boolean
  disabled: boolean
  session?: number
}) {
  const { t } = useI18n()
  const id = useId()
  const [cursor, setCursor] = useState(0)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [selected, setSelected] = useState(0)
  const [files, setFiles] = useState<string[]>([])
  const [skills, setSkills] = useState<CommandInfo[]>([])
  const [loadingFiles, setLoadingFiles] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  const match = findMentionMatch(draft, cursor)
  const query = match?.query ?? ''
  const open = visible && focused && !disabled && !dismissed && Boolean(match)

  useEffect(() => {
    if (!visible || !workspace) return
    let active = true
    void api.commands(workspace, session)
      .then(items => {
        if (active) setSkills(items.filter(item => item.source === 'skill'))
      })
      .catch(() => {
        if (active) setSkills([])
      })
    return () => { active = false }
  }, [workspace, visible, session])

  useEffect(() => {
    if (!open || !workspace) {
      abortRef.current?.abort()
      setLoadingFiles(false)
      return
    }
    const controller = new AbortController()
    abortRef.current?.abort()
    abortRef.current = controller
    setLoadingFiles(true)
    const timer = window.setTimeout(() => {
      void api.workspaceFiles(workspace, query, 12, controller.signal)
        .then(result => {
          if (!controller.signal.aborted) {
            setFiles(result.files)
            setLoadingFiles(false)
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setFiles([])
            setLoadingFiles(false)
          }
        })
    }, query ? 60 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [open, workspace, query])

  const { fileOptions, skillOptions, options } = useMemo(() => {
    const fileItems: MentionOption[] = files.map(path => ({
      kind: 'file',
      key: 'file:' + path,
      label: path,
      insert: `@${path} `,
    }))
    const needle = query.trim().toLowerCase()
    const skillNeedle = needle.startsWith('skill:') ? needle.slice(6) : needle
    const skillItems: MentionOption[] = skills
      .filter(skill => {
        if (!needle) return true
        const bare = skill.name.replace(/^skill:/, '').toLowerCase()
        return skill.name.toLowerCase().includes(needle)
          || bare.includes(skillNeedle)
          || (skill.description?.toLowerCase().includes(needle) ?? false)
      })
      .slice(0, 8)
      .map(skill => {
        const normalized = skill.name.startsWith('skill:') ? skill.name : `skill:${skill.name}`
        return {
          kind: 'skill',
          key: 'skill:' + skill.name,
          label: normalized,
          description: skill.description,
          insert: `@${normalized} `,
        }
      })
    return {
      fileOptions: fileItems,
      skillOptions: skillItems,
      options: [...fileItems, ...skillItems],
    }
  }, [files, skills, query])

  const active = options.length ? selected % options.length : 0

  useEffect(() => {
    if (open && options.length) {
      document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' })
    }
  }, [open, active, id, options.length])

  function syncDraft(position: number) {
    setCursor(position)
    setSelected(0)
    setDismissed(false)
  }

  function choose(item: MentionOption) {
    if (!match) return
    const before = draft.slice(0, match.start)
    const afterRaw = draft.slice(cursor).replace(/^[^\s]*/, '')
    const after = afterRaw.startsWith(' ') ? afterRaw.slice(1) : afterRaw
    const nextText = before + item.insert + after
    const nextPos = before.length + item.insert.length
    setDraft(nextText)
    setCursor(nextPos)
    setSelected(0)
    setDismissed(true)
    requestAnimationFrame(() => {
      const el = input.current
      if (!el) return
      el.focus()
      if (el.value === nextText) el.setSelectionRange(nextPos, nextPos)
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
    } else if (
      options.length
      && ((event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) || event.key === 'Tab')
    ) {
      choose(options[active])
    } else {
      return false
    }
    event.preventDefault()
    return true
  }

  const menu = open ? (
    <div className="slash-menu mention-menu">
      {options.length > 0 ? (
        <div id={id} role="listbox" aria-label={t('chat.mentionsAria')} className="mention-groups">
          {fileOptions.length > 0 && (
            <div className="mention-group" role="group" aria-label={t('chat.mentionsFiles')}>
              <div className="mention-group-label">{t('chat.mentionsFiles')}</div>
              <ul className="menu">
                {fileOptions.map((item, idx) => {
                  const flatIndex = idx
                  return (
                    <li key={item.key} role="presentation">
                      <button
                        id={`${id}-${flatIndex}`}
                        type="button"
                        role="option"
                        aria-selected={flatIndex === active}
                        tabIndex={-1}
                        className={flatIndex === active ? 'menu-active' : ''}
                        onMouseDown={event => event.preventDefault()}
                        onClick={() => choose(item)}
                      >
                        <span className="mention-option-main">
                          <FileText size={14} className="mention-option-icon" aria-hidden="true" />
                          <span className="mention-option-label">{item.label}</span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {skillOptions.length > 0 && (
            <div className="mention-group" role="group" aria-label={t('chat.mentionsSkills')}>
              <div className="mention-group-label">{t('chat.mentionsSkills')}</div>
              <ul className="menu">
                {skillOptions.map((item, idx) => {
                  const flatIndex = fileOptions.length + idx
                  return (
                    <li key={item.key} role="presentation">
                      <button
                        id={`${id}-${flatIndex}`}
                        type="button"
                        role="option"
                        aria-selected={flatIndex === active}
                        tabIndex={-1}
                        className={flatIndex === active ? 'menu-active' : ''}
                        onMouseDown={event => event.preventDefault()}
                        onClick={() => choose(item)}
                      >
                        <span className="mention-option-main">
                          <Sparkles size={14} className="mention-option-icon mention-option-skill" aria-hidden="true" />
                          <span className="slash-option-main">
                            <strong className="slash-option-name" data-source="skill">@{item.label}</strong>
                            {item.kind === 'skill' && item.description && (
                              <span className="slash-description">{item.description}</span>
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <p role="status">{loadingFiles ? t('chat.mentionsLoading') : t('chat.mentionsEmpty')}</p>
      )}
    </div>
  ) : null

  return {
    open,
    id,
    activeId: open && options.length ? `${id}-${active}` : undefined,
    keyDown,
    syncDraft,
    setCursor,
    setFocused,
    menu,
  }
}
