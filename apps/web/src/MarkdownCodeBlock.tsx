import { useState } from 'react'
import type { ComponentProps } from 'react'
import type { ExtraProps } from 'react-markdown'
import { Check, Copy, WrapText } from 'lucide-react'
import { useI18n } from './i18n/index.ts'
import { useClipboardFeedback } from './useClipboardFeedback.ts'

type HastLike = {
  type?: string
  tagName?: string
  value?: string
  properties?: { className?: unknown }
  children?: HastLike[]
}

function extractText(node: HastLike | undefined): string {
  if (!node) return ''
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(extractText).join('')
}

function extractLanguage(code: HastLike | undefined): string {
  const classes = code?.properties?.className
  if (!Array.isArray(classes)) return ''
  const entry = classes.find((item): item is string => typeof item === 'string' && item.startsWith('language-'))
  return entry ? entry.slice('language-'.length) : ''
}

export function MarkdownCodeBlock({ node, children, ...props }: ComponentProps<'pre'> & ExtraProps) {
  const { t } = useI18n()
  const { copy, status } = useClipboardFeedback()
  const [wrapped, setWrapped] = useState(false)
  const firstChild = node?.children[0] as HastLike | undefined
  const code = firstChild?.type === 'element' && firstChild.tagName === 'code' ? firstChild : undefined
  const language = extractLanguage(code)
  const raw = extractText(code ?? (node as HastLike | undefined))
  const source = raw.replace(/\n$/, '')
  const copied = status === 'copied'

  if (!source) return <pre {...props}>{children}</pre>

  return <div className="md-code-block" data-wrap={wrapped ? 'true' : 'false'}>
    <div className="md-code-block__header">
      <span className="md-code-block__lang">{language}</span>
      <div className="md-code-block__actions">
        <button
          type="button"
          className="md-code-block__btn"
          aria-label={wrapped ? t('chat.unwrapCode') : t('chat.wrapCode')}
          title={wrapped ? t('chat.unwrapCode') : t('chat.wrapCode')}
          aria-pressed={wrapped}
          onClick={() => setWrapped(current => !current)}
        >
          <WrapText size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="md-code-block__btn"
          aria-label={copied ? t('chat.codeCopied') : t('chat.copyCode')}
          title={copied ? t('chat.codeCopied') : t('chat.copyCode')}
          onClick={() => void copy(source)}
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        </button>
      </div>
    </div>
    <pre {...props}>{children}</pre>
  </div>
}
