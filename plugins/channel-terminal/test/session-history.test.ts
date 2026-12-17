import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { SessionRecord } from '../contracts/session/types.ts'
import { buildHistoryMessages } from '../session-history.ts'

const worked = (value: NonNullable<SessionRecord['worked']>): string =>
  `Worked ${value.durationMs}ms`

test('session-history: ask 从助手工具调用恢复问题和回答', () => {
  const records: SessionRecord[] = [
    { role: 'user', content: '问我一个问题', at: 1 },
    {
      role: 'assistant',
      content: '',
      at: 2,
      toolCalls: [
        {
          id: 'ask-1',
          name: 'ask',
          args: {
            question: '你一般什么时候工作？',
            options: ['清晨', '夜晚'],
            allowInput: true,
          },
        },
      ],
    },
    {
      role: 'tool',
      content: '清晨',
      at: 3,
      toolCallId: 'ask-1',
      toolName: 'ask',
    },
    {
      role: 'assistant',
      content: '好的',
      at: 4,
      worked: { durationMs: 11000, tokens: 189 },
    },
  ]

  const messages = buildHistoryMessages(records, 'zh-CN', worked)

  assert.deepEqual(
    messages.map((message) => message.role),
    ['user', 'tool', 'assistant', 'worked'],
  )
  const ask = messages.find((message) => message.role === 'tool')
  assert.equal(ask?.title, 'ask')
  assert.equal(ask?.text, '问：你一般什么时候工作？\n答：清晨')
  assert.equal(messages.at(-1)?.text, 'Worked 11000ms')
})

test('session-history: 英文显示问答应答，旧会话没有调用参数时保留原结果', () => {
  const withQuestion: SessionRecord[] = [
    {
      role: 'assistant',
      content: '',
      at: 1,
      toolCalls: [
        {
          id: 'ask-1',
          name: 'ask',
          args: { question: 'When do you work?' },
        },
      ],
    },
    {
      role: 'tool',
      content: 'Morning',
      at: 2,
      toolCallId: 'ask-1',
      toolName: 'ask',
    },
  ]
  assert.equal(
    buildHistoryMessages(withQuestion, 'en', worked).find((message) => message.role === 'tool')
      ?.text,
    'Question: When do you work?\nAnswer: Morning',
  )

  const legacy: SessionRecord[] = [
    {
      role: 'tool',
      content: 'Morning',
      at: 1,
      toolCallId: 'missing',
      toolName: 'ask',
    },
  ]
  assert.equal(
    buildHistoryMessages(legacy, 'en', worked)[0]?.text,
    'Morning',
  )

  assert.deepEqual(
    buildHistoryMessages(
      [{ role: 'assistant', content: ' \n\t ' }],
      'en',
      worked,
    ),
    [],
  )
})
