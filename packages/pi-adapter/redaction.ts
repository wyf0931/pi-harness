export const sensitiveField = /token|key|secret|password|credential|authorization/i

export function redactTextFields(text: string) {
  return text.replace(
    /(^|[\s{,])(["']?[\w.-]*(?:token|key|secret|password|credential|authorization)[\w.-]*["']?\s*[:=][ \t]*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\r\n,}]+)/gim,
    (_match, prefix: string, field: string, value: string) =>
      prefix + field + (value.startsWith('"') ? '"***"' : value.startsWith("'") ? "'***'" : '***'),
  )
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

export function redactToolInput(name: string, args: Record<string, unknown>) {
  if (name === 'codemode' && typeof args.code === 'string' && /generate_image|classify/.test(args.code)) {
    return 'Parameters hidden for auxiliary model calls.'
  }
  return redactStructured(args)
}
