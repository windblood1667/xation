import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { SessionRecord } from '../contracts/session/types.ts'
import { buildHistoryMessages } from '../session-history.ts'

const worked = (value: NonNullable<SessionRecord['worked']>): string =>
  `Worked ${value.durationMs}ms`

test('会话恢复：Worked 显示本轮输入加输出，跨工具多次调用累加，不跨用户轮次', () => {
  const records: SessionRecord[] = [
    { at: 0, role: 'user', content: 'first' },
    { at: 1, role: 'assistant', content: 'answer', usage: { inputTokens: 2079, outputTokens: 80, contextWindow: 8192 }, worked: { durationMs: 321, tokens: 80 } },
    { at: 2, role: 'user', content: 'second' },
    { at: 3, role: 'assistant', content: '', usage: { inputTokens: 12, outputTokens: 3, contextWindow: 8192 } },
    { at: 4, role: 'tool', content: 'result' },
    { at: 5, role: 'assistant', content: 'done', usage: { inputTokens: 23, outputTokens: 2, contextWindow: 8192 }, worked: { durationMs: 1200, tokens: 5 } },
  ]
  const history = buildHistoryMessages(records, 'en', summary => String(summary.tokens))
  assert.deepEqual(history.filter(item => item.role === 'worked').map(item => item.text), ['2159', '40'])
})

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
