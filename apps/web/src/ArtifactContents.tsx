import { lazy, Suspense } from 'react'
import type { ComponentProps } from 'react'
import type { ExtraProps } from 'react-markdown'
import type { ArtifactKind } from '../../../packages/protocol/index.ts'
import { InteractiveCanvas } from './InteractiveCanvas.tsx'
import { MarkdownCodeBlock } from './MarkdownCodeBlock.tsx'
import { MarkdownContent } from './MarkdownContent.tsx'
import { MermaidBlock } from './MermaidBlock.tsx'
import { parseMarkdownFrontmatter } from './markdown-frontmatter.ts'

const ArtifactCode = lazy(() => import('./ArtifactCode.tsx'))
const ArtifactCsv = lazy(() => import('./ArtifactCsv.tsx'))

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

export function ArtifactContents({ kind, name, text, compact = false }: {
  kind: ArtifactKind; name: string; text: string; compact?: boolean
}) {
  return <div className="artifact-content" tabIndex={0} role="region" aria-label="Preview content">
    <Suspense fallback={<p role="status">Loading preview…</p>}>
      {kind === 'markdown' ? <MarkdownArtifact text={text} />
        : kind === 'html' ? <InteractiveCanvas name={name} format="html" source={text} compact={compact} />
          : kind === 'svg' ? <InteractiveCanvas name={name} format="svg" source={text} compact={compact} />
            : kind === 'code' ? <ArtifactCode name={name} text={text} />
              : kind === 'csv' ? <ArtifactCsv text={text} />
                : <pre className="skill-preview">{text}</pre>}
    </Suspense>
  </div>
}
