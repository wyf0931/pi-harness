import { lazy, Suspense, useMemo, useState } from 'react'
import type { ComponentProps } from 'react'
import type { ExtraProps } from 'react-markdown'
import type { ArtifactKind } from '../../../packages/protocol/index.ts'
import { useI18n } from './i18n/index.ts'
import { MarkdownCodeBlock } from './MarkdownCodeBlock.tsx'
import { MarkdownContent } from './MarkdownContent.tsx'
import { MermaidBlock } from './MermaidBlock.tsx'
import { parseMarkdownFrontmatter } from './markdown-frontmatter.ts'

const ArtifactCode = lazy(() => import('./ArtifactCode.tsx'))
const ArtifactCsv = lazy(() => import('./ArtifactCsv.tsx'))

const STRICT_HTML_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"

function buildSandboxedHtmlSrcDoc(rawHtml: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${STRICT_HTML_CSP}">`
  const sanitized = rawHtml.replace(/<meta\b[^>]*http-equiv\s*=\s*(?:"content-security-policy"|'content-security-policy'|content-security-policy)[^>]*>/gi, '')
  if (/<head\b[^>]*>/i.test(sanitized)) {
    return sanitized.replace(/<head\b[^>]*>/i, match => `${match}\n${cspMeta}`)
  }
  if (/^\s*<!doctype\b[^>]*>/i.test(sanitized)) {
    return sanitized.replace(/^\s*<!doctype\b[^>]*>/i, match => `${match}\n${cspMeta}`)
  }
  return `${cspMeta}\n${sanitized}`
}

function HtmlArtifact({ name, text }: { name: string; text: string }) {
  const { t } = useI18n()
  const [mode, setMode] = useState<'preview' | 'source'>('preview')
  const srcDoc = useMemo(() => buildSandboxedHtmlSrcDoc(text), [text])
  return <div className="artifact-html">
    <div className="artifact-html-toolbar">
      <div className="join" role="tablist" aria-label={t('library.htmlViewModeAria')}>
        <button type="button" role="tab" aria-selected={mode === 'preview'}
          className={`join-item btn btn-sm${mode === 'preview' ? ' btn-active' : ''}`}
          onClick={() => setMode('preview')}>{t('library.htmlPreviewTab')}</button>
        <button type="button" role="tab" aria-selected={mode === 'source'}
          className={`join-item btn btn-sm${mode === 'source' ? ' btn-active' : ''}`}
          onClick={() => setMode('source')}>{t('library.htmlSourceTab')}</button>
      </div>
      <span className="control-muted artifact-html-note">{t('library.htmlSandboxNotice')}</span>
    </div>
    {mode === 'preview'
      ? <iframe className="artifact-html-frame" title={t('library.htmlFrameTitle', { name })}
        sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={srcDoc} />
      : <ArtifactCode name={name} text={text} />}
  </div>
}

function ArtifactMarkdownBlock({ node, ...props }: ComponentProps<'pre'> & ExtraProps) {
  const code = node?.children[0]
  if (code?.type !== 'element' || code.tagName !== 'code' ||
      !Array.isArray(code.properties.className) || !code.properties.className.includes('language-mermaid')) {
    return <MarkdownCodeBlock node={node} {...props} />
  }
  const text = code.children[0]
  // Markdown adds one display newline after the fence body. Preserve any original trailing blank lines.
  const source = text?.type === 'text' ? text.value.replace(/\n$/, '') : ''
  return <MermaidBlock source={source} streaming={false} interrupted={false} />
}

const markdownComponents = { pre: ArtifactMarkdownBlock }

export function formatSize(size: number | undefined) {
  if (size === undefined) return '—'
  if (size < 1024) return size + ' B'
  if (size < 1024 ** 2) return (size / 1024).toFixed(1) + ' KiB'
  return (size / 1024 ** 2).toFixed(1) + ' MiB'
}

function MarkdownArtifact({ text }: { text: string }) {
  const { frontmatter, body } = parseMarkdownFrontmatter(text)
  return <>
    {frontmatter && <section className="artifact-frontmatter" aria-label="Document metadata">
      {frontmatter.entries ? <table className="artifact-frontmatter-table">
        <tbody>
          {frontmatter.entries.map(entry => <tr key={entry.key}>
            <th scope="row">{entry.key}</th>
            <td>
              {entry.tags
                ? <span className="artifact-frontmatter-tags">
                  {entry.tags.map((tag, index) => <span className="artifact-frontmatter-tag" key={`${entry.key}-${index}`}>{tag}</span>)}
                </span>
                : entry.value}
            </td>
          </tr>)}
        </tbody>
      </table> : <>
        <div className="artifact-frontmatter-label">Frontmatter</div>
        <pre className="artifact-frontmatter-yaml"><code>{frontmatter.raw}</code></pre>
      </>}
    </section>}
    {body && <div className="markdown">
      <MarkdownContent text={body} components={markdownComponents} />
    </div>}
  </>
}

export function ArtifactContents({ kind, name, text }: { kind: ArtifactKind; name: string; text: string }) {
  return <div className="artifact-content" tabIndex={0} role="region" aria-label="Preview content">
    <Suspense fallback={<p role="status">Loading preview…</p>}>
      {kind === 'markdown' ? <MarkdownArtifact text={text} />
        : kind === 'html' ? <HtmlArtifact name={name} text={text} />
          : kind === 'code' ? <ArtifactCode name={name} text={text} />
            : kind === 'csv' ? <ArtifactCsv text={text} />
              : <pre className="skill-preview">{text}</pre>}
    </Suspense>
  </div>
}
