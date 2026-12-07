import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createOpenAIModel, type ModelChunk } from '../src/index.ts'

const encoder = new TextEncoder()

function bytes(...parts: string[]): Uint8Array {
  const joined = parts.join('')
  return encoder.encode(joined)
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
  model: ReturnType<typeof createOpenAIModel>,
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
  const model = createOpenAIModel({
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
  const source = encoder.encode('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n')
  const split = 46
  const model = createOpenAIModel({
    ...options,
    fetchImpl: fakeFetch([source.slice(0, split), source.slice(split)]),
  })

  const chunks = await collect(model)

  assert.equal(textOf(chunks), '你好')
})

test('非 200 响应给出可读错误并带状态码', async () => {
  const body = encoder.encode(JSON.stringify({ error: { message: '密钥无效' } }))
  const model = createOpenAIModel({ ...options, fetchImpl: fakeFetch([body], 401) })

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
  const model = createOpenAIModel({ ...options, apiKey: '', fetchImpl: fakeFetch([]) })

  await assert.rejects(
    () => collect(model),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.name, 'ModelNotConfiguredError')
      assert.match(error.message, /PLUGAGENT_API_KEY/)
      assert.match(error.message, /设置/)
      return true
    },
  )
})

test('没有结束标记就断开时按正常结束处理', async () => {
  const model = createOpenAIModel({
    ...options,
    fetchImpl: fakeFetch([bytes('data: {"choices":[{"delta":{"content":"半"}}]}\n\n')]),
  })

  const chunks = await collect(model)

  assert.equal(textOf(chunks), '半')
  assert.deepEqual(chunks.at(-1), { type: 'done', reason: 'stop' })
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

  const model = createOpenAIModel({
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
