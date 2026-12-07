export interface SessionRecord {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string
  readonly at: number
  readonly toolCalls?: unknown
  readonly toolCallId?: string
  readonly toolName?: string
}

export interface SessionRef {
  readonly id: string
}

export interface SessionData {
  readonly id: string
  readonly records: readonly SessionRecord[]
}

export interface SessionStore {
  append(input: { sessionId: string; record: SessionRecord }): { seq: number }
  load(input: { sessionId: string }): SessionData | null
  latest(): SessionRef | null
  list(): readonly SessionRef[]
}
