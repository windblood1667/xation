export interface SessionUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly contextWindow: number
}

export interface SessionWorked {
  readonly durationMs: number
  readonly tokens: number
}

export type SessionImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export interface SessionImage {
  readonly mimeType: SessionImageMimeType
  readonly data: string
  readonly name?: string
}

export interface SessionRecord {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string
  readonly at: number
  readonly images?: readonly SessionImage[]
  readonly toolCalls?: unknown
  readonly toolCallId?: string
  readonly toolName?: string
  readonly usage?: SessionUsage
  readonly worked?: SessionWorked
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
