import { test } from 'node:test'
import assert from 'node:assert/strict'

import { discoverOpenAiModels } from '../discover.ts'

test('model-openai discover: 使用 Bearer 鉴权并过滤与密钥相同的异常条目', async () => {
  let seenAuth = ''
  let seenUrl = ''
  const models = await discoverOpenAiModels(
    'https://api.example.test/v1/',
    'sk-secret-value',
    new AbortController().signal,
    async (url, init) => {
      seenUrl = String(url)
      seenAuth = new Headers(init?.headers).get('authorization') ?? ''
      return new Response(
        JSON.stringify({ data: [{ id: 'gpt-demo' }, { id: 'sk-secret-value' }, { id: 'gpt-mini' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    },
  )

  assert.equal(seenUrl, 'https://api.example.test/v1/models')
  assert.equal(seenAuth, 'Bearer sk-secret-value')
  assert.deepEqual(models, ['gpt-demo', 'gpt-mini'])
})

test('model-openai discover: 无效地址与非 2xx 响应安全返回空列表', async () => {
  let called = false
  const invalid = await discoverOpenAiModels(
    'https://user:pass@api.example.test/v1',
    'k',
    new AbortController().signal,
    async () => {
      called = true
      return new Response('{}', { status: 200 })
    },
  )
  assert.deepEqual(invalid, [])
  assert.equal(called, false)

  const failed = await discoverOpenAiModels(
    'https://api.example.test/v1',
    'k',
    new AbortController().signal,
    async () => new Response('unauthorized', { status: 401 }),
  )
  assert.deepEqual(failed, [])
})
