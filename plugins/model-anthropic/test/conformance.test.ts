import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel } from '../model.ts'
import type { ModelChunk } from '../contracts/chat-model/types.ts'
import {
  SAMPLE_IMAGE,
  assertEndsWithDone,
  textOf,
  toolCallsOf,
  usageOf,
} from '../contracts/chat-model/testkit.ts'

function sse(events: readonly unknown[]): Response {
  const body = events.map((event) => `event: message\ndata: ${JSON.stringify(event)}\n\n`).join('')
  return new Response(body, { status: 200 })
}

function fakeFetch(events: readonly unknown[]): typeof fetch {
  return async () => sse(events)
}

async function collect(model: ReturnType<typeof createModel>): Promise<ModelChunk[]> {
  const chunks: ModelChunk[] = []
  for await (const chunk of model.stream(
    { messages: [{ role: 'user', content: 'hi' }] },
    { signal: new AbortController().signal },
  )) {
    chunks.push(chunk)
  }
  return chunks
}

const options = { apiKey: 'test-key', model: 'claude-test' }

test('契约一致性：文本流以 done:stop 收尾', async () => {
  const chunks = await collect(
    createModel({
      ...options,
      fetchImpl: fakeFetch([
        {
          type: 'message_start',
          message: { usage: { input_tokens: 7, output_tokens: 0 } },
        },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '你好' } },
        { type: 'message_stop' },
      ]),
    }),
  )

  assert.equal(textOf(chunks), '你好')
  assert.notEqual(usageOf(chunks), null)
  assertEndsWithDone(chunks, 'stop')
})

test('契约一致性：工具调用以 done:tool_calls 收尾', async () => {
  const chunks = await collect(
    createModel({
      ...options,
      fetchImpl: fakeFetch([
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'toolu_1', name: 'read' },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: '{"path":"a.txt"}' },
        },
        { type: 'message_stop' },
      ]),
    }),
  )

  assert.deepEqual(toolCallsOf(chunks), [{ id: 'toolu_1', name: 'read', args: { path: 'a.txt' } }])
  assert.notEqual(usageOf(chunks), null)
  assertEndsWithDone(chunks, 'tool_calls')
})

test('契约一致性：describe 返回当前模型名', () => {
  const model = createModel({ ...options, contextWindow: 23456 })
  assert.deepEqual(model.describe?.(), {
    model: 'claude-test',
    contextWindow: 23456,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  })
})

test('契约一致性：图片附件转换为 Anthropic 图片块', async () => {
  let captured: Record<string, unknown> = {}
  const model = createModel({
    ...options,
    fetchImpl: async (_url, init) => {
      captured = JSON.parse(String(init?.body)) as Record<string, unknown>
      return sse([{ type: 'message_stop' }])
    },
  })

  for await (const _chunk of model.stream(
    {
      messages: [
        {
          role: 'user',
          content: '看这张图',
          images: [SAMPLE_IMAGE],
        },
      ],
    },
    { signal: new AbortController().signal },
  )) {
    // 只检查请求体
  }

  const messages = captured['messages'] as Array<Record<string, unknown>>
  assert.deepEqual(messages[0]?.['content'], [
    {
      type: 'image',
      source: {
        type: 'base64',
        media_type: 'image/png',
        data: SAMPLE_IMAGE.data,
      },
    },
    { type: 'text', text: '看这张图', cache_control: { type: 'ephemeral' } },
  ])
})

test('契约一致性：请求可以指定模型覆盖默认模型', async () => {
  let captured: Record<string, unknown> = {}
  const model = createModel({
    ...options,
    fetchImpl: async (_url, init) => {
      captured = JSON.parse(String(init?.body)) as Record<string, unknown>
      return sse([{ type: 'message_stop' }])
    },
  })

  for await (const _chunk of model.stream(
    { messages: [{ role: 'user', content: 'hi' }], model: 'claude-override' },
    { signal: new AbortController().signal },
  )) {
    // 只检查请求体
  }

  assert.equal(captured['model'], 'claude-override')
})
