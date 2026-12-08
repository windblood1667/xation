import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { ChatMessage } from '../../../contracts/chat-model/types.ts'
import { compactMessages } from '../compaction.ts'

function message(role: ChatMessage['role'], content: string): ChatMessage {
  return { role, content }
}

test('compaction: 超长时保留最近消息并从 user 边界开始', () => {
  const messages = [
    message('user', 'a'.repeat(100)),
    message('assistant', 'b'.repeat(100)),
    message('user', 'c'.repeat(100)),
    message('assistant', 'd'.repeat(100)),
    message('user', 'e'.repeat(100)),
    message('assistant', 'f'.repeat(100)),
  ]

  const result = compactMessages(messages, { maxChars: 50, keepMessages: 1 })

  assert.ok(result.dropped > 0)
  assert.equal(result.messages[0]?.role, 'system')
  assert.equal(result.messages[1]?.role, 'user')
  assert.equal(result.messages.at(-1)?.content, 'f'.repeat(100))
})

test('compaction: 没超限时原样返回', () => {
  const messages = [message('user', 'hi')]
  const result = compactMessages(messages, { maxChars: 100, keepMessages: 10 })
  assert.deepEqual(result, { messages, dropped: 0 })
})

test('compaction: 截断后没有 user 边界就不动，避免拆散工具调用', () => {
  const messages = [
    message('user', 'a'.repeat(100)),
    message('assistant', 'b'.repeat(100)),
    message('tool', 'c'.repeat(100)),
    message('tool', 'd'.repeat(100)),
  ]

  const result = compactMessages(messages, { maxChars: 10, keepMessages: 2 })
  assert.equal(result.dropped, 0)
  assert.equal(result.messages.length, messages.length)
})
