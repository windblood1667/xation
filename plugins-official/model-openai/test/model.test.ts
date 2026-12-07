import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel } from '../model.ts'
import type { ModelChunk } from '../types.ts'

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
  const source = encoder.encode('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n')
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

test('没有结束标记就断开时按正常结束处理', async () => {
  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([bytes('data: {"choices":[{"delta":{"content":"半"}}]}\n\n')]),
  })

  const chunks = await collect(model)

  assert.equal(textOf(chunks), '半')
  assert.deepEqual(chunks.at(-1), { type: 'done', reason: 'stop' })
})

test('最后一行没有空行结尾时仍然产出内容', async () => {
  const model = createModel({
    ...options,
    fetchImpl: fakeFetch([bytes('data: {"choices":[{"delta":{"content":"尾"}}]}')]),
  })

  const chunks = await collect(model)

  assert.equal(textOf(chunks), '尾')
  assert.deepEqual(chunks.at(-1), { type: 'done', reason: 'stop' })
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
