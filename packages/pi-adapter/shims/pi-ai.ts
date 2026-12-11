import { Type } from 'typebox'

export * from '@earendil-works/pi-ai/compat'
export * from '@earendil-works/pi-ai/utils/overflow'
export * from '@earendil-works/pi-ai/utils/retry'
export * from '@earendil-works/pi-ai/utils/transcript'
export * from '@earendil-works/pi-ai/session-resources'
export { Type } from 'typebox'
export type { Static, TSchema } from 'typebox'

export function StringEnum<T extends readonly string[]>(values: T, options?: Record<string, unknown>) {
  return Type.Unsafe<T[number]>({ type: 'string', enum: [...values], ...options })
}
