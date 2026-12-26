/**
 * Scores how well `query` matches `haystack`.
 * Returns 0 if not matched, higher is better (exact prefix > substring > fuzzy subsequence).
 */
export function fuzzyMatchScore(query: string, haystack: string): number {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) return 1
  const text = haystack.toLowerCase()
  const tokens = trimmed.split(/\s+/).filter(Boolean)
  let total = 0
  for (const token of tokens) {
    const idx = text.indexOf(token)
    if (idx === 0) {
      total += 120
    } else if (idx > 0) {
      const boundary = /[\s/_.:-]/.test(text[idx - 1] ?? '')
      total += boundary ? 90 : 60
    } else {
      let pos = 0
      let gaps = 0
      let matched = true
      for (const ch of token) {
        const next = text.indexOf(ch, pos)
        if (next === -1) {
          matched = false
          break
        }
        if (pos > 0) gaps += next - pos
        pos = next + 1
      }
      if (!matched) return 0
      total += Math.max(10, 40 - gaps)
    }
  }
  return total
}
