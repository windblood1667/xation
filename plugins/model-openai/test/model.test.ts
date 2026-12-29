import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel } from '../model.ts'
import type { ChatMessage, ModelChunk } from '../types.ts'

const encoder = new TextEncoder()

function bytes(text: string): Uint8Array {
  return encoder.encode(text)
}

function responseFrom(chunks: readonly Uint8Array[], status = 200): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })

  return new Response(body, {
    status,
    headers: { 'content-type': 'text/event-stream' },
  })
}

function fakeFetch(chunks: readonly Uint8Array[], status = 200): typeof fetch {
  return async () => responseFrom(chunks, status)
}

const options = {
  baseUrl: 'http://example.test/v1',
  apiKey: 'test-key',
  model: 'test-model',
}

async function collect(
  model: ReturnType<typeof createModel>,
  signal = new AbortController().signal,
): Promise<ModelChunk[]> {
  const chunks: ModelChunk[] = []
  for await (const chunk of model.stream({ messages: [{ role: 'user', content: 'hi' }] }, { signal })) {
    chunks.push(chunk)
  }
  return chunks
}

function textOf(chunks: readonly ModelChunk[]): string {
  return chunks
    .filter((chunk): chunk is Extract<ModelChunk, { type: 'text' }> => chunk.type === 'text')
    .map((chunk) => chunk.text)
    .join('')
}

test('逐块产出文本并以正常结束收尾', async () => {
  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([
      bytes('data: {"choices":[{"delta":{"content":"你"}}]}\n\n'),
      bytes('data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n\n'),
    ]),
  })

  const chunks = await collect(model)

  assert.equal(textOf(chunks), '你好')
  assert.deepEqual(chunks.at(-1), { type: 'done', reason: 'stop' })
})

test('一个多字节字符被拆成两个网络包时不乱码', async () => {
  const prefix = encoder.encode('data: {"choices":[{"delta":{"content":"你')
  const source = encoder.encode('data: {"choices":[{"delta":{"content":"你好"}}]}\n\ndata: [DONE]\n\n')
  const split = prefix.byteLength + 1

  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([source.slice(0, split), source.slice(split)]),
  })

  const chunks = await collect(model)

  assert.equal(textOf(chunks), '你好')
})

test('非 200 响应给出可读错误并带状态码', async () => {
  const body = bytes(JSON.stringify({ error: { message: '密钥无效' } }))
  const model = createModel({ ...options, fetchImpl: fakeFetch([body], 401) })

  await assert.rejects(
    () => collect(model),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /401/)
      assert.match(error.message, /密钥无效/)
      assert.match(error.message, /下一步/)
      return true
    },
  )
})

test('缺少密钥时点名变量并给出下一步', async () => {
  const model = createModel({ ...options, apiKey: '', fetchImpl: fakeFetch([]) })

  await assert.rejects(
    () => collect(model),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.name, 'ModelNotConfiguredError')
      assert.match(error.message, /XATION_API_KEY/)
      assert.match(error.message, /设置/)
      return true
    },
  )
})

test('没有结束标记就断开时报告不完整', async () => {
  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([bytes('data: {"choices":[{"delta":{"content":"半"}}]}\n\n')]),
  })

  await assert.rejects(() => collect(model), /结束标记前断开/)
})

test('最后一行没有空行结尾时报告不完整', async () => {
  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([bytes('data: {"choices":[{"delta":{"content":"尾"}}]}')]),
  })

  await assert.rejects(() => collect(model), /结束标记前断开/)
})

test('CRLF 分帧的服务端也能产出内容', async () => {
  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([
      bytes('data: {"choices":[{"delta":{"content":"好"}}]}\r\n\r\ndata: [DONE]\r\n\r\n'),
    ]),
  })

  const chunks = await collect(model)

  assert.equal(textOf(chunks), '好')
})

test('流里夹带错误时抛出可读错误，而不是当成正常结束', async () => {
  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([
      bytes('data: {"choices":[{"delta":{"content":"半"}}]}\n\n'),
      bytes('data: {"error":{"message":"配额用尽"}}\n\n'),
    ]),
  })

  await assert.rejects(
    () => collect(model),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /配额用尽/)
      assert.match(error.message, /下一步/)
      return true
    },
  )
})

test('无法解析的流式数据报错，而不是静默丢弃', async () => {
  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([bytes('data: not-json\n\n')]),
  })

  await assert.rejects(() => collect(model), /无法解析/)
})

test('长度被截断时结束原因是 length', async () => {
  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([
      bytes('data: {"choices":[{"delta":{"content":"半"},"finish_reason":"length"}]}\n\n'),
    ]),
  })

  const chunks = await collect(model)

  assert.deepEqual(chunks.at(-1), { type: 'done', reason: 'length' })
})

test('取消时以 aborted 结束且不抛错', async () => {
  const controller = new AbortController()
  const waiting = new ReadableStream<Uint8Array>({
    start(streamController) {
      streamController.enqueue(bytes('data: {"choices":[{"delta":{"content":"你"}}]}\n\n'))
      controller.signal.addEventListener(
        'abort',
        () => {
          streamController.close()
        },
        { once: true },
      )
    },
  })

  const model = createModel({
    ...options,
    fetchImpl: async () => new Response(waiting, { status: 200 }),
  })

  const chunks: ModelChunk[] = []
  for await (const chunk of model.stream(
    { messages: [{ role: 'user', content: 'hi' }] },
    { signal: controller.signal },
  )) {
    chunks.push(chunk)
    if (chunk.type === 'text') controller.abort()
  }

  assert.equal(textOf(chunks), '你')
  assert.deepEqual(chunks.at(-1), { type: 'done', reason: 'aborted' })
})

test('解析工具调用，并把分片参数拼起来', async () => {
  const event = (payload: unknown): Uint8Array => bytes(`data: ${JSON.stringify(payload)}\n\n`)

  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([
      event({
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, id: 'c1', function: { name: 'read', arguments: '{"pa' } }],
            },
          },
        ],
      }),
      event({
        choices: [
          {
            delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a.txt"}' } }] },
            finish_reason: 'tool_calls',
          },
        ],
      }),
      bytes('data: [DONE]\n\n'),
    ]),
  })

  const chunks = await collect(model)
  const call = chunks.find(
    (chunk): chunk is Extract<ModelChunk, { type: 'tool_call' }> => chunk.type === 'tool_call',
  )

  assert.deepEqual(call?.call, { id: 'c1', name: 'read', args: { path: 'a.txt' } })
  assert.deepEqual(chunks.at(-1), { type: 'done', reason: 'tool_calls' })
})

test('把工具调用与结果转换成 OpenAI 线上格式', async () => {
  let captured: Record<string, unknown> = {}
  const fetchImpl: typeof fetch = async (_url, init) => {
    captured = JSON.parse(String(init?.body)) as Record<string, unknown>
    return responseFrom([bytes('data: [DONE]\n\n')])
  }
  const model = createModel({ ...options, fetchImpl })

  const messages: ChatMessage[] = [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'read', args: { path: 'a.txt' } }] },
    { role: 'tool', content: 'ok', toolCallId: 'c1', toolName: 'read' },
  ]

  for await (const _chunk of model.stream({ messages }, { signal: new AbortController().signal })) {
    // 只检查请求体，不需要处理响应
  }

  const sent = captured['messages'] as Array<Record<string, unknown>>
  assert.deepEqual(sent[1]?.['tool_calls'], [
    { id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"a.txt"}' } },
  ])
  assert.equal(sent[1]?.['toolCalls'], undefined)
  assert.equal(sent[2]?.['tool_call_id'], 'c1')
  assert.equal(sent[2]?.['toolCallId'], undefined)
})

test('思考模式要求回传 reasoning_content 时自动重试一次', async () => {
  const bodies: string[] = []
  let calls = 0
  const fetchImpl: typeof fetch = async (_url, init) => {
    bodies.push(String(init?.body))
    calls += 1
    if (calls === 1) {
      return new Response(
        JSON.stringify({ error: { message: 'The reasoning_content must be passed back to the API.' } }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      )
    }
    return responseFrom([bytes('data: [DONE]\n\n')])
  }

  const model = createModel({ ...options, fetchImpl })
  const messages: ChatMessage[] = [
    { role: 'user', content: '列出目录' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'list', args: {} }] },
    { role: 'tool', content: '["a.txt"]', toolCallId: 'c1', toolName: 'list' },
  ]

  for await (const _chunk of model.stream({ messages }, { signal: new AbortController().signal })) {
    // 只验证重试后的请求体
  }

  assert.equal(calls, 2)
  const retry = JSON.parse(bodies[1] ?? '{}') as { messages?: Array<Record<string, unknown>> }
  assert.equal(retry.messages?.[1]?.['reasoning_content'], '')
})

test('流里出现思考后，下一轮主动带上 reasoning_content', async () => {
  const bodies: string[] = []
  let calls = 0
  const fetchImpl: typeof fetch = async (_url, init) => {
    bodies.push(String(init?.body))
    calls += 1
    if (calls === 1) {
      return responseFrom([
        bytes('data: {"choices":[{"delta":{"reasoning_content":"想一想"}}]}\n\n'),
        bytes('data: [DONE]\n\n'),
      ])
    }
    return responseFrom([bytes('data: [DONE]\n\n')])
  }

  const model = createModel({ ...options, fetchImpl })
  for await (const _chunk of model.stream(
    { messages: [{ role: 'user', content: 'hi' }] },
    { signal: new AbortController().signal },
  )) {
    // 先触发一次带思考的响应
  }

  const messages: ChatMessage[] = [
    { role: 'user', content: '列出目录' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'list', args: {} }] },
    { role: 'tool', content: '["a.txt"]', toolCallId: 'c1', toolName: 'list' },
  ]
  for await (const _chunk of model.stream({ messages }, { signal: new AbortController().signal })) {
    // 检查第二轮请求体
  }

  const second = JSON.parse(bodies[1] ?? '{}') as { messages?: Array<Record<string, unknown>> }
  assert.equal(second.messages?.[1]?.['reasoning_content'], '想一想')
})

test('空闲超时：持续流式输出超过 timeoutMs 不中断，卡死则超时', async () => {
  const streamingModel = createModel({
    ...options,
    timeoutMs: 80,
    maxRetries: 0,
    fetchImpl: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            setTimeout(() => {
              controller.enqueue(bytes('data: {"choices":[{"delta":{"content":"a"}}]}\n\n'))
            }, 35)
            setTimeout(() => {
              controller.enqueue(bytes('data: {"choices":[{"delta":{"content":"b"}}]}\n\ndata: [DONE]\n\n'))
              controller.close()
            }, 95)
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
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

test('首块前遇到 503 自动重试并成功，已出字后断开不重试', async () => {
  const delays: number[] = []
  let attempts = 0
  const model = createModel({
    ...options,
    baseRetryMs: 50,
    sleepImpl: async (ms) => {
      delays.push(ms)
    },
    fetchImpl: async () => {
      attempts += 1
      if (attempts === 1) {
        return responseFrom([bytes(JSON.stringify({ error: { message: 'busy' } }))], 503)
      }
      return responseFrom([
        bytes('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'),
      ])
    },
  })
  assert.equal(textOf(await collect(model)), 'ok')
  assert.equal(attempts, 2)
  assert.deepEqual(delays, [50])

  let midCalls = 0
  const broken = createModel({
    ...options,
    sleepImpl: async () => {},
    fetchImpl: async () => {
      midCalls += 1
      return responseFrom([bytes('data: {"choices":[{"delta":{"content":"half"}}]}\n\n')])
    },
  })
  await assert.rejects(() => collect(broken), /流在结束标记前断开/)
  assert.equal(midCalls, 1)
})

