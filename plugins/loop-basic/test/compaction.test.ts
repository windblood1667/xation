import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { ChatMessage } from '../../../contracts/chat-model/types.ts'
import { autocompactFrom, compactMessages, compactToKeep, shouldAutocompact } from '../compaction.ts'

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

test('autocompact: 解析关闭、百分比和 token 阈值', () => {
  assert.deepEqual(autocompactFrom({ mode: 'off' }), {
    mode: 'off',
    percent: 80,
    tokens: 100_000,
    keepMessages: 12,
  })
  assert.equal(autocompactFrom({ mode: 'percent', percent: '75' })?.percent, 75)
  assert.equal(autocompactFrom({ mode: 'tokens', tokens: '64000' })?.tokens, 64000)
  assert.equal(autocompactFrom(undefined), null)
  assert.equal(autocompactFrom({ mode: 'nope' }), null)
})

test('autocompact: 百分比按上下文窗口判断，token 按绝对值判断', () => {
  const percent = autocompactFrom({ mode: 'percent', percent: '80' })
  const tokens = autocompactFrom({ mode: 'tokens', tokens: '1000' })
  const off = autocompactFrom({ mode: 'off' })
  assert.ok(percent !== null && tokens !== null && off !== null)

  assert.equal(shouldAutocompact(79_000, 100_000, percent), false)
  assert.equal(shouldAutocompact(80_000, 100_000, percent), true)
  assert.equal(shouldAutocompact(1_000, 0, tokens), true)
  assert.equal(shouldAutocompact(10_000, 100_000, off), false)
})

test('autocompact: 压缩到保留消息数并保留 user 边界', () => {
  const messages = [
    message('user', 'a'),
    message('assistant', 'b'),
    message('user', 'c'),
    message('assistant', 'd'),
    message('user', 'e'),
  ]

  const result = compactToKeep(messages, 2)
  assert.ok(result.dropped > 0)
  assert.equal(result.messages[0]?.role, 'system')
})
