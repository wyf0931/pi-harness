import { createContext, useContext, useLayoutEffect, useRef } from 'react'
import type { ComponentProps } from 'react'
import type { ExtraProps } from 'react-markdown'

const InBlockquote = createContext(false)

type HastLike = {
  type?: string
  tagName?: string
  value?: string
  children?: HastLike[]
}

function hastText(node: HastLike | undefined): string {
  if (!node) return ''
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(hastText).join(' ')
}

function tableRows(table: NonNullable<ExtraProps['node']>): HastLike[] {
  const rows: HastLike[] = []
  for (const child of table.children as HastLike[]) {
    if (child.tagName === 'tr') rows.push(child)
    else if (child.tagName === 'thead' || child.tagName === 'tbody' || child.tagName === 'tfoot') {
      for (const row of child.children ?? []) {
        if (row.tagName === 'tr') rows.push(row)
      }
    }
  }
  return rows
}

function rowCells(row: HastLike): HastLike[] {
  return (row.children ?? []).filter(child => child.tagName === 'th' || child.tagName === 'td')
}

function MarkdownTable({ node, children, ...props }: ComponentProps<'table'> & ExtraProps) {
  const inBlockquote = useContext(InBlockquote)
  const rows = node ? tableRows(node) : []
  const columns = rows.reduce((max, row) => Math.max(max, rowCells(row).length), 0)
  const headers = rowCells(rows[0] ?? {}).map(cell => hastText(cell).replace(/\s+/g, ' ').trim()).filter(Boolean)
  const wide = columns >= 4 && !inBlockquote
  const label = headers.length ? 'Table: ' + headers.join(', ') : 'Table'
  const frameRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const frame = frameRef.current
    const scroll = scrollRef.current
    if (!frame || !scroll) return
    let scheduled = 0
    const measure = () => {
      scheduled = 0
      const max = scroll.scrollWidth - scroll.clientWidth
      const right = max > 1 && scroll.scrollLeft < max - 1
      const left = max > 1 && scroll.scrollLeft > 1
      frame.dataset.overflow = right ? (left ? 'both' : 'right') : left ? 'left' : 'none'
    }
    const schedule = () => {
      if (!scheduled) scheduled = requestAnimationFrame(measure)
    }
    measure()
    scroll.addEventListener('scroll', schedule, { passive: true })
    const observer = new ResizeObserver(schedule)
    observer.observe(scroll)
    if (scroll.firstElementChild) observer.observe(scroll.firstElementChild)
    return () => {
      if (scheduled) cancelAnimationFrame(scheduled)
      scroll.removeEventListener('scroll', schedule)
      observer.disconnect()
    }
  }, [children, wide])

  return <div ref={frameRef} className={`md-table md-table--${wide ? 'wide' : 'fill'}`}>
    <div ref={scrollRef} className="md-table__scroll"
      tabIndex={wide ? 0 : undefined} role={wide ? 'region' : undefined} aria-label={wide ? label : undefined}>
      <table {...props}>{children}</table>
    </div>
    <span className="md-table__fade" aria-hidden="true" />
  </div>
}

function MarkdownTableHeadCell({ node: _node, ...props }: ComponentProps<'th'> & ExtraProps) {
  return <th {...props} scope="col" />
}

function MarkdownBlockquote({ node: _node, children, ...props }: ComponentProps<'blockquote'> & ExtraProps) {
  return <InBlockquote.Provider value={true}>
    <blockquote {...props}>{children}</blockquote>
  </InBlockquote.Provider>
}

export const markdownTableComponents = {
  table: MarkdownTable,
  th: MarkdownTableHeadCell,
  blockquote: MarkdownBlockquote,
}
