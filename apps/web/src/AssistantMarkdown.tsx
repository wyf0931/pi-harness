import { createContext, useContext } from 'react'
import type { ComponentProps } from 'react'
import type { ExtraProps } from 'react-markdown'
import { MarkdownCodeBlock } from './MarkdownCodeBlock.tsx'
import { MarkdownContent } from './MarkdownContent.tsx'
import { MermaidBlock } from './MermaidBlock.tsx'

type Generation = 'streaming' | 'interrupted' | 'complete'
const GenerationState = createContext<Generation>('complete')

function MarkdownBlock({ node, ...props }: ComponentProps<'pre'> & ExtraProps) {
  const generation = useContext(GenerationState)
  const code = node?.children[0]
  if (code?.type !== 'element' || code.tagName !== 'code' ||
      !Array.isArray(code.properties.className) || !code.properties.className.includes('language-mermaid')) {
    return <MarkdownCodeBlock node={node} {...props} />
  }
  const text = code.children[0]
  // Markdown adds one display newline after the fence body. Preserve any original trailing blank lines.
  const source = text?.type === 'text' ? text.value.replace(/\n$/, '') : ''
  return <MermaidBlock source={source} streaming={generation === 'streaming'} interrupted={generation === 'interrupted'} />
}

const components = { pre: MarkdownBlock }

export function AssistantMarkdown({ text, generation }: { text: string; generation: Generation }) {
  return <article className="assistant-message">
    <div className="markdown">
      <GenerationState.Provider value={generation}>
        <MarkdownContent text={text} components={components} />
      </GenerationState.Provider>
    </div>
  </article>
}
