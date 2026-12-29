import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel } from '../model.ts'
import { usageOf } from '../contracts/chat-model/testkit.ts'
import type { EffortLevel, ModelChunk } from '../contracts/chat-model/types.ts'

function streamOf(text: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text))
      controller.close()
    },
  })
}

async function collect(
  model: ReturnType<typeof createModel>,
  effort?: EffortLevel,
): Promise<ModelChunk[]> {
  const chunks: ModelChunk[] = []
  for await (const chunk of model.stream(
    { messages: [{ role: 'user', content: 'hi' }], ...(effort === undefined ? {} : { effort }) },
    { signal: new AbortController().signal },
  )) {
    chunks.push(chunk)
  }
  return chunks
}

test('usage: 最终数据块里的 prompt/completion 被回报', async () => {
  let body = ''
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    contextWindow: 64_000,
    fetchImpl: async (_url, init) => {
      body = String(init?.body ?? '')
      return new Response(
        streamOf(
          `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 5 } })}\n\ndata: [DONE]\n\n`,
        ),
        { status: 200 },
      )
    },
  })

  const chunks = await collect(model)

  assert.deepEqual(usageOf(chunks), {
    inputTokens: 12,
    outputTokens: 5,
    contextWindow: 64_000,
  })
  assert.equal(JSON.parse(body).stream_options.include_usage, true)
})

test('usage: 透出 prompt_tokens_details.cached_tokens 且不改变总输入口径', async () => {
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    contextWindow: 64_000,
    fetchImpl: async () =>
      new Response(
        streamOf(
          `data: ${JSON.stringify({
            choices: [],
            usage: {
              prompt_tokens: 100,
              completion_tokens: 10,
              prompt_tokens_details: { cached_tokens: 60 },
            },
          })}\n\ndata: [DONE]\n\n`,
        ),
        { status: 200 },
      ),
  })

  const chunks = await collect(model)
  const usage = chunks.find((c) => c.type === 'usage')
  assert.deepEqual(usage, {
    type: 'usage',
    inputTokens: 100,
    outputTokens: 10,
    contextWindow: 64_000,
    cacheReadTokens: 60,
  })
})

test('usage: 没有回报时也产出零值块，不让上层猜', async () => {
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl: async () =>
      new Response(
        streamOf(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}\n\ndata: [DONE]\n\n`,
        ),
        { status: 200 },
      ),
  })

  const chunks = await collect(model)

  assert.deepEqual(usageOf(chunks), {
    inputTokens: 0,
    outputTokens: 0,
    contextWindow: 128_000,
  })
})

test('thinking: reasoning_content 作为独立块流出', async () => {
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl: async () =>
      new Response(
        streamOf(
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '想一下' } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: '答案' } }] })}\n\ndata: [DONE]\n\n`,
        ),
        { status: 200 },
      ),
  })

  const chunks = await collect(model)
  const thinking = chunks
    .filter((chunk) => chunk.type === 'thinking')
    .map((chunk) => (chunk as { text: string }).text)
    .join('')
  assert.equal(thinking, '想一下')
})

test('thinking: 空 reasoning_content 不产生空思考块', async () => {
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl: async () =>
      new Response(
        streamOf(
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '' } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: '答案' } }] })}\n\ndata: [DONE]\n\n`,
        ),
        { status: 200 },
      ),
  })

  const chunks = await collect(model)
  assert.equal(chunks.filter((chunk) => chunk.type === 'thinking').length, 0)
})

test('effort: 映射为 reasoning_effort，未设置时不出现', async () => {
  const bodies: string[] = []
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl: async (_url, init) => {
      bodies.push(String(init?.body ?? ''))
      return new Response(
        streamOf(`${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`),
        { status: 200 },
      )
    },
  })

  await collect(model, 'high')
  await collect(model)

  assert.equal(JSON.parse(bodies[0] ?? '{}').reasoning_effort, 'high')
  assert.equal(JSON.parse(bodies[1] ?? '{}').reasoning_effort, undefined)
})

test('effort: auto 交给模型默认，不发送 reasoning_effort', async () => {
  const bodies: string[] = []
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'o3-mini',
    fetchImpl: async (_url, init) => {
      bodies.push(String(init?.body ?? ''))
      return new Response(
        streamOf(`${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`),
        { status: 200 },
      )
    },
  })

  await collect(model, 'auto')

  assert.equal(JSON.parse(bodies[0] ?? '{}').reasoning_effort, undefined)
})

test('effort: 不支持的 xhigh/max 被忽略', async () => {
  const bodies: string[] = []
  const model = createModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl: async (_url, init) => {
      bodies.push(String(init?.body ?? ''))
      return new Response(
        streamOf(`${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`),
        { status: 200 },
      )
    },
  })

  await collect(model, 'xhigh')
  await collect(model, 'max')

  assert.equal(JSON.parse(bodies[0] ?? '{}').reasoning_effort, undefined)
  assert.equal(JSON.parse(bodies[1] ?? '{}').reasoning_effort, undefined)
})
