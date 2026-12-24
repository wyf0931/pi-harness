import type { Context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { defineDoc, defineEntry, defineExtension, defineSignal, defineTool } from '@earendil-works/pi-durable'
import type { ConversationId, Harness, JsonObject, TaskId, Tx } from '@earendil-works/pi-durable'
import { arr, bool, int, num, obj, oneOf, opt, str } from '@earendil-works/pi-schema'
import { USER_QUESTION_TYPES } from '../protocol/index.ts'
import type {
  UserQuestionAnswer,
  UserQuestionItem,
  UserQuestionMessage,
  UserQuestionOption,
  UserQuestionReplyInput,
  UserQuestionReplyResult,
  UserQuestionStatus,
  UserQuestionType,
} from '../protocol/index.ts'

export const USER_QUESTION_TOOL_NAME = 'ask_user'

export const UserQuestionSignal = defineSignal({
  name: 'app.user-question',
  version: 1,
  schema: obj({
    action: oneOf(['submit', 'cancel']),
    answersJson: opt(str()),
    note: opt(str()),
    reason: opt(str()),
    at: num(),
  }),
})

export type UserQuestionRecord = {
  questionId: string
  callId: string
  taskId: number
  signalKey: string
  title?: string
  description?: string
  questions: UserQuestionItem[]
  status: UserQuestionStatus
  createdAt: number
  respondedAt?: number
  durationMs?: number
  answers?: Record<string, UserQuestionAnswer>
  cancelledReason?: 'user' | 'stopped' | 'expired'
  note?: string
}

export type UserQuestionState = {
  items: Record<string, UserQuestionRecord>
}

export const UserQuestionStateDoc = defineDoc<UserQuestionState>({
  kind: 'app.user-questions',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  checkpointWhen: () => true,
  initial: () => ({ items: {} }),
})

export const UserQuestionEntry = defineEntry<{
  questionId: string
  callId: string
  createdAt: number
  title?: string
  description?: string
  questions: UserQuestionItem[]
}>('app.user-question')

export const UserQuestionEventEntry = defineEntry<{
  questionId: string
  event: 'asked' | 'answered' | 'cancelled' | 'expired'
  at: number
  durationMs?: number
  questionCount: number
  cancelledReason?: 'user' | 'stopped' | 'expired'
}>('app.user-question-event')

export class UserQuestionError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

type QuestionSessionMeta = {
  internal?: boolean
  automation?: boolean
  evalRunId?: string
  allowTeamAskUser?: boolean
  parentConversationId?: ConversationId
}

const OptionSchema = obj({
  id: opt(str({ description: 'Optional stable identifier for this option.' })),
  label: str({ description: 'Short display label for the option.' }),
  description: opt(str({ description: 'Optional explanation of tradeoffs or details.' })),
  recommended: opt(bool({ description: 'Mark this option as recommended.' })),
})

const QuestionSchema = obj({
  id: opt(str({ description: 'Unique identifier for this question.' })),
  type: oneOf([...USER_QUESTION_TYPES], {
    description: 'Input type: single_select, multi_select, text, or confirm.',
  }),
  header: opt(str({ description: 'Short label/tag shown beside the question (e.g. "Storage", "Scope").' })),
  question: str({ description: 'The complete, clear question to ask the user.' }),
  description: opt(str({ description: 'Optional brief context or guidance.' })),
  required: opt(bool({ description: 'Whether an answer is required before submitting. Defaults to true.' })),
  options: opt(arr(OptionSchema, { description: 'Choices for single_select or multi_select (2-8 options).' })),
  allowCustom: opt(bool({ description: 'Allow a custom "Other" text response for select questions. Defaults to true.' })),
  customPlaceholder: opt(str({ description: 'Placeholder text for the custom answer input.' })),
  minSelections: opt(int({ description: 'Minimum selections for multi_select.' })),
  maxSelections: opt(int({ description: 'Maximum selections for multi_select.' })),
  multiline: opt(bool({ description: 'Use a multi-line textarea for text questions.' })),
  placeholder: opt(str({ description: 'Placeholder text for text questions.' })),
  examples: opt(arr(str(), { description: 'Optional example answers for text questions.' })),
  confirmLabel: opt(str({ description: 'Custom label for the confirm/approve button.' })),
  rejectLabel: opt(str({ description: 'Custom label for the reject/decline button.' })),
  allowReason: opt(bool({ description: 'Show an optional reason field on confirm questions.' })),
  defaultValue: opt(str({ description: 'Optional default value (option id, text, "true"/"false", or comma-separated option ids).' })),
})

const AskUserParameters = obj({
  title: opt(str({ description: 'Optional short title for the question card or form.' })),
  description: opt(str({ description: 'Optional brief context explaining why input is needed.' })),
  questions: arr(QuestionSchema, { description: '1 to 6 structured questions to ask the user in a single inline card.' }),
})

type RawOption = {
  id?: string
  label: string
  description?: string
  recommended?: boolean
}

type RawQuestion = {
  id?: string
  type: UserQuestionType
  header?: string
  question: string
  description?: string
  required?: boolean
  options?: RawOption[]
  allowCustom?: boolean
  customPlaceholder?: string
  minSelections?: number
  maxSelections?: number
  multiline?: boolean
  placeholder?: string
  examples?: string[]
  confirmLabel?: string
  rejectLabel?: string
  allowReason?: boolean
  defaultValue?: string
}

function slugId(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
  return cleaned || fallback
}

function uniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base)
    return base
  }
  let suffix = 2
  while (used.has(`${base}_${suffix}`)) suffix += 1
  const id = `${base}_${suffix}`
  used.add(id)
  return id
}

function normalizeDefaultValue(type: UserQuestionType, raw: string | undefined, options?: UserQuestionOption[]): string | string[] | boolean | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (type === 'confirm') {
    if (trimmed === 'true' || trimmed.toLowerCase() === 'yes') return true
    if (trimmed === 'false' || trimmed.toLowerCase() === 'no') return false
    return undefined
  }
  if (type === 'multi_select') {
    const parts = trimmed.split(',').map(part => part.trim()).filter(Boolean)
    if (!options) return parts
    const valid = parts
      .filter(part => options.some(opt => opt.id === part || opt.label === part))
      .map(part => options.find(opt => opt.id === part || opt.label === part)!.id)
    return valid.length ? valid : undefined
  }
  if (type === 'single_select' && options) {
    const matched = options.find(opt => opt.id === trimmed || opt.label === trimmed)
    return matched?.id
  }
  return trimmed
}

export function normalizeQuestions(rawQuestions: readonly RawQuestion[]): { ok: true; questions: UserQuestionItem[] } | { ok: false; error: string } {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    return { ok: false, error: 'ask_user requires at least 1 question.' }
  }
  if (rawQuestions.length > 6) {
    return { ok: false, error: 'ask_user supports at most 6 questions per call.' }
  }
  const usedQuestionIds = new Set<string>()
  const normalized: UserQuestionItem[] = []
  for (let i = 0; i < rawQuestions.length; i += 1) {
    const item = rawQuestions[i]
    const questionText = typeof item.question === 'string' ? item.question.trim() : ''
    if (!questionText) {
      return { ok: false, error: `Question ${i + 1} is missing question text.` }
    }
    const id = uniqueId(slugId(item.id ?? item.header ?? `q${i + 1}`, `q${i + 1}`), usedQuestionIds)
    const header = item.header?.trim().slice(0, 32) || undefined
    const description = item.description?.trim() || undefined
    const required = item.required !== false
    let options: UserQuestionOption[] | undefined
    if (item.type === 'single_select' || item.type === 'multi_select') {
      const rawOptions: RawOption[] = Array.isArray(item.options) ? item.options : []
      if (rawOptions.length < 2) {
        return { ok: false, error: `Question "${id}" (${item.type}) requires at least 2 options.` }
      }
      if (rawOptions.length > 10) {
        return { ok: false, error: `Question "${id}" (${item.type}) supports at most 10 options.` }
      }
      const usedOptIds = new Set<string>()
      options = rawOptions.map((optItem: RawOption, optIndex: number) => {
        const label = typeof optItem.label === 'string' ? optItem.label.trim() : ''
        if (!label) {
          throw new UserQuestionError(`Option ${optIndex + 1} in question "${id}" is missing a label.`)
        }
        return {
          id: uniqueId(slugId(optItem.id ?? label, `opt_${optIndex + 1}`), usedOptIds),
          label,
          ...(optItem.description?.trim() ? { description: optItem.description.trim() } : {}),
          ...(optItem.recommended ? { recommended: true } : {}),
        }
      })
    }
    const minSelections = item.type === 'multi_select' && typeof item.minSelections === 'number'
      ? Math.max(0, Math.min(options?.length ?? 0, item.minSelections))
      : undefined
    const maxSelections = item.type === 'multi_select' && typeof item.maxSelections === 'number'
      ? Math.max(minSelections ?? 1, Math.min(options?.length ?? 1, item.maxSelections))
      : undefined
    const defaultValue = normalizeDefaultValue(item.type, item.defaultValue, options)
    const examples = item.examples?.map((ex: string) => ex.trim()).filter(Boolean).slice(0, 5)
    const entry: UserQuestionItem = {
      id,
      type: item.type,
      ...(header ? { header } : {}),
      question: questionText,
      ...(description ? { description } : {}),
      required,
      ...(options ? { options } : {}),
      ...(item.type === 'single_select' || item.type === 'multi_select'
        ? { allowCustom: item.allowCustom !== false }
        : {}),
      ...(item.customPlaceholder?.trim() ? { customPlaceholder: item.customPlaceholder.trim() } : {}),
      ...(minSelections !== undefined ? { minSelections } : {}),
      ...(maxSelections !== undefined ? { maxSelections } : {}),
      ...(item.type === 'text' ? { multiline: Boolean(item.multiline) } : {}),
      ...(item.placeholder?.trim() ? { placeholder: item.placeholder.trim() } : {}),
      ...(examples?.length ? { examples } : {}),
      ...(item.confirmLabel?.trim() ? { confirmLabel: item.confirmLabel.trim().slice(0, 40) } : {}),
      ...(item.rejectLabel?.trim() ? { rejectLabel: item.rejectLabel.trim().slice(0, 40) } : {}),
      ...(item.type === 'confirm' ? { allowReason: item.allowReason !== false } : {}),
      ...(defaultValue !== undefined ? { defaultValue } : {}),
    }
    normalized.push(entry)
  }
  return { ok: true, questions: normalized }
}

export function validateUserQuestionAnswers(
  questions: readonly UserQuestionItem[],
  answers: Record<string, UserQuestionAnswer>,
): { ok: true; normalized: Record<string, UserQuestionAnswer> } | { ok: false; error: string } {
  const normalized: Record<string, UserQuestionAnswer> = {}
  for (const question of questions) {
    const answer = answers[question.id]
    const required = question.required !== false
    if (!answer) {
      if (required) return { ok: false, error: `Question "${question.header ?? question.question}" requires an answer.` }
      continue
    }
    if (answer.kind !== question.type) {
      return { ok: false, error: `Answer type mismatch for question "${question.id}".` }
    }
    if (answer.kind === 'single_select') {
      const customText = answer.customText?.trim() || undefined
      const option = answer.optionId ? question.options?.find(item => item.id === answer.optionId) : undefined
      if (!option && !customText) {
        if (required) return { ok: false, error: `Select an option for "${question.header ?? question.question}".` }
        continue
      }
      if (customText && question.allowCustom === false) {
        return { ok: false, error: `Custom answers are not allowed for "${question.id}".` }
      }
      normalized[question.id] = {
        kind: 'single_select',
        ...(option ? { optionId: option.id, label: option.label } : {}),
        ...(customText ? { customText } : {}),
      }
    } else if (answer.kind === 'multi_select') {
      const customText = answer.customText?.trim() || undefined
      if (customText && question.allowCustom === false) {
        return { ok: false, error: `Custom answers are not allowed for "${question.id}".` }
      }
      const uniqueIds = [...new Set(answer.optionIds ?? [])]
      const validOptions = uniqueIds
        .map(id => question.options?.find(item => item.id === id))
        .filter((item): item is UserQuestionOption => Boolean(item))
      const totalSelected = validOptions.length + (customText ? 1 : 0)
      const minSel = question.minSelections ?? (required ? 1 : 0)
      if (totalSelected < minSel) {
        return { ok: false, error: `Select at least ${minSel} option(s) for "${question.header ?? question.question}".` }
      }
      if (question.maxSelections !== undefined && totalSelected > question.maxSelections) {
        return { ok: false, error: `Select at most ${question.maxSelections} option(s) for "${question.header ?? question.question}".` }
      }
      if (totalSelected === 0 && !required) continue
      normalized[question.id] = {
        kind: 'multi_select',
        optionIds: validOptions.map(item => item.id),
        labels: validOptions.map(item => item.label),
        ...(customText ? { customText } : {}),
      }
    } else if (answer.kind === 'text') {
      const text = (answer.text ?? '').trim()
      if (!text) {
        if (required) return { ok: false, error: `Enter a response for "${question.header ?? question.question}".` }
        continue
      }
      normalized[question.id] = { kind: 'text', text }
    } else if (answer.kind === 'confirm') {
      const reason = answer.reason?.trim() || undefined
      normalized[question.id] = {
        kind: 'confirm',
        confirmed: Boolean(answer.confirmed),
        ...(reason ? { reason } : {}),
      }
    }
  }
  return { ok: true, normalized }
}

function formatAnswerSummary(
  questions: readonly UserQuestionItem[],
  answers: Record<string, UserQuestionAnswer>,
) {
  return questions.map(q => ({
    id: q.id,
    header: q.header ?? null,
    question: q.question,
    type: q.type,
    answer: answers[q.id] ?? null,
  }))
}

type AskUserCheckpoint = {
  questionId: string
  signalKey: string
  createdAt: number
  targetConversationId?: ConversationId
}

type MemoizedQuestionState = {
  signalKey: string
  createdAt: number
  targetConversationId?: ConversationId
  title?: string
  description?: string
  questions: UserQuestionItem[]
}

export function createUserQuestionsExtension(
  getSessionMeta: (txOrApi: {
    conversationId: ConversationId
    snapshot: <T extends JsonObject>(token: never, id: ConversationId, context: Context) => Promise<Readonly<T> | undefined>
  }, context: Context) => Promise<QuestionSessionMeta | undefined>,
) {
  const askUserTool = defineTool<typeof AskUserParameters, JsonObject, AskUserCheckpoint>({
    name: USER_QUESTION_TOOL_NAME,
    description:
      'Ask the user 1 to 6 structured clarifying or decision questions inline in the chat and wait for their answer before continuing. Supports single_select, multi_select, text, and confirm. Do not overuse for trivial yes/no facts you can determine from files or context, and do not re-ask information the user already provided.',
    parameters: AskUserParameters,
    replay: 'safe',
    async execute(args, api, context) {
      const questionId = api.callId
      const memoized = await api.memo<MemoizedQuestionState>('hitl.state', context)
      const signalKey = memoized?.signalKey ?? `q:${questionId}`

      const signalState = await api.readSignal(UserQuestionSignal, signalKey, context)
      const resumedTarget = (memoized?.targetConversationId ?? api.checkpoint?.targetConversationId ?? api.conversationId) as ConversationId
      if (signalState?.kind === 'value') {
        const value = signalState.value
        const createdAt = memoized?.createdAt ?? api.checkpoint?.createdAt ?? api.now()
        const respondedAt = value.at ?? api.now()
        const durationMs = Math.max(0, respondedAt - createdAt)
        const questions = memoized?.questions ?? []
        if (value.action === 'cancel') {
          await api.commit(async tx => {
            const stateDoc = await tx.doc(UserQuestionStateDoc, resumedTarget)
            const current = stateDoc.items[questionId]
            const wasPending = !current || current.status === 'pending'
            stateDoc.items[questionId] = {
              ...(current ?? {
                questionId,
                callId: api.callId,
                taskId: api.taskId,
                signalKey,
                ...(memoized?.title ? { title: memoized.title } : {}),
                ...(memoized?.description ? { description: memoized.description } : {}),
                questions,
                createdAt,
              }),
              status: 'cancelled',
              respondedAt,
              durationMs,
              cancelledReason: 'user',
              ...(value.reason ? { note: value.reason } : {}),
            }
            if (wasPending) {
              await tx.appendEntry(UserQuestionEventEntry, resumedTarget, {
                data: {
                  questionId,
                  event: 'cancelled',
                  at: respondedAt,
                  durationMs,
                  questionCount: questions.length,
                  cancelledReason: 'user',
                },
              })
            }
          }, context)
          const payload = {
            status: 'cancelled',
            questionId,
            reason: value.reason ?? 'User cancelled or skipped this question.',
            durationMs,
          }
          return {
            output: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
            structuredOutput: payload as unknown as JsonValue,
            details: { questionId, status: 'cancelled' },
          }
        }

        let answers: Record<string, UserQuestionAnswer> = {}
        try {
          if (value.answersJson) answers = JSON.parse(value.answersJson) as Record<string, UserQuestionAnswer>
        } catch {
          answers = {}
        }
        await api.commit(async tx => {
          const stateDoc = await tx.doc(UserQuestionStateDoc, resumedTarget)
          const current = stateDoc.items[questionId]
          const wasPending = !current || current.status === 'pending'
          stateDoc.items[questionId] = {
            ...(current ?? {
              questionId,
              callId: api.callId,
              taskId: api.taskId,
              signalKey,
              ...(memoized?.title ? { title: memoized.title } : {}),
              ...(memoized?.description ? { description: memoized.description } : {}),
              questions,
              createdAt,
            }),
            status: 'answered',
            respondedAt,
            durationMs,
            answers,
            ...(value.note ? { note: value.note } : {}),
          }
          if (wasPending) {
            await tx.appendEntry(UserQuestionEventEntry, resumedTarget, {
              data: {
                questionId,
                event: 'answered',
                at: respondedAt,
                durationMs,
                questionCount: questions.length,
              },
            })
          }
        }, context)
        const payload = {
          status: 'answered',
          questionId,
          durationMs,
          answers,
          summary: formatAnswerSummary(questions, answers),
          ...(value.note ? { note: value.note } : {}),
        }
        return {
          output: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          structuredOutput: payload as unknown as JsonValue,
          details: { questionId, status: 'answered' },
        }
      }

      if (signalState?.kind === 'expired') {
        const createdAt = memoized?.createdAt ?? api.checkpoint?.createdAt ?? api.now()
        const respondedAt = api.now()
        const durationMs = Math.max(0, respondedAt - createdAt)
        const questions = memoized?.questions ?? []
        await api.commit(async tx => {
          const stateDoc = await tx.doc(UserQuestionStateDoc, resumedTarget)
          const current = stateDoc.items[questionId]
          const wasPending = !current || current.status === 'pending'
          stateDoc.items[questionId] = {
            ...(current ?? {
              questionId,
              callId: api.callId,
              taskId: api.taskId,
              signalKey,
              ...(memoized?.title ? { title: memoized.title } : {}),
              ...(memoized?.description ? { description: memoized.description } : {}),
              questions,
              createdAt,
            }),
            status: 'expired',
            respondedAt,
            durationMs,
            cancelledReason: 'expired',
          }
          if (wasPending) {
            await tx.appendEntry(UserQuestionEventEntry, resumedTarget, {
              data: {
                questionId,
                event: 'expired',
                at: respondedAt,
                durationMs,
                questionCount: questions.length,
                cancelledReason: 'expired',
              },
            })
          }
        }, context)
        const payload = {
          status: 'expired',
          questionId,
          durationMs,
          reason: 'The question expired before the user answered.',
        }
        return {
          output: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          structuredOutput: payload as unknown as JsonValue,
          details: { questionId, status: 'expired' },
        }
      }

      // Fresh call: reject non-interactive execution contexts explicitly instead of hanging.
      // Authorized Team orchestrator leaders forward cards to their parent conversation.
      const meta = await getSessionMeta({
        conversationId: api.conversationId,
        snapshot: api.snapshot as never,
      }, context)
      const teamForwarded = Boolean(meta?.internal && meta.allowTeamAskUser && meta.parentConversationId !== undefined)
      if (meta?.internal && !teamForwarded) {
        return {
          output: [{ type: 'text', text: 'ask_user is unavailable inside a delegated subagent or team member conversation. Return your question or blocker to the parent conversation instead.' }],
          isError: true,
        }
      }
      const targetConversationId = (teamForwarded ? meta!.parentConversationId! : api.conversationId) as ConversationId
      if (meta?.automation) {
        return {
          output: [{ type: 'text', text: 'ask_user is unavailable during automated runs. Proceed with safe defaults or clearly report what needs user input.' }],
          isError: true,
        }
      }
      if (meta?.evalRunId) {
        return {
          output: [{ type: 'text', text: 'ask_user is unavailable during evaluation runs. Complete the task with the provided prompt.' }],
          isError: true,
        }
      }

      let normalizedResult
      try {
        normalizedResult = normalizeQuestions(args.questions)
      } catch (error) {
        return {
          output: [{ type: 'text', text: error instanceof Error ? error.message : 'Invalid ask_user parameters.' }],
          isError: true,
        }
      }
      if (!normalizedResult.ok) {
        return {
          output: [{ type: 'text', text: normalizedResult.error }],
          isError: true,
        }
      }

      const title = args.title?.trim() || undefined
      const description = args.description?.trim() || undefined
      const createdAt = memoized?.createdAt ?? api.now()
      const state = await api.memo<MemoizedQuestionState>('hitl.state', {
        signalKey,
        createdAt,
        targetConversationId,
        ...(title ? { title } : {}),
        ...(description ? { description } : {}),
        questions: normalizedResult.questions,
      }, context)

      await api.commit(async tx => {
        const stateDoc = await tx.doc(UserQuestionStateDoc, targetConversationId)
        const existing = stateDoc.items[questionId]
        if (!existing) {
          stateDoc.items[questionId] = {
            questionId,
            callId: api.callId,
            taskId: api.taskId,
            signalKey: state.signalKey,
            ...(state.title ? { title: state.title } : {}),
            ...(state.description ? { description: state.description } : {}),
            questions: state.questions,
            status: 'pending',
            createdAt: state.createdAt,
          }
          await tx.appendEntry(UserQuestionEntry, targetConversationId, {
            data: {
              questionId,
              callId: api.callId,
              createdAt: state.createdAt,
              ...(state.title ? { title: state.title } : {}),
              ...(state.description ? { description: state.description } : {}),
              questions: state.questions,
            },
          })
          await tx.appendEntry(UserQuestionEventEntry, targetConversationId, {
            data: {
              questionId,
              event: 'asked',
              at: state.createdAt,
              questionCount: state.questions.length,
            },
          })
        } else if (existing.taskId !== api.taskId) {
          existing.taskId = api.taskId
        }
      }, context)

      return {
        kind: 'sleep',
        signals: [UserQuestionSignal.key(state.signalKey)],
        checkpoint: { questionId, signalKey: state.signalKey, createdAt: state.createdAt, targetConversationId },
      }
    },
    async cancel(_args, api, context) {
      const questionId = api.checkpoint?.questionId ?? api.callId
      const targetConversationId = (api.checkpoint?.targetConversationId ?? api.conversationId) as ConversationId
      const now = api.now()
      await api.commit(async tx => {
        const stateDoc = await tx.doc(UserQuestionStateDoc, targetConversationId)
        const record = stateDoc.items[questionId]
        if (!record || record.status !== 'pending') return
        const durationMs = Math.max(0, now - record.createdAt)
        record.status = 'cancelled'
        record.respondedAt = now
        record.durationMs = durationMs
        record.cancelledReason = 'stopped'
        await tx.appendEntry(UserQuestionEventEntry, targetConversationId, {
          data: {
            questionId,
            event: 'cancelled',
            at: now,
            durationMs,
            questionCount: record.questions.length,
            cancelledReason: 'stopped',
          },
        })
      }, context)
    },
  })

  return defineExtension({
    name: 'profile-tool-ask_user',
    tools: [askUserTool],
  })
}

export async function replyToUserQuestion(
  harness: Harness,
  conversationId: ConversationId,
  questionId: string,
  input: UserQuestionReplyInput,
  context: Context,
): Promise<UserQuestionReplyResult> {
  const state = await harness.snapshot(UserQuestionStateDoc, conversationId, context)
  const existing = state?.items[questionId]
  if (!existing) {
    throw new UserQuestionError('Question not found.', 404)
  }
  if (existing.status !== 'pending') {
    throw new UserQuestionError('This question has already been resolved.', 409)
  }

  const now = Date.now()
  if (input.action === 'cancel') {
    const reason = input.reason?.trim() || undefined
    const signalResult = await harness.signal(
      existing.taskId as TaskId,
      UserQuestionSignal,
      existing.signalKey,
      { action: 'cancel', ...(reason ? { reason } : {}), at: now },
      context,
    )
    if (signalResult === 'delivered') {
      await harness.commit(async tx => {
        const stateDoc = await tx.doc(UserQuestionStateDoc, conversationId)
        const record = stateDoc.items[questionId]
        if (!record || record.status !== 'pending') return
        const durationMs = Math.max(0, now - record.createdAt)
        record.status = 'cancelled'
        record.respondedAt = now
        record.durationMs = durationMs
        record.cancelledReason = 'user'
        if (reason) record.note = reason
        await tx.appendEntry(UserQuestionEventEntry, conversationId, {
          data: {
            questionId,
            event: 'cancelled',
            at: now,
            durationMs,
            questionCount: record.questions.length,
            cancelledReason: 'user',
          },
        })
      }, context)
      return { ok: true, status: 'cancelled', questionId }
    }
    if (signalResult === 'closed' || signalResult === 'not_found') {
      await harness.commit(async tx => {
        const stateDoc = await tx.doc(UserQuestionStateDoc, conversationId)
        const record = stateDoc.items[questionId]
        if (!record || record.status !== 'pending') return
        record.status = 'cancelled'
        record.respondedAt = now
        record.durationMs = Math.max(0, now - record.createdAt)
        record.cancelledReason = 'stopped'
      }, context)
    }
    throw new UserQuestionError('This question has already been resolved.', 409)
  }

  const validated = validateUserQuestionAnswers(existing.questions, input.answers)
  if (!validated.ok) {
    throw new UserQuestionError(validated.error, 400)
  }
  const note = input.note?.trim() || undefined
  const signalResult = await harness.signal(
    existing.taskId as TaskId,
    UserQuestionSignal,
    existing.signalKey,
    {
      action: 'submit',
      answersJson: JSON.stringify(validated.normalized),
      ...(note ? { note } : {}),
      at: now,
    },
    context,
  )
  if (signalResult === 'delivered') {
    await harness.commit(async tx => {
      const stateDoc = await tx.doc(UserQuestionStateDoc, conversationId)
      const record = stateDoc.items[questionId]
      if (!record || record.status !== 'pending') return
      const durationMs = Math.max(0, now - record.createdAt)
      record.status = 'answered'
      record.respondedAt = now
      record.durationMs = durationMs
      record.answers = validated.normalized
      if (note) record.note = note
      await tx.appendEntry(UserQuestionEventEntry, conversationId, {
        data: {
          questionId,
          event: 'answered',
          at: now,
          durationMs,
          questionCount: record.questions.length,
        },
      })
    }, context)
    return { ok: true, status: 'answered', questionId }
  }
  if (signalResult === 'invalid') {
    throw new UserQuestionError('Invalid answer payload.', 400)
  }
  if (signalResult === 'closed' || signalResult === 'not_found') {
    await harness.commit(async tx => {
      const stateDoc = await tx.doc(UserQuestionStateDoc, conversationId)
      const record = stateDoc.items[questionId]
      if (!record || record.status !== 'pending') return
      record.status = 'cancelled'
      record.respondedAt = now
      record.durationMs = Math.max(0, now - record.createdAt)
      record.cancelledReason = 'stopped'
    }, context)
  }
  throw new UserQuestionError('This question has already been resolved.', 409)
}

export async function listPendingQuestionConversationIds(
  tx: Tx,
  conversationIds: readonly ConversationId[],
): Promise<Map<ConversationId, number>> {
  const counts = new Map<ConversationId, number>()
  for (const id of conversationIds) {
    const state = await tx.doc(UserQuestionStateDoc, id)
    let pending = 0
    for (const record of Object.values(state.items)) {
      if (record.status === 'pending') pending += 1
    }
    if (pending > 0) counts.set(id, pending)
  }
  return counts
}

export function projectUserQuestionMessage(
  entryId: number,
  data: {
    questionId: string
    callId: string
    createdAt: number
    title?: string
    description?: string
    questions: UserQuestionItem[]
  },
  doc?: Readonly<UserQuestionRecord>,
): UserQuestionMessage {
  return {
    id: `uq-${entryId}`,
    kind: 'user-question',
    questionId: data.questionId,
    callId: data.callId,
    ...(doc?.title ?? data.title ? { title: doc?.title ?? data.title } : {}),
    ...(doc?.description ?? data.description ? { description: doc?.description ?? data.description } : {}),
    questions: doc?.questions?.length ? doc.questions : data.questions,
    status: doc?.status ?? 'pending',
    createdAt: doc?.createdAt ?? data.createdAt,
    ...(doc?.respondedAt !== undefined ? { respondedAt: doc.respondedAt } : {}),
    ...(doc?.durationMs !== undefined ? { durationMs: doc.durationMs } : {}),
    ...(doc?.answers ? { answers: doc.answers } : {}),
    ...(doc?.cancelledReason ? { cancelledReason: doc.cancelledReason } : {}),
    ...(doc?.note ? { note: doc.note } : {}),
  }
}
