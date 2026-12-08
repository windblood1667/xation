import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { createReviewer } from '../review.ts'

function settings(values: Record<string, string>): Client {
  return {
    async call(method: string, payload?: unknown) {
      if (method === 'all') return values
      if (method === 'get') return values[String((payload as { key?: unknown }).key ?? '')] ?? null
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function model(answer: string): Client {
  return {
    async call() {
      throw new Error('not used')
    },
    stream() {
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: 'text', text: answer }
          yield { type: 'done', reason: 'stop' }
        },
      }
    },
    close() {},
  }
}

test('auto approver: current 使用当前模型并解析结论', async () => {
  const reviewer = createReviewer(settings({ 'approver.provider': 'current' }), model('deny'))
  assert.equal((await reviewer('write', 'edit', {})).decision, 'deny')
})

test('auto approver: allow-all 与 ask 两种直通配置', async () => {
  const allow = createReviewer(settings({ 'approver.provider': 'allow-all' }), model('deny'))
  const ask = createReviewer(settings({ 'approver.provider': 'ask' }), model('allow'))
  assert.equal((await allow('run', 'execute', {})).decision, 'allow')
  assert.equal((await ask('run', 'execute', {})).decision, 'ask')
})

test('auto approver: endpoint 用 OpenAI 兼容接口', async () => {
  const reviewer = createReviewer(
    settings({
      'approver.provider': 'endpoint',
      'approver.baseUrl': 'http://example.test/v1',
      'approver.model': 'm',
    }),
    model('ask'),
    async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'allow' } }] }),
        { status: 200 },
      ),
  )

  assert.equal((await reviewer('write', 'edit', {})).decision, 'allow')
})
