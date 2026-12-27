import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel } from '../model.ts'

const API_KEY = 'sk-super-secret-value'

async function drain(model: ReturnType<typeof createModel>): Promise<void> {
  for await (const _chunk of model.stream(
    { messages: [{ role: 'user', content: 'hi' }] },
    { signal: new AbortController().signal },
  )) {
    // 只要把流跑完
  }
}

test('非 200 错误信息不回显密钥', async () => {
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: API_KEY,
    model: 'test',
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: { message: '密钥无效' } }), { status: 401 }),
  })

  await assert.rejects(
    () => drain(model),
    (error: unknown) => {
      const text = String(error)
      assert.ok(!text.includes(API_KEY), `错误信息泄露了密钥：${text}`)
      assert.match(text, /401/)
      return true
    },
  )
})

test('网络错误信息不回显密钥', async () => {
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: API_KEY,
    model: 'test',
    fetchImpl: async () => {
      throw new Error('connect ECONNREFUSED')
    },
  })

  await assert.rejects(
    () => drain(model),
    (error: unknown) => {
      assert.ok(!String(error).includes(API_KEY))
      return true
    },
  )
})
