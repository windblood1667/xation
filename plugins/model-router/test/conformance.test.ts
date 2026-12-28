import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel as createAnthropicModel } from '../../model-anthropic/model.ts'
import { createModel as createOpenAiModel } from '../../model-openai/model.ts'
import {
  SAMPLE_IMAGE,
  assertEndsWithDone,
  textOf,
  toolCallsOf,
  usageOf,
} from '../contracts/chat-model/testkit.ts'
import type { ModelChunk } from '../contracts/chat-model/types.ts'
import { createModelRouter } from '../router.ts'
import type { ModelBackend } from '../types.ts'

function openAiSse(events: readonly string[]): Response {
  return new Response(events.join(''), { status: 200 })
}

function anthropicSse(events: readonly unknown[]): Response {
  const body = events.map((event) => `event: message\ndata: ${JSON.stringify(event)}\n\n`).join('')
  return new Response(body, { status: 200 })
}

function wrapBackend(
  name: string,
  protocols: readonly string[],
  model: {
    stream: ModelBackend['stream']
    describe?: () => { readonly model: string; readonly contextWindow?: number }
  },
): ModelBackend {
  return {
    name,
    owner: name,
    protocols,
    stream: (req, opts) => model.stream(req, opts),
    describe: async () => model.describe?.() ?? { model: '' },
  }
}

async function collect(stream: AsyncIterable<ModelChunk>): Promise<ModelChunk[]> {
  const chunks: ModelChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

test('契约一致性：model-router 同时挂载 OpenAI 与 Anthropic 并可互换通过文本/工具/describe/图片/覆盖/取消', async () => {
  let openAiBody: Record<string, unknown> = {}
  let anthropicBody: Record<string, unknown> = {}

  const cases = [
    {
      protocol: 'auto',
      text: '你好-openai',
      modelName: 'oa-model',
      imageExpect: [
        { type: 'text', text: '看这张图' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${SAMPLE_IMAGE.data}` } },
      ],
      overrideModel: 'oa-override',
      captured: () => openAiBody,
    },
    {
      protocol: 'anthropic',
      text: '你好-anthropic',
      modelName: 'cl-model',
      imageExpect: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: SAMPLE_IMAGE.data } },
        { type: 'text', text: '看这张图', cache_control: { type: 'ephemeral' } },
      ],
      overrideModel: 'cl-override',
      captured: () => anthropicBody,
    },
  ]

  const openAiText = createOpenAiModel({
    baseUrl: 'http://example.test/v1',
    apiKey: 'k',
    model: 'oa-model',
    contextWindow: 12345,
    fetchImpl: async (_url, init) => {
      openAiBody = JSON.parse(String(init?.body)) as Record<string, unknown>
      return openAiSse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: '你好-openai' } }] })}\n\n`,
        'data: [DONE]\n\n',
      ])
    },
  })
  const anthropicText = createAnthropicModel({
    apiKey: 'k',
    model: 'cl-model',
    contextWindow: 12345,
    fetchImpl: async (_url, init) => {
      anthropicBody = JSON.parse(String(init?.body)) as Record<string, unknown>
      return anthropicSse([
        { type: 'message_start', message: { usage: { input_tokens: 7, output_tokens: 0 } } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '你好-anthropic' } },
        { type: 'message_stop' },
      ])
    },
  })

  const router = createModelRouter(() => [
    wrapBackend('openai', ['auto', 'chat-completions', 'responses'], openAiText),
    wrapBackend('anthropic', ['anthropic'], anthropicText),
  ])

  for (const item of cases) {
    const chunks = await collect(
      router.stream(
        { messages: [{ role: 'user', content: '看这张图', images: [SAMPLE_IMAGE] }], model: item.overrideModel },
        { signal: new AbortController().signal, protocol: item.protocol },
      ),
    )
    assert.equal(textOf(chunks), item.text)
    assert.notEqual(usageOf(chunks), null)
    assertEndsWithDone(chunks, 'stop')

    const info = await router.describe({ protocol: item.protocol })
    assert.equal(info.model, item.modelName)
    assert.equal(info.contextWindow, 12345)

    const body = item.captured()
    assert.equal(body['model'], item.overrideModel)
    const messages = body['messages'] as Array<Record<string, unknown>>
    assert.deepEqual(messages[0]?.['content'], item.imageExpect)

    const aborted = new AbortController()
    aborted.abort()
    const abortChunks = await collect(
      router.stream({ messages: [{ role: 'user', content: 'hi' }] }, { signal: aborted.signal, protocol: item.protocol }),
    )
    assertEndsWithDone(abortChunks, 'aborted')
  }

  const toolRouter = createModelRouter(() => [
    wrapBackend(
      'openai',
      ['auto', 'chat-completions'],
      createOpenAiModel({
        baseUrl: 'http://example.test/v1',
        apiKey: 'k',
        model: 'oa-model',
        fetchImpl: async () =>
          openAiSse([
            `data: ${JSON.stringify({
              choices: [
                { delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read', arguments: '{"path":"a.txt"}' } }] } },
              ],
            })}\n\n`,
            'data: [DONE]\n\n',
          ]),
      }),
    ),
    wrapBackend(
      'anthropic',
      ['anthropic'],
      createAnthropicModel({
        apiKey: 'k',
        model: 'cl-model',
        fetchImpl: async () =>
          anthropicSse([
            { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'c1', name: 'read' } },
            { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"a.txt"}' } },
            { type: 'message_stop' },
          ]),
      }),
    ),
  ])

  for (const protocol of ['auto', 'anthropic']) {
    const chunks = await collect(
      toolRouter.stream({ messages: [{ role: 'user', content: 'read' }] }, { signal: new AbortController().signal, protocol }),
    )
    assert.deepEqual(toolCallsOf(chunks), [{ id: 'c1', name: 'read', args: { path: 'a.txt' } }])
    assert.notEqual(usageOf(chunks), null)
    assertEndsWithDone(chunks, 'tool_calls')
  }
})
