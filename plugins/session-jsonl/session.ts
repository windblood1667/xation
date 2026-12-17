import fs from 'node:fs'
import path from 'node:path'

import { assertValidId } from './contracts/session/ids.ts'
import type { SessionData, SessionRef, SessionRecord, SessionStore } from './contracts/session/types.ts'

export interface SessionJsonlStore extends SessionStore {
  remove(input: { sessionId: string }): { removed: boolean }
  describe(): { capability: string; version: string; methods: readonly string[] }
}

export function createSessionStore(directory: string): SessionJsonlStore {
  const dir = path.resolve(directory)

  const cursors = new Map<string, { size: number; modified: bigint; ino: bigint; count: number }>()

  function resume(target: string): number {
    const stat = fs.statSync(target, { bigint: true, throwIfNoEntry: false })
    if (!stat) return 0
    const cursor = cursors.get(target)
    if (cursor && cursor.ino === stat.ino && cursor.modified === stat.mtimeNs &&
        BigInt(cursor.size) === stat.size) return cursor.count
    const bytes = fs.readFileSync(target)
    const boundary = bytes.lastIndexOf(10) + 1
    if (boundary < bytes.length) {
      // 恢复位置必须按字节计算；合法但缺换行的记录不能丢弃。
      try {
        JSON.parse(bytes.subarray(boundary).toString('utf8'))
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        fs.writeFileSync(`${target}.${process.pid}-${Date.now()}.partial`, bytes.subarray(boundary),
          { mode: 0o600, flag: 'wx', flush: true })
        fs.truncateSync(target, boundary)
        return countRecords(bytes.subarray(0, boundary))
      }
      fs.appendFileSync(target, '\n')
    }
    return countRecords(bytes)
  }

  function countRecords(bytes: Buffer): number {
    let count = 0
    for (const line of bytes.toString('utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        JSON.parse(line)
        count++
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
      }
    }
    return count
  }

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
      const line = `${JSON.stringify(record)}\n`
      const existing = resume(target)
      cursors.delete(target)
      fs.appendFileSync(target, line, { mode: 0o600, flush: true })
      const stat = fs.statSync(target, { bigint: true })
      cursors.set(target, { size: Number(stat.size), ino: stat.ino, modified: stat.mtimeNs, count: existing + 1 })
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
      cursors.delete(target)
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
