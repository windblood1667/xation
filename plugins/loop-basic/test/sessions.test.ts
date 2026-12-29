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

test('两轮对话含多次工具调用，列表和恢复后只计两轮', async () => {
  const records = ['system', 'user', 'assistant', 'tool', 'tool', 'assistant', 'user', 'assistant']
    .map((role, at) => ({ role, at, content: '' }))
  const client = sessionClient()
  const loop = createTurn(stub(), stub(), stub(), {
    ...client,
    async call(method, payload) {
      if (method === 'list') return [{ id: 'a' }]
      if (method === 'load') return { id: 'a', records }
      return client.call(method, payload)
    },
  }, stub())
  assert.equal((await loop.sessions())[0]?.turns, 2)
  await loop.resume({ sessionId: 'a' })
  assert.equal((await loop.info()).turns, 2)
  assert.equal((await loop.sessionStatus()).turns, 2)
})

test('resume: 按 id 或 latest 恢复记录并更新会话信息', async () => {
  const loop = createTurn(stub(), stub(), stub(), sessionClient(), stub())

  const first = await loop.resume({ sessionId: 's1' })
  assert.equal(first.id, 's1')
  assert.equal(first.records.length, 2)
  assert.deepEqual(await loop.info(), {
    id: 's1',
    resumed: true,
    turns: 1,
    messages: 2,
    tokens: 13,
  })
  assert.equal((await loop.sessionStatus()).tokens, 13)

  const latest = await loop.resume({ latest: true })
  assert.equal(latest.id, 's2')
  assert.deepEqual(await loop.info(), {
    id: 's2',
    resumed: true,
    turns: 1,
    messages: 2,
    tokens: 13,
  })
})

test('resume: 恢复时使用会话记录里的真实用量', async () => {
  const session: Client = {
    async call(method: string, payload?: unknown) {
      if (method === 'load') {
        assert.deepEqual(payload, { sessionId: 'used' })
        return {
          id: 'used',
          records: [
            { role: 'user', content: '旧问题', at: 1 },
            {
              role: 'assistant',
              content: '旧回答',
              at: 2,
              usage: { inputTokens: 100, outputTokens: 20, contextWindow: 1000 },
              worked: { durationMs: 900, tokens: 20 },
            },
            { role: 'user', content: '新问题', at: 3 },
            {
              role: 'assistant',
              content: '新回答',
              at: 4,
              usage: { inputTokens: 150, outputTokens: 30, contextWindow: 2000 },
              worked: { durationMs: 1100, tokens: 30 },
            },
          ],
        }
      }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  const loop = createTurn(stub(), stub(), stub(), session, stub())

  await loop.resume({ sessionId: 'used' })

  assert.equal((await loop.info()).tokens, 300)
  assert.equal((await loop.sessionStatus()).tokens, 300)
})

test('resume: 不存在的会话报错并点名会话 ID', async () => {
  const loop = createTurn(stub(), stub(), stub(), sessionClient(), stub())
  await assert.rejects(() => loop.resume({ sessionId: 'missing' }), /missing/)
})
