import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from '../contracts/chat-model/types.ts'
import { createTurn } from '../loop.ts'

function fakeModel(script: (request: ModelRequest) => ModelChunk[]): Client {
  return {
    async call() {
      throw new Error('not used')
    },
    stream(_method: string, payload?: unknown) {
      const chunks = script(payload as ModelRequest)
      return {
        async *[Symbol.asyncIterator]() {
          for (const chunk of chunks) yield chunk
        },
      }
    },
    close() {},
  }
}

function stub(): Client {
  return {
    async call() {
      return null
    },
    async *stream() {
      yield null
    },
    close() {},
  }
}

function tools(): Client {
  return {
    async call(method: string) {
      if (method === 'list') return []
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function policy(): Client {
  return {
    async call() {
      return { decision: 'allow', reason: 'ok' }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

test('ask: 模型提问后等待用户回答，再把答案作为工具结果返回', async () => {
  const model = fakeModel((request) => {
    const tool = request.messages.find((message) => message.role === 'tool')
    if (tool !== undefined) {
      return [{ type: 'text', text: `收到：${tool.content}` }, { type: 'done', reason: 'stop' }]
    }
    return [
      {
        type: 'tool_call',
        call: {
          id: 'a1',
          name: 'ask',
          args: { question: '选哪个？', options: ['A', 'B'], allowInput: true },
        },
      },
      { type: 'done', reason: 'tool_calls' },
    ]
  })

  const loop = createTurn(model, tools(), policy(), stub(), stub())
  const iterator = loop.turn({ text: '问我' }, { signal: new AbortController().signal })[
    Symbol.asyncIterator
  ]()
  const events: Array<Record<string, unknown>> = []

  for (;;) {
    const next = await iterator.next()
    if (next.done === true) break
    const event = next.value as Record<string, unknown>
    events.push(event)
    if (event['type'] === 'ask') {
      assert.equal(event['question'], '选哪个？')
      assert.deepEqual(event['options'], ['A', 'B'])
      await loop.answer({ id: String(event['id']), value: 'B' })
    }
  }

  const tool = events.find((event) => event['type'] === 'tool')
  assert.equal(tool?.['output'], 'B')
  assert.equal(tool?.['question'], '选哪个？')
  assert.ok(events.some((event) => event['text'] === '收到：B'))
})
