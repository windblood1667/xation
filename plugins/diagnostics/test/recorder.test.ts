import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createRecorder } from '../recorder.ts'

test('记录后能按倒序取最近几条', () => {
  const recorder = createRecorder()
  recorder.record({ topic: 'a', payload: 1, at: 1 })
  recorder.record({ topic: 'b', payload: 2, at: 2 })

  assert.equal(recorder.count(), 2)
  assert.deepEqual(
    recorder.recent(1).map((event) => event.topic),
    ['b'],
  )
})

test('超过上限时丢掉最旧的', () => {
  const recorder = createRecorder(2)
  recorder.record({ topic: 'a', payload: null, at: 1 })
  recorder.record({ topic: 'b', payload: null, at: 2 })
  recorder.record({ topic: 'c', payload: null, at: 3 })

  assert.deepEqual(
    recorder.recent(5).map((event) => event.topic),
    ['b', 'c'],
  )
})
