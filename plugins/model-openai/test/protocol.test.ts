import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel, ProtocolUnsupportedError } from '../model.ts'
import type { ModelChunk, ModelRequest } from '../contracts/chat-model/types.ts'
import { SAMPLE_IMAGE } from '../contracts/chat-model/testkit.ts'
import { textOf, usageOf, toolCallsOf } from '../contracts/chat-model/testkit.ts'
import {
  chatCompletionsUnsupported,
  protocolEndpoint,
} from '../protocol.ts'
import { responsesRequestBody } from '../responses.ts'
import { resolveOpenAiModelOptions } from '../options.ts'

const encoder = new TextEncoder()

function sse(events: readonly unknown[]): Response {
  const body = events
    .map((event) =>
      event === '[DONE]'
        ? 'data: [DONE]\n\n'
        : `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`,
    )
    .join('')
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}

function request(content = '你好'): ModelRequest {
  return { messages: [{ role: 'user', content }] }
}

async function collect(model: ReturnType<typeof createModel>, input = request()): Promise<ModelChunk[]> {
  const chunks: ModelChunk[] = []
  for await (const chunk of model.stream(input, { signal: new AbortController().signal })) {
    chunks.push(chunk)
  }
  return chunks
}

function completed(text = '来自 Responses'): unknown[] {
  return [
    { type: 'response.output_text.delta', delta: text },
    {
      type: 'response.completed',
      response: {
        usage: { input_tokens: 9, output_tokens: 4 },
        output: [
          {
            type: 'message',
            content: [{ type: 'output_text', text }],
          },
        ],
      },
    },
  ]
}

test('精确识别中转站返回的“不支持 chat completions 协议”错误', () => {
  const body = JSON.stringify({
    error: {
      message:
        '模型 gpt-6.3-astra 不支持 chat completions 协议 (request id: 01MA17FS6S0FJ0W27HXKXGHR2G)',
    },
  })
  assert.equal(chatCompletionsUnsupported(400, body), true)
  assert.equal(chatCompletionsUnsupported(401, body), false)
  assert.equal(chatCompletionsUnsupported(400, 'invalid api key'), false)
})

test('协议端点支持标准路径和用户粘贴的完整路径', () => {
  assert.equal(
    protocolEndpoint('https://relay.example/v1/', 'chat-completions'),
    'https://relay.example/v1/chat/completions',
  )
  assert.equal(
    protocolEndpoint('https://relay.example/v1/chat/completions', 'responses'),
    'https://relay.example/v1/responses',
  )
  assert.equal(
    protocolEndpoint('https://relay.example/v1/responses', 'chat-completions'),
    'https://relay.example/v1/chat/completions',
  )
})

test('模型插件从保存的活动连接读取协议和上下文窗口', () => {
  assert.deepEqual(
    resolveOpenAiModelOptions(
      {
        'model.baseUrl': 'https://relay.example/v1',
        'model.apiKey': 'stored-key',
        'model.model': 'gpt-6.3-astra',
        'model.protocol': 'responses',
        'model.contextWindow': '200000',
      },
      {},
    ),
    {
      baseUrl: 'https://relay.example/v1',
      apiKey: 'stored-key',
      model: 'gpt-6.3-astra',
      protocol: 'responses',
      contextWindow: 200000,
      timeoutMs: 60000,
    },
  )
})

test('环境变量覆盖保存的协议与窗口', () => {
  const options = resolveOpenAiModelOptions(
    {
      'model.baseUrl': 'https://saved.example/v1',
      'model.apiKey': 'saved-key',
      'model.model': 'saved-model',
      'model.protocol': 'responses',
    },
    {
      XATION_BASE_URL: 'https://env.example/v1',
      XATION_MODEL: 'env-model',
      XATION_MODEL_PROTOCOL: 'chat',
      XATION_CONTEXT_WINDOW: '64000',
    },
  )
  assert.equal(options.protocol, 'chat-completions')
  assert.equal(options.contextWindow, 64000)
  assert.equal(options.model, 'env-model')
})

test('自动模式遇到 Chat Completions 不支持时改走 Responses，并记住结果', async () => {
  const urls: string[] = []
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input)
    urls.push(url)
    if (url.endsWith('/chat/completions')) {
      return new Response(
        JSON.stringify({
          error: {
            message: '模型 gpt-6.3-astra 不支持 chat completions 协议',
          },
        }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      )
    }
    return sse(completed())
  }

  const model = createModel({
    baseUrl: 'http://relay.test/v1',
    apiKey: 'test-key',
    model: 'gpt-6.3-astra',
    protocol: 'auto',
    fetchImpl,
  })

  const first = await collect(model)
  assert.equal(textOf(first), '来自 Responses')
  assert.deepEqual(usageOf(first), {
    inputTokens: 9,
    outputTokens: 4,
    contextWindow: 128000,
  })
  assert.deepEqual(urls, [
    'http://relay.test/v1/chat/completions',
    'http://relay.test/v1/responses',
  ])

  const second = await collect(model)
  assert.equal(textOf(second), '来自 Responses')
  assert.equal(urls.at(-1), 'http://relay.test/v1/responses')
  assert.equal(urls.length, 3)
})

test('显式选择 Responses 时不再先请求 Chat Completions', async () => {
  const urls: string[] = []
  const model = createModel({
    baseUrl: 'http://relay.test/v1',
    apiKey: 'test-key',
    model: 'gpt-6.3-astra',
    protocol: 'responses',
    fetchImpl: async (input) => {
      urls.push(String(input))
      return sse(completed('直接响应'))
    },
  })

  const chunks = await collect(model)
  assert.equal(textOf(chunks), '直接响应')
  assert.deepEqual(urls, ['http://relay.test/v1/responses'])
})

test('显式 Chat Completions 遇到不支持时给出可操作的协议错误', async () => {
  const model = createModel({
    baseUrl: 'http://relay.test/v1',
    apiKey: 'test-key',
    model: 'gpt-6.3-astra',
    protocol: 'chat-completions',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          error: { message: '模型 gpt-6.3-astra 不支持 chat completions 协议' },
        }),
        { status: 400 },
      ),
  })

  await assert.rejects(
    () => collect(model),
    (error: unknown) => {
      assert.ok(error instanceof ProtocolUnsupportedError)
      assert.match(error.message, /chat completions/i)
      assert.ok(error.message.length > 0)
      return true
    },
  )
})

test('Responses 请求把图片、工具和历史工具结果转成标准输入块', () => {
  const body = JSON.parse(
    responsesRequestBody(
      {
        messages: [
          { role: 'system', content: '系统' },
          {
            role: 'assistant',
            content: '先读文件',
            toolCalls: [{ id: 'call_1', name: 'read', args: { path: 'a.txt' } }],
          },
          { role: 'tool', content: '文件内容', toolCallId: 'call_1' },
          {
            role: 'user',
            content: '看这张图',
            images: [SAMPLE_IMAGE],
          },
        ],
        tools: [
          {
            name: 'read',
            description: '读取文件',
            parameters: { type: 'object', properties: { path: { type: 'string' } } },
          },
        ],
        effort: 'high',
      },
      'gpt-6.3-astra',
    ),
  ) as Record<string, unknown>

  assert.equal(body['model'], 'gpt-6.3-astra')
  assert.deepEqual(body['reasoning'], { effort: 'high' })
  assert.deepEqual(body['tools'], [
    {
      type: 'function',
      name: 'read',
      description: '读取文件',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    },
  ])
  assert.deepEqual(body['input'], [
    { role: 'system', content: '系统' },
    { role: 'assistant', content: '先读文件' },
    {
      type: 'function_call',
      call_id: 'call_1',
      name: 'read',
      arguments: '{"path":"a.txt"}',
    },
    { type: 'function_call_output', call_id: 'call_1', output: '文件内容' },
    {
      role: 'user',
      content: [
        { type: 'input_text', text: '看这张图' },
        {
          type: 'input_image',
          image_url: `data:image/png;base64,${SAMPLE_IMAGE.data}`,
        },
      ],
    },
  ])
})

test('Responses 流式工具调用分片被完整拼装', async () => {
  const model = createModel({
    baseUrl: 'http://relay.test/v1',
    apiKey: 'test-key',
    model: 'gpt-6.3-astra',
    protocol: 'responses',
    fetchImpl: async () =>
      sse([
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'read', arguments: '' },
        },
        {
          type: 'response.function_call_arguments.delta',
          item_id: 'fc_1',
          output_index: 0,
          delta: '{"path":',
        },
        {
          type: 'response.function_call_arguments.delta',
          item_id: 'fc_1',
          output_index: 0,
          delta: '"a.txt"}',
        },
        {
          type: 'response.completed',
          response: {
            usage: { input_tokens: 5, output_tokens: 2 },
            output: [
              {
                type: 'function_call',
                id: 'fc_1',
                call_id: 'call_1',
                name: 'read',
                arguments: '{"path":"a.txt"}',
              },
            ],
          },
        },
      ]),
  })

  const chunks = await collect(model)
  assert.deepEqual(toolCallsOf(chunks), [
    { id: 'call_1', name: 'read', args: { path: 'a.txt' } },
  ])
  assert.deepEqual(chunks.at(-1), { type: 'done', reason: 'tool_calls' })
})

test('Responses 只返回最终内容而没有增量时仍能恢复文本', async () => {
  const model = createModel({
    baseUrl: 'http://relay.test/v1',
    apiKey: 'test-key',
    model: 'gpt-6.3-astra',
    protocol: 'responses',
    fetchImpl: async () =>
      sse([
        {
          type: 'response.completed',
          response: {
            usage: { input_tokens: 3, output_tokens: 2 },
            output: [
              {
                type: 'message',
                content: [{ type: 'output_text', text: '最终文本' }],
              },
            ],
          },
        },
      ]),
  })

  const chunks = await collect(model)
  assert.equal(textOf(chunks), '最终文本')
})

test('中转站忽略 stream 并返回完整 Responses JSON 时仍可对话', async () => {
  const model = createModel({
    baseUrl: 'http://relay.test/v1',
    apiKey: 'test-key',
    model: 'gpt-6.3-astra',
    protocol: 'responses',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          status: 'completed',
          usage: { input_tokens: 6, output_tokens: 3 },
          output: [
            {
              type: 'message',
              content: [{ type: 'output_text', text: '非流式响应' }],
            },
          ],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
  })

  const chunks = await collect(model)
  assert.equal(textOf(chunks), '非流式响应')
  assert.deepEqual(usageOf(chunks), {
    inputTokens: 6,
    outputTokens: 3,
    contextWindow: 128000,
  })
  assert.deepEqual(chunks.at(-1), { type: 'done', reason: 'stop' })
})

test('Responses 流里的失败事件不会变成正常结束', async () => {
  const model = createModel({
    baseUrl: 'http://relay.test/v1',
    apiKey: 'test-key',
    model: 'gpt-6.3-astra',
    protocol: 'responses',
    fetchImpl: async () =>
      sse([
        {
          type: 'response.failed',
          response: { error: { message: '模型不支持 responses' } },
        },
      ]),
  })

  await assert.rejects(
    () => collect(model),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /不支持 responses/)
      assert.ok(error.message.length > 0)
      return true
    },
  )
})

test('Responses 推理摘要增量映射为思考块', async () => {
  const body = encoder.encode(
    [
      'data: {"type":"response.reasoning_summary_text.delta","delta":"先分析"}\n\n',
      'data: {"type":"response.completed","response":{"output":[]}}\n\n',
    ].join(''),
  )
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(body)
      controller.close()
    },
  })
  const model = createModel({
    baseUrl: 'http://relay.test/v1',
    apiKey: 'test-key',
    model: 'gpt-6.3-astra',
    protocol: 'responses',
    fetchImpl: async () => new Response(stream, { status: 200 }),
  })

  const chunks = await collect(model)
  assert.deepEqual(
    chunks.filter((chunk) => chunk.type === 'thinking'),
    [{ type: 'thinking', text: '先分析' }],
  )
})

test('Responses API: 空闲超时持续出字不中断，首块前 429 自动重试', async () => {
  const slow = createModel({
    baseUrl: 'http://relay.test/v1',
    apiKey: 'test-key',
    model: 'gpt-6.3-astra',
    protocol: 'responses',
    timeoutMs: 80,
    maxRetries: 0,
    fetchImpl: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            setTimeout(() => {
              controller.enqueue(
                encoder.encode('data: {"type":"response.output_text.delta","delta":"一"}\n\n'),
              )
            }, 35)
            setTimeout(() => {
              controller.enqueue(
                encoder.encode(
                  'data: {"type":"response.output_text.delta","delta":"二"}\n\ndata: {"type":"response.completed","response":{"output":[]}}\n\n',
                ),
              )
              controller.close()
            }, 95)
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
  })
  assert.equal(textOf(await collect(slow)), '一二')

  let calls = 0
  const retrying = createModel({
    baseUrl: 'http://relay.test/v1',
    apiKey: 'test-key',
    model: 'gpt-6.3-astra',
    protocol: 'responses',
    baseRetryMs: 10,
    sleepImpl: async () => {},
    fetchImpl: async () => {
      calls += 1
      if (calls === 1) {
        return new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 })
      }
      return sse(completed('重试成功'))
    },
  })
  assert.equal(textOf(await collect(retrying)), '重试成功')
  assert.equal(calls, 2)
})

