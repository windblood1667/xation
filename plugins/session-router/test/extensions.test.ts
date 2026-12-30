import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import type { SessionRecord } from '../contracts/session/types.ts'
import { createRouter } from '../router.ts'
import type { Backend } from '../types.ts'

function memoryBackend(name: string, withTree = false): Backend {
  const sessions = new Map<string, SessionRecord[]>()
  let leaf = 'n2'
  return {
    name,
    async append({ sessionId, record }) {
      const list = sessions.get(sessionId) ?? []
      list.push(record)
      sessions.set(sessionId, list)
      return { seq: list.length }
    },
    async load({ sessionId }) {
      const records = sessions.get(sessionId)
      return records === undefined ? null : { id: sessionId, records }
    },
    async latest() {
      const keys = [...sessions.keys()]
      const last = keys[keys.length - 1]
      return last === undefined ? null : { id: last }
    },
    async list() {
      return [...sessions.keys()].map((id) => ({ id }))
    },
    async remove({ sessionId }) {
      return { removed: sessions.delete(sessionId) }
    },
    ...(withTree
      ? {
          async tree({ sessionId }: { sessionId: string }) {
            const records = sessions.get(sessionId)
            if (records === undefined) return null
            return {
              id: sessionId,
              activeLeaf: leaf,
              nodes: records.map((record, i) => ({
                id: `n${i + 1}`,
                parentId: i === 0 ? null : `n${i}`,
                record,
              })),
            }
          },
          async checkout({ nodeId }: { sessionId: string; nodeId: string }) {
            leaf = nodeId
            return { activeLeaf: nodeId, records: 1 }
          },
        }
      : {}),
  }
}

test('session-router rename preserves title across append and search finds content snippets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-router-ext-'))
  try {
    const router = createRouter({
      indexFile: path.join(dir, 'index.json'),
      backends: [memoryBackend('jsonl'), memoryBackend('tree', true)],
      now: () => 1000,
      random: () => 'abc123',
    })

    const created = await router.create({ storage: 'tree' })
    await router.append({
      sessionId: created.id,
      record: { role: 'user', content: 'Investigate bubblewrap sandbox isolation bug', at: 1001 },
    })
    await router.rename({ sessionId: created.id, title: 'Sandbox Fix' })
    await router.append({
      sessionId: created.id,
      record: { role: 'assistant', content: 'Checking bwrap flags now', at: 1002 },
    })

    const list = await router.list()
    assert.equal(list[0]?.title, 'Sandbox Fix')

    const hits = await router.search({ query: 'bubblewrap' })
    assert.equal(hits.length, 1)
    assert.equal(hits[0]?.title, 'Sandbox Fix')
    assert.match(hits[0]?.snippet ?? '', /bubblewrap/i)

    const tree = await router.tree({ sessionId: created.id })
    assert.equal(tree?.nodes.length, 2)
    assert.equal(tree?.activeLeaf, 'n2')

    const checked = await router.checkout({ sessionId: created.id, nodeId: 'n1' })
    assert.equal(checked.activeLeaf, 'n1')

    await router.rename({ sessionId: created.id, title: '' })
    assert.equal((await router.list())[0]?.title, undefined)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
