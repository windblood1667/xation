import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { ChatMessage } from '../contracts/chat-model/types.ts'
import { SAMPLE_IMAGE } from '../contracts/chat-model/testkit.ts'
import {
  autocompactFrom,
  compactToKeep,
  estimateMessageTokens,
  shouldAutocompact,
} from '../compaction.ts'

function message(role: ChatMessage['role'], content: string): ChatMessage {
  return { role, content }
}

test('compaction: 保留最近消息并从 user 边界开始', () => {
  const messages = [
    message('user', 'a'.repeat(100)),
    message('assistant', 'b'.repeat(100)),
    message('user', 'c'.repeat(100)),
    message('assistant', 'd'.repeat(100)),
    message('user', 'e'.repeat(100)),
    message('assistant', 'f'.repeat(100)),
  ]

  const result = compactToKeep(messages, 1)

  assert.ok(result.dropped > 0)
  assert.equal(result.messages[0]?.role, 'system')
  assert.equal(result.messages[1]?.role, 'user')
  assert.equal(result.messages.at(-1)?.content, 'f'.repeat(100))
})

test('compaction: 没超过保留数时原样返回', () => {
  const messages = [message('user', 'hi')]
  const result = compactToKeep(messages, 10)
  assert.deepEqual(result, { messages, dropped: 0 })
})

test('compaction: 截断后没有 user 边界就不动，避免拆散工具调用', () => {
  const messages = [
    message('user', 'a'.repeat(100)),
    message('assistant', 'b'.repeat(100)),
    message('tool', 'c'.repeat(100)),
    message('tool', 'd'.repeat(100)),
  ]

  const result = compactToKeep(messages, 2)
  assert.equal(result.dropped, 0)
  assert.equal(result.messages.length, messages.length)
})

test('autocompact: 默认百分比，显式关闭和 token 阈值', () => {
  assert.deepEqual(autocompactFrom(undefined), {
    mode: 'percent',
    percent: 80,
    tokens: 100_000,
    keepMessages: 12,
  })
  assert.equal(autocompactFrom({ mode: 'off' }).mode, 'off')
  assert.equal(autocompactFrom({ mode: 'percent', percent: '75' }).percent, 75)
  assert.equal(autocompactFrom({ mode: 'tokens', tokens: '64000' }).tokens, 64000)
  assert.equal(autocompactFrom({ mode: 'nope' }).mode, 'percent')
})

test('autocompact: 百分比看窗口，token 看绝对值', () => {
  const percent = autocompactFrom({ mode: 'percent', percent: '80' })
  const tokens = autocompactFrom({ mode: 'tokens', tokens: '1000' })
  const off = autocompactFrom({ mode: 'off' })

  assert.equal(
    shouldAutocompact({ tokens: 79_000, source: 'usage', contextWindow: 100_000 }, percent),
    false,
  )
  assert.equal(
    shouldAutocompact({ tokens: 80_000, source: 'usage', contextWindow: 100_000 }, percent),
    true,
  )
  assert.equal(
    shouldAutocompact({ tokens: 1_000, source: 'estimate', contextWindow: 0 }, tokens),
    true,
  )
  assert.equal(
    shouldAutocompact({ tokens: 10_000, source: 'usage', contextWindow: 100_000 }, off),
    false,
  )
  assert.equal(
    shouldAutocompact({ tokens: 90_000, source: 'estimate', contextWindow: 0 }, percent),
    false,
  )
})

test('autocompact: token 估算对中文和英文使用同一口径', () => {
  assert.equal(estimateMessageTokens([message('user', '你好')]), 2)
  assert.equal(estimateMessageTokens([message('user', 'abcd')]), 1)
  assert.equal(estimateMessageTokens([message('user', '你a')]), 2)
})

test('autocompact: 图片按固定 token 估算，保留消息时附件不丢失', () => {
  const imageMessage: ChatMessage = {
    role: 'user',
    content: '看图',
    images: [SAMPLE_IMAGE],
  }
  assert.equal(estimateMessageTokens([imageMessage]), 1602)

  const compacted = compactToKeep(
    [
      { role: 'user', content: '旧问题' },
      { role: 'assistant', content: '旧回答' },
      imageMessage,
    ],
    1,
  )
  assert.deepEqual(compacted.messages.at(-1), imageMessage)
})
