import { test } from 'node:test'
import assert from 'node:assert/strict'

import { consumeUsageEvents } from '../watch.ts'

test('用量事件订阅中断时上报错误而不抛出', async () => {
  const topics: string[] = []
  const errors: string[] = []
  async function* broken(): AsyncIterable<unknown> {
    yield { topic: 'usage', payload: { inputTokens: 1 } }
    throw new Error('events offline')
  }

  await consumeUsageEvents(
    broken(),
    (record) => { topics.push(record.topic) },
    (error) => { errors.push(error instanceof Error ? error.message : String(error)) },
  )

  assert.deepEqual(topics, ['usage'])
  assert.deepEqual(errors, ['events offline'])
})

test('单条事件处理失败后继续消费后续事件', async () => {
  const topics: string[] = []
  const errors: string[] = []
  async function* events(): AsyncIterable<unknown> {
    yield { topic: 'usage', payload: {} }
    yield { topic: 'tool.after', payload: {} }
  }

  await consumeUsageEvents(
    events(),
    (record) => {
      topics.push(record.topic)
      if (record.topic === 'usage') throw new Error('bad usage')
    },
    (error) => { errors.push(error instanceof Error ? error.message : String(error)) },
  )

  assert.deepEqual(topics, ['usage', 'tool.after'])
  assert.deepEqual(errors, ['bad usage'])
})
