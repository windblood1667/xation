import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel } from '../model.ts'
import { usageOf } from '../contracts/chat-model/testkit.ts'
import type { EffortLevel, ModelChunk } from '../contracts/chat-model/types.ts'

function sse(events: readonly unknown[]): Response {
  const body = events.map((event) => `event: message\ndata: ${JSON.stringify(event)}\n\n`).join('')
  return new Response(body, { status: 200 })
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

test('usage: message_start 与 message_delta 的用量被合并', async () => {
  const model = createModel({
    apiKey: 'k',
    model: 'claude-test',
    contextWindow: 200_000,
    fetchImpl: async () =>
      sse([
        {
          type: 'message_start',
          message: {
            usage: { input_tokens: 12, cache_read_input_tokens: 3, output_tokens: 0 },
          },
        },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
        { type: 'message_stop' },
      ]),
  })

  const chunks = await collect(model)

  assert.deepEqual(usageOf(chunks), {
    inputTokens: 15,
    outputTokens: 5,
    contextWindow: 200_000,
  })
})

test('usage: 没有用量时也产出零值块', async () => {
  const model = createModel({
    apiKey: 'k',
    model: 'claude-test',
    fetchImpl: async () => sse([{ type: 'message_stop' }]),
  })

  assert.deepEqual(usageOf(await collect(model)), {
    inputTokens: 0,
    outputTokens: 0,
    contextWindow: 200_000,
  })
})

test('thinking: thinking_delta 作为独立块流出', async () => {
  const model = createModel({
    apiKey: 'k',
    model: 'claude-test',
    fetchImpl: async () =>
      sse([
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: '推理一下' },
        },
        { type: 'message_stop' },
      ]),
  })

  const chunks = await collect(model)
  const thinking = chunks
    .filter((chunk) => chunk.type === 'thinking')
    .map((chunk) => (chunk as { text: string }).text)
    .join('')
  assert.equal(thinking, '推理一下')
})

test('thinking: 空 thinking_delta 不产生空思考块', async () => {
  const model = createModel({
    apiKey: 'k',
    model: 'claude-test',
    fetchImpl: async () =>
      sse([
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: '' },
        },
        { type: 'message_stop' },
      ]),
  })

  const chunks = await collect(model)
  assert.equal(chunks.filter((chunk) => chunk.type === 'thinking').length, 0)
})

test('effort: 映射为 thinking 预算，未设置时不出现', async () => {
  const bodies: string[] = []
  const model = createModel({
    apiKey: 'k',
    model: 'claude-test',
    fetchImpl: async (_url, init) => {
      bodies.push(String(init?.body ?? ''))
      return sse([{ type: 'message_stop' }])
    },
  })

  await collect(model, 'high')
  await collect(model)

  const withEffort = JSON.parse(bodies[0] ?? '{}') as {
    thinking?: { type: string; budget_tokens: number }
    max_tokens?: number
  }
  assert.deepEqual(withEffort.thinking, { type: 'enabled', budget_tokens: 3072 })
  assert.ok((withEffort.max_tokens ?? 0) > 3072)
  assert.equal(JSON.parse(bodies[1] ?? '{}').thinking, undefined)
})

test('effort: auto 交给模型默认，不发送 thinking 配置', async () => {
  const bodies: string[] = []
  const model = createModel({
    apiKey: 'k',
    model: 'claude-opus-4-6',
    fetchImpl: async (_url, init) => {
      bodies.push(String(init?.body ?? ''))
      return sse([{ type: 'message_stop' }])
    },
  })

  await collect(model, 'auto')

  assert.equal(JSON.parse(bodies[0] ?? '{}').thinking, undefined)
})

test('effort: xhigh/max 映射到更高的 thinking 预算', async () => {
  const bodies: string[] = []
  const model = createModel({
    apiKey: 'k',
    model: 'claude-test',
    fetchImpl: async (_url, init) => {
      bodies.push(String(init?.body ?? ''))
      return sse([{ type: 'message_stop' }])
    },
  })

  await collect(model, 'xhigh')
  await collect(model, 'max')

  assert.deepEqual(JSON.parse(bodies[0] ?? '{}').thinking, {
    type: 'enabled',
    budget_tokens: 4096,
  })
  assert.deepEqual(JSON.parse(bodies[1] ?? '{}').thinking, {
    type: 'enabled',
    budget_tokens: 8192,
  })
})

test('cache: 系统提示词、末尾工具与最新消息前缀带 ephemeral 标记，并透出读写缓存明细', async () => {
  let captured = ''
  const model = createModel({
    apiKey: 'k',
    model: 'claude-test',
    contextWindow: 200_000,
    fetchImpl: async (_url, init) => {
      captured = String(init?.body ?? '')
      return sse([
        {
          type: 'message_start',
          message: {
            usage: {
              input_tokens: 10,
              cache_read_input_tokens: 40,
              cache_creation_input_tokens: 20,
              output_tokens: 0,
            },
          },
        },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
        { type: 'message_stop' },
      ])
    },
  })

  const chunks: ModelChunk[] = []
  for await (const chunk of model.stream(
    {
      messages: [
        { role: 'system', content: '你是 Xation' },
        { role: 'user', content: '第一句' },
        { role: 'assistant', content: '收到' },
        { role: 'user', content: '第二句' },
      ],
      tools: [
        { name: 't1', description: 'one', parameters: {} },
        { name: 't2', description: 'two', parameters: {} },
      ],
    },
    { signal: new AbortController().signal },
  )) {
    chunks.push(chunk)
  }

  const body = JSON.parse(captured) as {
    system: Array<{ cache_control?: { type: string } }>
    tools: Array<{ cache_control?: { type: string } }>
    messages: Array<{ content: string | Array<{ cache_control?: { type: string } }> }>
  }
  assert.deepEqual(body.system[0]?.cache_control, { type: 'ephemeral' })
  assert.equal(body.tools[0]?.cache_control, undefined)
  assert.deepEqual(body.tools[1]?.cache_control, { type: 'ephemeral' })
  assert.equal(typeof body.messages[0]?.content, 'string')
  const lastContent = body.messages[2]?.content
  assert.ok(Array.isArray(lastContent))
  assert.deepEqual(lastContent[lastContent.length - 1]?.cache_control, { type: 'ephemeral' })

  const usage = chunks.find((c) => c.type === 'usage')
  assert.deepEqual(usage, {
    type: 'usage',
    inputTokens: 70,
    outputTokens: 5,
    contextWindow: 200_000,
    cacheReadTokens: 40,
    cacheWriteTokens: 20,
  })
})

