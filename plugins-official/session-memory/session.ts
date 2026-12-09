import { assertValidId } from '../../contracts/session/ids.ts'
import type { SessionData, SessionRef, SessionRecord, SessionStore } from '../../contracts/session/types.ts'

export interface SessionMemoryStore extends SessionStore {
  remove(input: { sessionId: string }): { removed: boolean }
  describe(): { capability: string; version: string; methods: readonly string[] }
}

export function createSessionStore(): SessionMemoryStore {
  const sessions = new Map<string, SessionRecord[]>()

  return {
    append({ sessionId, record }) {
      assertValidId(sessionId)
      const records = sessions.get(sessionId) ?? []
      records.push(record)
      sessions.set(sessionId, records)
      return { seq: records.length - 1 }
    },

    load({ sessionId }): SessionData | null {
      assertValidId(sessionId)
      const records = sessions.get(sessionId)
      return records === undefined ? null : { id: sessionId, records: [...records] }
    },

    latest(): SessionRef | null {
      let best: { id: string; at: number } | null = null
      for (const [id, records] of sessions) {
        const last = records.at(-1)
        if (last === undefined) continue
        if (best === null || last.at > best.at) best = { id, at: last.at }
      }
      return best === null ? null : { id: best.id }
    },

    list(): readonly SessionRef[] {
      return [...sessions.keys()].map((id) => ({ id }))
    },

    remove({ sessionId }) {
      assertValidId(sessionId)
      return { removed: sessions.delete(sessionId) }
    },

    describe() {
      return {
        capability: 'session-memory',
        version: '1.0.0',
        methods: ['append', 'load', 'latest', 'list', 'remove', 'describe'],
      }
    },
  }
}
