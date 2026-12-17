import { test } from 'node:test'
import assert from 'node:assert/strict'

import { sessionUsageFromRecords } from '../session-usage.ts'

test('session-usage: 恢复会话时优先使用记录中的真实用量', () => {
  assert.deepEqual(
    sessionUsageFromRecords(
      [
        { content: '第一问' },
        {
          content: '第一答',
          usage: { inputTokens: 10, outputTokens: 4, contextWindow: 1000 },
        },
        { content: '第二问' },
        {
          content: '第二答',
          usage: { inputTokens: 20, outputTokens: 8, contextWindow: 2000 },
        },
      ],
      128_000,
    ),
    {
      inputTokens: 20,
      outputTokens: 8,
      contextWindow: 2000,
      sessionTokens: 42,
    },
  )
})

test('session-usage: 旧会话没有用量时退回消息估算', () => {
  assert.deepEqual(
    sessionUsageFromRecords(
      [{ content: '你好 abc' }, { content: '继续' }],
      128_000,
    ),
    {
      inputTokens: 5,
      outputTokens: 0,
      contextWindow: 128_000,
      sessionTokens: 5,
    },
  )
})

test('session-usage: 空会话与未知窗口不显示虚假用量', () => {
  assert.deepEqual(sessionUsageFromRecords([], 0), {
    inputTokens: 0,
    outputTokens: 0,
    contextWindow: 0,
    sessionTokens: 0,
  })
  assert.equal(sessionUsageFromRecords([{ content: '你好' }], -1).contextWindow, 0)
})
