import { lazy, Suspense } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { ArtifactKind } from '../../../packages/protocol/index.ts'

const ArtifactCode = lazy(() => import('./ArtifactCode.tsx'))
const ArtifactCsv = lazy(() => import('./ArtifactCsv.tsx'))

export function formatSize(size: number | undefined) {
  if (size === undefined) return '—'
  if (size < 1024) return size + ' B'
  if (size < 1024 ** 2) return (size / 1024).toFixed(1) + ' KiB'
  return (size / 1024 ** 2).toFixed(1) + ' MiB'
}

export function ArtifactContents({ kind, name, text }: { kind: ArtifactKind; name: string; text: string }) {
  return <div className="artifact-content" tabIndex={0} role="region" aria-label="Preview content">
    <Suspense fallback={<p role="status">Loading preview…</p>}>
      {kind === 'markdown' ? <div className="markdown">
        <Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']}>{text}</Markdown>
      </div> : kind === 'code' ? <ArtifactCode name={name} text={text} />
        : kind === 'csv' ? <ArtifactCsv text={text} />
          : <pre className="skill-preview">{text}</pre>}
    </Suspense>
  </div>
}
