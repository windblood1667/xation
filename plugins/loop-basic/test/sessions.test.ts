import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { createTurn } from '../loop.ts'

function stub(): Client {
  return {
    async call() {
      throw new Error('not used')
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function sessionClient(): Client {
  const data = new Map<string, Array<{ role: string; content: string; at: number }>>([
    [
      's1',
      [
        { role: 'user', content: '第一个会话的问题', at: 10 },
        { role: 'assistant', content: '第一个回答', at: 20 },
      ],
    ],
    [
      's2',
      [
        { role: 'user', content: '第二个会话的问题', at: 30 },
        { role: 'assistant', content: '第二个回答', at: 40 },
      ],
    ],
  ])

  return {
    async call(method: string, payload?: unknown) {
      if (method === 'list') return [...data.keys()].map((id) => ({ id }))
      if (method === 'latest') return { id: 's2' }
      if (method === 'load') {
        const id = String((payload as { sessionId?: unknown }).sessionId ?? '')
        const records = data.get(id)
        return records === undefined ? null : { id, records }
      }
      if (method === 'append') return { seq: 0 }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

test('sessions: 按最后活动时间倒序列出并带预览', async () => {
  const loop = createTurn(stub(), stub(), stub(), sessionClient(), stub())
  const list = await loop.sessions()

  assert.deepEqual(
    list.map((entry) => entry.id),
    ['s2', 's1'],
  )
  assert.equal(list[0]?.preview, '第二个会话的问题')
  assert.equal(list[0]?.messages, 2)
})

test('resume: 按 id 或 latest 恢复记录并更新会话信息', async () => {
  const loop = createTurn(stub(), stub(), stub(), sessionClient(), stub())

  const first = await loop.resume({ sessionId: 's1' })
  assert.equal(first.id, 's1')
  assert.equal(first.records.length, 2)
  assert.deepEqual(await loop.info(), {
    id: 's1',
    resumed: true,
    messages: 2,
    tokens: 0,
  })

  const latest = await loop.resume({ latest: true })
  assert.equal(latest.id, 's2')
  assert.equal((await loop.info()).id, 's2')
})

test('resume: 不存在的会话给出下一步', async () => {
  const loop = createTurn(stub(), stub(), stub(), sessionClient(), stub())
  await assert.rejects(() => loop.resume({ sessionId: 'missing' }), /\/sessions/)
})
