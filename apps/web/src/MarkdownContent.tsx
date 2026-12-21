import Markdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { markdownTableComponents } from './MarkdownTables.tsx'

export function MarkdownContent({ text, components }: { text: string; components?: Components }) {
  const merged = components ? { ...markdownTableComponents, ...components } : markdownTableComponents
  return <Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']} components={merged}>{text}</Markdown>
}
