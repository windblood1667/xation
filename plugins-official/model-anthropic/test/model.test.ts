import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel } from '../model.ts'
import type { ModelChunk } from '../../../contracts/chat-model/types.ts'
import { assertEndsWithDone, textOf, toolCallsOf } from '../../../contracts/chat-model/testkit.ts'

function sse(events: readonly unknown[]): Response {
  const body = events.map((event) => `event: message\ndata: ${JSON.stringify(event)}\n\n`).join('')
  return new Response(body, { status: 200 })
}

function fakeFetch(events: readonly unknown[], status = 200): typeof fetch {
  return async () =>
    status === 200
      ? sse(events)
      : new Response(JSON.stringify({ error: { message: '密钥无效' } }), { status })
}

const options = { apiKey: 'test-key', model: 'claude-test' }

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

test('文本增量按顺序流出，并以正常结束收尾', async () => {
  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '你' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '好' } },
      { type: 'message_stop' },
    ]),
  })

  const chunks = await collect(model)

  assert.equal(textOf(chunks), '你好')
  assertEndsWithDone(chunks, 'stop')
})

test('工具调用被完整拼装', async () => {
  const model = createModel({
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
        delta: { type: 'input_json_delta', partial_json: '{"path":' },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '"a.txt"}' },
      },
      { type: 'message_stop' },
    ]),
  })

  const chunks = await collect(model)

  assert.deepEqual(toolCallsOf(chunks), [{ id: 'toolu_1', name: 'read', args: { path: 'a.txt' } }])
  assertEndsWithDone(chunks, 'tool_calls')
})

test('缺少密钥时点名变量', async () => {
  const model = createModel({ ...options, apiKey: '', fetchImpl: fakeFetch([]) })

  await assert.rejects(() => collect(model), /XATION_API_KEY/)
})

test('非 200 响应给出可读错误', async () => {
  const model = createModel({ ...options, fetchImpl: fakeFetch([], 401) })

  await assert.rejects(() => collect(model), /401[\s\S]*密钥无效/)
})
