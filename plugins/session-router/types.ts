import type { SessionRecord } from './contracts/session/types.ts'

export interface BackendSession {
  readonly id: string
  readonly records: readonly SessionRecord[]
}

export interface TreeNodeSummary {
  readonly id: string
  readonly parentId: string | null
  readonly record: SessionRecord
}

export interface SessionTreeView {
  readonly id: string
  readonly activeLeaf: string | null
  readonly nodes: readonly TreeNodeSummary[]
}

export interface SearchHit {
  readonly id: string
  readonly storage: string
  readonly title?: string
  readonly snippet: string
  readonly matches: number
}

export interface Backend {
  readonly name: string
  append(input: { sessionId: string; record: SessionRecord }): Promise<{ seq: number }>
  load(input: { sessionId: string }): Promise<BackendSession | null>
  latest(): Promise<{ id: string } | null>
  list(): Promise<readonly { id: string }[]>
  remove(input: { sessionId: string }): Promise<{ removed: boolean }>
  tree?(input: { sessionId: string }): Promise<SessionTreeView | null>
  checkout?(input: { sessionId: string; nodeId: string }): Promise<{ activeLeaf: string; records: number }>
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
  list(): Promise<readonly { id: string; storage: string; title?: string }[]>
  create(input: { storage?: string }): Promise<{ id: string; storage: string }>
  backends(): BackendInfo
  storageOf(input: { sessionId: string }): Promise<{ storage: string | null }>
  convert(input: { sessionId: string; storage: string }): Promise<ConversionResult>
  rename(input: { sessionId: string; title: string }): Promise<{ id: string; title: string | null }>
  search(input: { query: string }): Promise<readonly SearchHit[]>
  tree(input: { sessionId: string }): Promise<SessionTreeView | null>
  checkout(input: { sessionId: string; nodeId: string }): Promise<{ activeLeaf: string; records: number }>
  remove(input: { sessionId: string }): Promise<{ removed: boolean }>
  describe(): {
    readonly capability: string
    readonly version: string
    readonly methods: readonly string[]
    readonly backends: readonly string[]
    readonly default: string
  }
}
