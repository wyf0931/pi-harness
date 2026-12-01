import type { Message, Session, Settings } from '../../../packages/protocol/index.ts'

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch('/api' + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'The local host returned an error')
  return result
}

export const api = {
  settings: () => request<Settings>('/settings'),
  sessions: () => request<Session[]>('/sessions'),
  create: (workspace: string) => request<Session>('/sessions', { workspace }),
  send: (id: number, text: string, requestId: string) => request(`/sessions/${id}/messages`, { text, requestId }),
  stop: (id: number) => request(`/sessions/${id}/stop`, {}),
  history: (id: number, before: number) => request<{ messages: Message[]; before?: number }>(`/sessions/${id}/history?before=${before}`),
  events: (id: number) => new EventSource(`/api/sessions/${id}/events`),
}
