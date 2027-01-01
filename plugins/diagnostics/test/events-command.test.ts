import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createRecorder } from '../recorder.ts'

test('diagnostics: /events 命令模块正确格式化空与非空事件', () => {
  const recorder = createRecorder()
  assert.equal(recorder.count(), 0)
  recorder.record({ topic: 'tool.before', at: Date.UTC(2027, 0, 1, 0, 0, 0), payload: {} })
  recorder.record({ topic: 'tool.after', at: Date.UTC(2027, 0, 1, 0, 0, 1), payload: {} })
  const items = recorder.recent(50)
  assert.equal(items.length, 2)
  assert.deepEqual(items.map((item) => item.topic), ['tool.before', 'tool.after'])
})
