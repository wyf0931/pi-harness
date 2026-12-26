import Markdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { parseExternalWebUrl } from './external-links.ts'
import { MarkdownCodeBlock } from './MarkdownCodeBlock.tsx'
import { markdownTableComponents } from './MarkdownTables.tsx'

const defaultComponents: Components = {
  ...markdownTableComponents,
  pre: MarkdownCodeBlock,
  a({ href, rel, target, ...props }) {
    const isExternal = Boolean(parseExternalWebUrl(href))
    return (
      <a
        {...props}
        href={href}
        target={isExternal ? '_blank' : target}
        rel={isExternal ? 'noopener noreferrer' : rel}
      />
    )
  },
}

export function MarkdownContent({ text, components }: { text: string; components?: Components }) {
  const merged = components ? { ...defaultComponents, ...components } : defaultComponents
  return <Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']} components={merged}>{text}</Markdown>
}
