export const sensitiveField = /token|key|secret|password|credential|authorization/i

const standaloneSecretPatterns: readonly RegExp[] = [
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{24,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{24,}\b/gi,
]

export function redactTextFields(text: string) {
  let result = text.replace(
    /(^|[\s{,])(["']?[\w.-]*(?:token|key|secret|password|credential|authorization)[\w.-]*["']?\s*[:=][ \t]*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\r\n,}]+)/gim,
    (_match, prefix: string, field: string, value: string) =>
      prefix + field + (value.startsWith('"') ? '"***"' : value.startsWith("'") ? "'***'" : '***'),
  )
  for (const pattern of standaloneSecretPatterns) {
    pattern.lastIndex = 0
    result = result.replace(pattern, '***')
  }
  return result
}

export function redactStructured(value: object) {
  return JSON.stringify(value, (name, item: unknown) =>
    sensitiveField.test(name) ? '***' : typeof item === 'string' ? redactTextFields(item) : item, 2)
}

export function redactOutput(text: string, preserveFormatting = false) {
  if (/^\s*[[{]/.test(text)) {
    try {
      const value: unknown = JSON.parse(text)
      if (value && typeof value === 'object') {
        const redacted = redactStructured(value)
        return preserveFormatting && redacted === JSON.stringify(value, null, 2) ? text : redacted
      }
    } catch { return redactTextFields(text) }
  }
  return redactTextFields(text)
}

export function redactToolInput(name: string, args: Record<string, unknown>, privateCode: boolean) {
  return name === 'codemode' && privateCode ? 'Parameters hidden for auxiliary model calls.' : redactStructured(args)
}
