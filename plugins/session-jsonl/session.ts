import fs from 'node:fs'
import path from 'node:path'

import { assertValidId } from '../../contracts/session/ids.ts'
import type { SessionData, SessionRef, SessionRecord, SessionStore } from '../../contracts/session/types.ts'

export interface SessionJsonlStore extends SessionStore {
  remove(input: { sessionId: string }): { removed: boolean }
  describe(): { capability: string; version: string; methods: readonly string[] }
}

export function createSessionStore(directory: string): SessionJsonlStore {
  const dir = path.resolve(directory)

  function fileOf(sessionId: string): string {
    assertValidId(sessionId)
    return path.join(dir, `${sessionId}.jsonl`)
  }

  function load({ sessionId }: { sessionId: string }): SessionData | null {
    const target = fileOf(sessionId)
    if (!fs.existsSync(target)) return null

    const records: SessionRecord[] = []
    for (const line of fs.readFileSync(target, 'utf8').split('\n')) {
      if (line.trim().length === 0) continue
      try {
        records.push(JSON.parse(line) as SessionRecord)
      } catch {
        // 坏行跳过：一行损坏不该丢掉整段会话
      }
    }

    return { id: sessionId, records }
  }

  return {
    append({ sessionId, record }) {
      fs.mkdirSync(dir, { recursive: true })
      const target = fileOf(sessionId)
      const existing = fs.existsSync(target)
        ? fs.readFileSync(target, 'utf8').split('\n').filter((line) => line.trim().length > 0).length
        : 0
      fs.appendFileSync(target, `${JSON.stringify(record)}\n`, 'utf8')
      return { seq: existing }
    },

    load,

    latest(): SessionRef | null {
      if (!fs.existsSync(dir)) return null

      let best: { id: string; at: number } | null = null
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue
        const data = load({ sessionId: name.slice(0, -'.jsonl'.length) })
        const last = data?.records.at(-1)
        if (last === undefined) continue
        if (best === null || last.at > best.at) best = { id: data?.id ?? '', at: last.at }
      }

      return best === null ? null : { id: best.id }
    },

    list(): readonly SessionRef[] {
      if (!fs.existsSync(dir)) return []
      return fs
        .readdirSync(dir)
        .filter((name) => name.endsWith('.jsonl'))
        .map((name) => ({ id: name.slice(0, -'.jsonl'.length) }))
    },

    remove({ sessionId }) {
      const target = fileOf(sessionId)
      if (!fs.existsSync(target)) return { removed: false }
      fs.rmSync(target)
      return { removed: true }
    },

    describe() {
      return {
        capability: 'session-jsonl',
        version: '1.0.0',
        methods: ['append', 'load', 'latest', 'list', 'remove', 'describe'],
      }
    },
  }
}
