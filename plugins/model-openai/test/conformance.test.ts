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

const encoder = new TextEncoder()

function fakeFetch(chunks: readonly string[]): typeof fetch {
  return async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        controller.close()
      },
    })
    return new Response(body, { status: 200 })
  }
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

test('契约一致性：文本流以 done:stop 收尾', async () => {
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl: fakeFetch([
      `data: ${JSON.stringify({ choices: [{ delta: { content: '你好' } }] })}\n\n`,
      'data: [DONE]\n\n',
    ]),
  })

  const chunks = await collect(model)

  assert.equal(textOf(chunks), '你好')
  assert.notEqual(usageOf(chunks), null)
  assertEndsWithDone(chunks, 'stop')
})

test('契约一致性：工具调用以 done:tool_calls 收尾', async () => {
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl: fakeFetch([
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, id: 'c1', function: { name: 'read', arguments: '{"path":"a.txt"}' } }],
            },
          },
        ],
      })}\n\n`,
      'data: [DONE]\n\n',
    ]),
  })

  const chunks = await collect(model)

  assert.deepEqual(toolCallsOf(chunks), [{ id: 'c1', name: 'read', args: { path: 'a.txt' } }])
  assert.notEqual(usageOf(chunks), null)
  assertEndsWithDone(chunks, 'tool_calls')
})

test('契约一致性：describe 返回当前模型名', () => {
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'test-model',
    contextWindow: 12345,
  })
  assert.deepEqual(model.describe?.(), {
    model: 'test-model',
    contextWindow: 12345,
    efforts: ['low', 'medium', 'high'],
  })
})

test('契约一致性：图片附件转换为 OpenAI 图片块', async () => {
  let captured: Record<string, unknown> = {}
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl: async (_url, init) => {
      captured = JSON.parse(String(init?.body)) as Record<string, unknown>
      return new Response('data: [DONE]\n\n', { status: 200 })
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
    { type: 'text', text: '看这张图' },
    {
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${SAMPLE_IMAGE.data}` },
    },
  ])
})

test('契约一致性：请求可以指定模型覆盖默认模型', async () => {
  let captured: Record<string, unknown> = {}
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl: async (_url, init) => {
      captured = JSON.parse(String(init?.body)) as Record<string, unknown>
      return new Response('data: [DONE]\n\n', { status: 200 })
    },
  })

  for await (const _chunk of model.stream(
    { messages: [{ role: 'user', content: 'hi' }], model: 'other-model' },
    { signal: new AbortController().signal },
  )) {
    // 只检查请求体
  }

  assert.equal(captured['model'], 'other-model')
})
