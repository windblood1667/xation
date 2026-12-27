import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { testConnection } from '../connectivity.ts'

function fakeModel(chunks: readonly unknown[]): Client {
  return {
    async call() {
      throw new Error('not used')
    },
    stream() {
      return {
        async *[Symbol.asyncIterator]() {
          for (const chunk of chunks) yield chunk
        },
      }
    },
    close() {},
  }
}

test('连通性测试拿到模型回复', async () => {
  const reply = await testConnection(
    fakeModel([
      { type: 'text', text: 'ok' },
      { type: 'done', reason: 'stop' },
    ]),
  )

  assert.equal(reply, 'ok')
})

test('连通性测试把模型错误原样抛出', async () => {
  const failing: Client = {
    async call() {
      throw new Error('not used')
    },
    stream() {
      return {
        async *[Symbol.asyncIterator]() {
          throw new Error('密钥无效')
        },
      }
    },
    close() {},
  }

  await assert.rejects(() => testConnection(failing), /密钥无效/)
})
