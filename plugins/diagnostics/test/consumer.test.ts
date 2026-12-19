import { test } from 'node:test'
import assert from 'node:assert/strict'

import { consumeEvents } from '../consumer.ts'
import { createRecorder } from '../recorder.ts'

test('诊断订阅出错时记录错误并结束，不抛出异常', async () => {
  const recorder = createRecorder()
  async function* broken(): AsyncIterable<unknown> {
    yield { topic: 'tool.before', payload: { name: 'read' }, at: 1 }
    throw new Error('events offline')
  }

  await consumeEvents(broken(), recorder)

  assert.deepEqual(recorder.recent().map((event) => event.topic), ['tool.before', 'diagnostics.error'])
  assert.deepEqual(recorder.recent(1)[0]?.payload, { message: 'events offline' })
})

test('诊断订阅正常结束时保留收到的事件', async () => {
  const recorder = createRecorder()
  async function* events(): AsyncIterable<unknown> {
    yield { topic: 'rpc.lifecycle', payload: null, at: 1 }
    yield { topic: 'tool.after', payload: null, at: 2 }
  }

  await consumeEvents(events(), recorder)

  assert.deepEqual(recorder.recent().map((event) => event.topic), ['rpc.lifecycle', 'tool.after'])
})
