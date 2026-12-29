import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel } from '../model.ts'
import type { ModelChunk } from '../contracts/chat-model/types.ts'
import { assertEndsWithDone, textOf, toolCallsOf } from '../contracts/chat-model/testkit.ts'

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

test('连续多条 tool 消息合并为单个 user 消息，并默认带 cache_control 与 16384 max_tokens', async () => {
  let capturedBody: Record<string, unknown> | undefined
  const model = createModel({
    ...options,
    fetchImpl: async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>
      return sse([{ type: 'message_stop' }])
    },
  })

  const chunks: ModelChunk[] = []
  for await (const chunk of model.stream(
    {
      messages: [
        { role: 'system', content: 'sys prompt' },
        { role: 'user', content: 'check files' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            { id: 't1', name: 'read', args: { path: 'a.txt' } },
            { id: 't2', name: 'read', args: { path: 'b.txt' } },
          ],
        },
        { role: 'tool', content: 'A', toolCallId: 't1', toolName: 'read' },
        { role: 'tool', content: 'B', toolCallId: 't2', toolName: 'read' },
      ],
      tools: [{ name: 'read', description: 'read file', parameters: { type: 'object' } }],
    },
    { signal: new AbortController().signal },
  )) {
    chunks.push(chunk)
  }

  assert.equal(capturedBody?.['max_tokens'], 16384)
  assert.deepEqual(capturedBody?.['system'], [
    { type: 'text', text: 'sys prompt', cache_control: { type: 'ephemeral' } },
  ])
  const tools = capturedBody?.['tools'] as Array<Record<string, unknown>>
  assert.deepEqual(tools?.[0]?.['cache_control'], { type: 'ephemeral' })
  const msgs = capturedBody?.['messages'] as Array<{ role: string; content: unknown }>
  assert.equal(msgs.length, 3)
  assert.equal(msgs[2]?.role, 'user')
  assert.deepEqual(msgs[2]?.content, [
    { type: 'tool_result', tool_use_id: 't1', content: 'A' },
    {
      type: 'tool_result',
      tool_use_id: 't2',
      content: 'B',
      cache_control: { type: 'ephemeral' },
    },
  ])
  assertEndsWithDone(chunks, 'stop')
})

test('遇到不支持 cache_control 的 400 自动回退一次并记住', async () => {
  const bodies: Array<Record<string, unknown>> = []
  const model = createModel({
    ...options,
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      if (bodies.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'unknown field cache_control' } }), {
          status: 400,
        })
      }
      return sse([
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
        { type: 'message_stop' },
      ])
    },
  })

  const chunks = await collect(model)
  assert.equal(textOf(chunks), 'ok')
  assert.equal(bodies.length, 2)
  assert.ok(Array.isArray(bodies[0]?.['messages']))
  assert.equal(typeof (bodies[1]?.['messages'] as Array<{ content: unknown }>)[0]?.content, 'string')
})

test('空闲超时：持续出字超过 timeoutMs 不中断，卡死超过 timeoutMs 报错', async () => {
  const encoder = new TextEncoder()
  const streamingModel = createModel({
    ...options,
    timeoutMs: 80,
    maxRetries: 0,
    fetchImpl: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            setTimeout(() => {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'a' } })}\n\n`,
                ),
              )
            }, 35)
            setTimeout(() => {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'b' } })}\n\n`,
                ),
              )
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({ type: 'message_stop' })}\n\n`),
              )
              controller.close()
            }, 95)
          },
        }),
        { status: 200 },
      ),
  })
  assert.equal(textOf(await collect(streamingModel)), 'ab')

  const stalledModel = createModel({
    ...options,
    timeoutMs: 40,
    maxRetries: 0,
    fetchImpl: async (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('timeout', 'AbortError')),
          { once: true },
        )
      }),
  })
  await assert.rejects(() => collect(stalledModel), /请求超时/)
})

test('首块前遇到 429 自动重试并成功，已出字后不重试且 401 不重试', async () => {
  const delays: number[] = []
  let attempts = 0
  const retrying = createModel({
    ...options,
    baseRetryMs: 100,
    sleepImpl: async (ms) => {
      delays.push(ms)
    },
    fetchImpl: async () => {
      attempts += 1
      if (attempts === 1) {
        return new Response(JSON.stringify({ error: { message: 'rate limit' } }), {
          status: 429,
          headers: { 'retry-after': '1' },
        })
      }
      return sse([
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
        { type: 'message_stop' },
      ])
    },
  })
  assert.equal(textOf(await collect(retrying)), 'ok')
  assert.equal(attempts, 2)
  assert.deepEqual(delays, [1000])

  let midCalls = 0
  const midStreamFail = createModel({
    ...options,
    sleepImpl: async () => {},
    fetchImpl: async () => {
      midCalls += 1
      return sse([
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'partial' } },
      ])
    },
  })
  await assert.rejects(() => collect(midStreamFail), /流在结束事件前断开/)
  assert.equal(midCalls, 1)

  let authCalls = 0
  const authFail = createModel({
    ...options,
    sleepImpl: async () => {},
    fetchImpl: async () => {
      authCalls += 1
      return new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 })
    },
  })
  await assert.rejects(() => collect(authFail), /401/)
  assert.equal(authCalls, 1)
})

