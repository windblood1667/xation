import type { SessionRecord } from '../../contracts/session/types.ts'

export interface TreeNode {
  readonly id: string
  readonly parentId: string | null
  readonly record: SessionRecord
  readonly appendedAt: number
}

export interface SessionTreeData {
  readonly id: string
  readonly leaf: string | null
  readonly updatedAt: number
  readonly nodes: readonly TreeNode[]
}

export interface SessionTreeStore {
  append(input: { sessionId: string; record: SessionRecord }): { seq: number }
  load(input: { sessionId: string }): { id: string; records: readonly SessionRecord[] } | null
  latest(): { id: string } | null
  list(): readonly { id: string }[]
  tree(input: { sessionId: string }): SessionTreeData | null
  checkout(input: { sessionId: string; nodeId: string }): { readonly leaf: string }
  appendAt(input: {
    sessionId: string
    parentId: string | null
    record: SessionRecord
  }): { readonly id: string; readonly seq: number }
  remove(input: { sessionId: string }): { readonly removed: boolean }
  describe(): { readonly capability: string; readonly version: string; readonly methods: readonly string[] }
}
