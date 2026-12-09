import type { SessionRecord } from '../../contracts/session/types.ts'

export interface BackendSession {
  readonly id: string
  readonly records: readonly SessionRecord[]
}

export interface Backend {
  readonly name: string
  append(input: { sessionId: string; record: SessionRecord }): Promise<{ seq: number }>
  load(input: { sessionId: string }): Promise<BackendSession | null>
  latest(): Promise<{ id: string } | null>
  list(): Promise<readonly { id: string }[]>
  remove(input: { sessionId: string }): Promise<{ removed: boolean }>
}

export interface BackendInfo {
  readonly available: readonly string[]
  readonly default: string
}

export interface ConversionResult {
  readonly sessionId: string
  readonly from: string
  readonly to: string
  readonly records: number
  readonly converted: boolean
}

export interface Router {
  append(input: { sessionId: string; record: SessionRecord }): Promise<{ seq: number; storage: string }>
  load(input: { sessionId: string }): Promise<BackendSession | null>
  latest(): Promise<{ id: string } | null>
  list(): Promise<readonly { id: string; storage: string }[]>
  create(input: { storage?: string }): Promise<{ id: string; storage: string }>
  backends(): BackendInfo
  storageOf(input: { sessionId: string }): Promise<{ storage: string | null }>
  convert(input: { sessionId: string; storage: string }): Promise<ConversionResult>
  remove(input: { sessionId: string }): Promise<{ removed: boolean }>
  describe(): {
    readonly capability: string
    readonly version: string
    readonly methods: readonly string[]
    readonly backends: readonly string[]
    readonly default: string
  }
}
