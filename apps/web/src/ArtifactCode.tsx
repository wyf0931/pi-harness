import highlight from 'highlight.js/lib/common'

const aliases: Record<string, string> = {
  cjs: 'js', mjs: 'js', cts: 'ts', mts: 'ts', jsx: 'js', tsx: 'typescript',
  yml: 'yaml', sh: 'bash', zsh: 'bash', fish: 'bash', svg: 'xml', vue: 'xml',
  svelte: 'xml', dockerfile: 'bash', toml: 'ini', conf: 'ini', h: 'c', hpp: 'cpp', cc: 'cpp', jsonc: 'json',
}

export default function ArtifactCode({ name, text }: { name: string; text: string }) {
  const extension = name.split('.').at(-1)?.toLowerCase() ?? ''
  const language = aliases[extension] ?? extension
  const result = highlight.getLanguage(language) ? highlight.highlight(text, { language }) : undefined
  // highlight.js escapes the source text before returning token markup.
  return <pre className="skill-preview">{result
    ? <code dangerouslySetInnerHTML={{ __html: result.value }} />
    : <code>{text}</code>}</pre>
}
