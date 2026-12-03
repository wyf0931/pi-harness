export const sensitiveField = /token|key|secret|password|credential|authorization/i

export function redactTextFields(text: string) {
  return text.replace(
    /(^|[\s{,])(["']?[\w.-]*(?:token|key|secret|password|credential|authorization)[\w.-]*["']?\s*[:=][ \t]*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\r\n,}]+)/gim,
    (_match, prefix: string, field: string, value: string) =>
      prefix + field + (value.startsWith('"') ? '"***"' : value.startsWith("'") ? "'***'" : '***'),
  )
}
