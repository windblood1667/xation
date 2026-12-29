import { test } from 'node:test'
import assert from 'node:assert/strict'

import { discoverAnthropicModels } from '../discover.ts'

test('model-anthropic discover: 使用 x-api-key 与 anthropic-version 鉴权并过滤密钥泄漏', async () => {
  let seenKey = ''
  let seenVersion = ''
  let seenUrl = ''
  const models = await discoverAnthropicModels(
    'https://api.anthropic.test/v1/',
    'ant-secret-key',
    new AbortController().signal,
    async (url, init) => {
      seenUrl = String(url)
      const headers = new Headers(init?.headers)
      seenKey = headers.get('x-api-key') ?? ''
      seenVersion = headers.get('anthropic-version') ?? ''
      return new Response(
        JSON.stringify({ data: [{ id: 'claude-sonnet-4' }, { id: 'ant-secret-key' }, { id: 'claude-opus-4' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    },
  )

  assert.equal(seenUrl, 'https://api.anthropic.test/v1/models')
  assert.equal(seenKey, 'ant-secret-key')
  assert.equal(seenVersion, '2023-06-01')
  assert.deepEqual(models, ['claude-sonnet-4', 'claude-opus-4'])
})

test('model-anthropic discover: 无效地址与错误响应安全返回空列表', async () => {
  const invalid = await discoverAnthropicModels(
    'ftp://api.anthropic.test/v1',
    'k',
    new AbortController().signal,
    async () => new Response('{}', { status: 200 }),
  )
  assert.deepEqual(invalid, [])

  const failed = await discoverAnthropicModels(
    'https://api.anthropic.test/v1',
    'k',
    new AbortController().signal,
    async () => new Response('error', { status: 500 }),
  )
  assert.deepEqual(failed, [])
})
