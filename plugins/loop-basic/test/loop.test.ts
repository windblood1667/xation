import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Client } from '../../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from '../contracts/chat-model/types.ts'
import { SAMPLE_IMAGE } from '../contracts/chat-model/testkit.ts'
import { createTurn } from '../loop.ts'

function fakeModel(script: (request: ModelRequest) => ModelChunk[]): Client {
  return {
    async call() {
      throw new Error('not used')
    },
    stream(_method: string, payload?: unknown) {
      const chunks = script(payload as ModelRequest)
      return {
        async *[Symbol.asyncIterator]() {
          for (const chunk of chunks) yield chunk
        },
      }
    },
    close() {},
  }
}

function fakeEvents(): Client {
  return {
    async call() {
      return { delivered: 1 }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function fakeSession(): Client {
  return {
    async call(method: string) {
      if (method === 'latest') return null
      if (method === 'load') return null
      if (method === 'append') return { seq: 0 }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function fakePolicy(decision: 'allow' | 'deny' | 'ask'): Client {
  return {
    async call() {
      return { decision, reason: `策略说 ${decision}` }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function fakeTools(executions: unknown[], output = 'FILE'): Client {
  return {
    async call(method: string, payload?: unknown) {
      if (method === 'list') {
        return [
          { name: 'read', kind: 'read', description: '读', parameters: {} },
          { name: 'write', kind: 'edit', description: '写', parameters: {} },
        ]
      }
      if (method !== 'call') return null
      executions.push(payload)
      return output
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

async function collect(iterator: AsyncIterable<unknown>): Promise<unknown[]> {
  const events: unknown[] = []
  for await (const event of iterator) events.push(event)
  return events
}

test('模型调用工具后，结果被喂回去继续生成', async () => {
  const executions: unknown[] = []
  const model = fakeModel((request) => {
    const toolMessages = request.messages.filter((message) => message.role === 'tool')
    if (toolMessages.length === 0) {
      return [
        { type: 'tool_call', call: { id: 'c1', name: 'read', args: { path: 'a.txt' } } },
        { type: 'done', reason: 'tool_calls' },
      ]
    }
    return [
      { type: 'text', text: '内容是：FILE' },
      { type: 'done', reason: 'stop' },
    ]
  })

  const turn = createTurn(model, fakeTools(executions), fakePolicy('allow'), fakeSession(), fakeEvents()).turn
  const events = await collect(turn({ text: '读 a.txt' }, { signal: new AbortController().signal }))

  assert.deepEqual(executions, [{ name: 'read', args: { path: 'a.txt' } }])
  assert.ok(events.some((event) => (event as { type?: string }).type === 'tool'))
  assert.ok(
    events.some((event) => (event as { type?: string; text?: string }).text === '内容是：FILE'),
  )
})

test('工具调用超过原固定轮次后仍继续执行，直到模型自然结束', async () => {
  const executions: unknown[] = []
  let modelCalls = 0
  const model = fakeModel((request) => {
    modelCalls += 1
    const toolMessages = request.messages.filter((message) => message.role === 'tool')
    if (toolMessages.length < 12) {
      return [
        {
          type: 'tool_call',
          call: {
            id: `c${toolMessages.length + 1}`,
            name: 'read',
            args: { path: `f${toolMessages.length}.txt` },
          },
        },
        { type: 'done', reason: 'tool_calls' },
      ]
    }
    return [
      { type: 'text', text: `完成 ${toolMessages.length} 次工具调用` },
      { type: 'done', reason: 'stop' },
    ]
  })

  const turn = createTurn(
    model,
    fakeTools(executions),
    fakePolicy('allow'),
    fakeSession(),
    fakeEvents(),
  ).turn
  const events = await collect(turn({ text: '连续读取' }, { signal: new AbortController().signal }))

  assert.equal(executions.length, 12)
  assert.equal(modelCalls, 13)
  assert.ok(
    events.some(
      (event) =>
        (event as { type?: string; text?: string }).text === '完成 12 次工具调用',
    ),
  )
})

test('没有修改权限时，写工具不会被真的执行', async () => {
  const executions: unknown[] = []
  const model = fakeModel((request) => {
    const toolMessages = request.messages.filter((message) => message.role === 'tool')
    if (toolMessages.length > 0) return [{ type: 'text', text: '好' }, { type: 'done', reason: 'stop' }]
    return [
      { type: 'tool_call', call: { id: 'c1', name: 'write', args: { path: 'x.txt', content: 'hi' } } },
      { type: 'done', reason: 'tool_calls' },
    ]
  })

  const turn = createTurn(model, fakeTools(executions), fakePolicy('deny'), fakeSession(), fakeEvents()).turn
  const events = await collect(
    turn(
      { text: '写文件', language: 'zh-CN' },
      { signal: new AbortController().signal },
    ),
  )

  assert.deepEqual(executions, [])
  const denied = events.find(
    (event) => (event as { type?: string }).type === 'tool',
  ) as { output?: string }
  assert.match(String(denied.output), /拒绝/)
})

test('允许修改时，写工具被真的执行', async () => {
  const executions: unknown[] = []
  const model = fakeModel((request) => {
    const toolMessages = request.messages.filter((message) => message.role === 'tool')
    if (toolMessages.length > 0) return [{ type: 'text', text: '好' }, { type: 'done', reason: 'stop' }]
    return [
      { type: 'tool_call', call: { id: 'c1', name: 'write', args: { path: 'x.txt', content: 'hi' } } },
      { type: 'done', reason: 'tool_calls' },
    ]
  })

  const turn = createTurn(model, fakeTools(executions), fakePolicy('allow'), fakeSession(), fakeEvents()).turn
  await collect(turn({ text: '写文件' }, { signal: new AbortController().signal }))

  assert.deepEqual(executions, [{ name: 'write', args: { path: 'x.txt', content: 'hi' } }])
})

test('图片附件进入模型请求和会话记录，坏 base64 被拒绝', async () => {
  const seen: ModelRequest[] = []
  const records: unknown[] = []
  const model: Client = {
    async call() {
      throw new Error('not used')
    },
    stream(_method: string, payload?: unknown) {
      seen.push(payload as ModelRequest)
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: 'text', text: '看到了' } as const
          yield { type: 'done', reason: 'stop' } as const
        },
      }
    },
    close() {},
  }
  const session: Client = {
    async call(method: string, payload?: unknown) {
      if (method === 'append') {
        records.push((payload as { record?: unknown }).record)
        return { seq: records.length - 1 }
      }
      if (method === 'latest' || method === 'load' || method === 'describe') return null
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  const loop = createTurn(model, fakeTools([]), fakePolicy('allow'), session, fakeEvents())

  await collect(
    loop.turn(
      { text: '看这张图', images: [SAMPLE_IMAGE] },
      { signal: new AbortController().signal },
    ),
  )

  assert.deepEqual(seen[0]?.messages.at(-1)?.images, [SAMPLE_IMAGE])
  assert.deepEqual(
    (records.find((record) => (record as { role?: string }).role === 'user') as { images?: unknown })
      ?.images,
    [SAMPLE_IMAGE],
  )

  await assert.rejects(
    () =>
      collect(
        loop.turn(
          {
            text: '坏图',
            images: [{ mimeType: 'image/png', data: 'not-base64', name: 'bad.png' }],
          },
          { signal: new AbortController().signal },
        ),
      ),
    /合法 base64/,
  )
})

test('用量被转发并累计，effort 透传给模型', async () => {  const seen: ModelRequest[] = []
  const model = fakeModel((request) => {
    seen.push(request)
    return [
      { type: 'text', text: '好' },
      { type: 'usage', inputTokens: 10, outputTokens: 4, contextWindow: 1000 },
      { type: 'done', reason: 'stop' },
    ]
  })

  const turn = createTurn(model, fakeTools([]), fakePolicy('allow'), fakeSession(), fakeEvents()).turn
  const first = await collect(
    turn({ text: '一', effort: 'high' }, { signal: new AbortController().signal }),
  )
  const second = await collect(turn({ text: '二' }, { signal: new AbortController().signal }))

  assert.equal(seen[0]?.effort, 'high')
  assert.equal(seen[1]?.effort, undefined)
  assert.deepEqual(
    first.find((event) => (event as { type?: string }).type === 'usage'),
    {
      type: 'usage',
      inputTokens: 10,
      outputTokens: 4,
      contextWindow: 1000,
      sessionTokens: 14,
    },
  )
  assert.equal(
    (second.find((event) => (event as { type?: string }).type === 'usage') as { sessionTokens?: number })
      .sessionTokens,
    28,
  )
})

test('turn: 助手记录保存真实用量和本轮 Worked 收尾', async () => {
  const appended: Array<Record<string, unknown>> = []
  const session: Client = {
    async call(method: string, payload?: unknown) {
      if (method === 'append') {
        appended.push((payload as { record: Record<string, unknown> }).record)
        return { seq: appended.length - 1 }
      }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  const model = fakeModel(() => [
    { type: 'text', text: '好' },
    { type: 'usage', inputTokens: 10, outputTokens: 4, contextWindow: 1000 },
    { type: 'done', reason: 'stop' },
  ])
  const loop = createTurn(model, fakeTools([]), fakePolicy('allow'), session, fakeEvents())

  const events = await collect(loop.turn({ text: '一' }, { signal: new AbortController().signal }))
  const assistant = appended.find((record) => record['role'] === 'assistant')
  assert.ok(assistant)
  assert.deepEqual(assistant['usage'], { inputTokens: 10, outputTokens: 4, contextWindow: 1000 })
  const worked = assistant['worked'] as { durationMs?: unknown; tokens?: unknown } | undefined
  assert.equal(worked?.tokens, 4)
  assert.equal(typeof worked?.durationMs, 'number')
  assert.ok((worked?.durationMs as number) >= 0)

  const event = events.find(
    (entry) => (entry as { type?: string }).type === 'worked',
  ) as { durationMs?: number; tokens?: number } | undefined
  assert.equal(event?.tokens, 4)
  assert.equal(event?.durationMs, worked?.durationMs)
})

test('turn: 模型尚未输出就中断时产生 interrupted 收尾事件', async () => {
  const controller = new AbortController()
  const model: Client = {
    async call() {
      return null
    },
    stream() {
      controller.abort()
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: 'done', reason: 'aborted' } as const
        },
      }
    },
    close() {},
  }
  const loop = createTurn(
    model,
    fakeTools([]),
    fakePolicy('allow'),
    fakeSession(),
    fakeEvents(),
  )

  const events = await collect(
    loop.turn({ text: '马上取消' }, { signal: controller.signal }),
  )
  const interrupted = events.find(
    (entry) => (entry as { type?: string }).type === 'interrupted',
  ) as { durationMs?: number; tokens?: number } | undefined

  assert.ok(interrupted)
  assert.equal(interrupted.tokens, 0)
  assert.ok((interrupted.durationMs ?? -1) >= 0)
  assert.ok(!events.some((entry) => (entry as { type?: string }).type === 'worked'))
})

test('turn: 多步调用的用量逐条保存，Worked token 汇总整轮输出', async () => {
  const appended: Array<Record<string, unknown>> = []
  const seen: ModelRequest[] = []
  const session: Client = {
    async call(method: string, payload?: unknown) {
      if (method === 'append') {
        appended.push((payload as { record: Record<string, unknown> }).record)
        return { seq: appended.length - 1 }
      }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  const model = fakeModel((request) => {
    seen.push(request)
    if (request.messages.some((message) => message.role === 'tool')) {
      return [
        { type: 'text', text: '最终回答' },
        { type: 'usage', inputTokens: 20, outputTokens: 7, contextWindow: 2000 },
        { type: 'done', reason: 'stop' },
      ]
    }
    return [
      { type: 'tool_call', call: { id: 'c1', name: 'read', args: { path: 'a' } } },
      { type: 'usage', inputTokens: 10, outputTokens: 5, contextWindow: 1000 },
      { type: 'done', reason: 'tool_calls' },
    ]
  })
  const loop = createTurn(model, fakeTools([]), fakePolicy('allow'), session, fakeEvents())

  const events = await collect(
    loop.turn({ text: '读文件' }, { signal: new AbortController().signal }),
  )
  const assistants = appended.filter((record) => record['role'] === 'assistant')
  assert.deepEqual(
    assistants.map((record) => record['usage']),
    [
      { inputTokens: 10, outputTokens: 5, contextWindow: 1000 },
      { inputTokens: 20, outputTokens: 7, contextWindow: 2000 },
    ],
  )
  assert.equal(assistants[0]?.['worked'], undefined)
  assert.equal(
    (assistants[1]?.['worked'] as { tokens?: unknown } | undefined)?.tokens,
    12,
  )
  assert.equal(
    (events.find(
      (entry) => (entry as { type?: string }).type === 'worked',
    ) as { tokens?: number } | undefined)?.tokens,
    12,
  )
  for (const request of seen) {
    for (const message of request.messages) {
      assert.equal(Object.hasOwn(message, 'usage'), false)
      assert.equal(Object.hasOwn(message, 'worked'), false)
    }
  }
})

test('usage 与 tool 事件带会话和模型，供日历聚合', async () => {
  const published: Array<{ topic?: unknown; payload?: unknown }> = []
  const events: Client = {
    async call(method, payload) {
      if (method === 'publish') published.push(payload as { topic?: unknown; payload?: unknown })
      return { delivered: 1 }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  let step = 0
  const model: Client = {
    async call(method) {
      if (method === 'describe') return { model: 'test-model', contextWindow: 1000 }
      return null
    },
    stream() {
      step += 1
      const chunks: ModelChunk[] =
        step === 1
          ? [
              { type: 'tool_call', call: { id: 'c1', name: 'read', args: { path: 'a' } } },
              { type: 'usage', inputTokens: 10, outputTokens: 5, contextWindow: 1000 },
              { type: 'done', reason: 'tool_calls' },
            ]
          : [
              { type: 'text', text: '完成' },
              { type: 'usage', inputTokens: 10, outputTokens: 5, contextWindow: 1000 },
              { type: 'done', reason: 'stop' },
            ]
      return {
        async *[Symbol.asyncIterator]() {
          for (const chunk of chunks) yield chunk
        },
      }
    },
    close() {},
  }
  const turn = createTurn(model, fakeTools([]), fakePolicy('allow'), fakeSession(), events).turn
  await collect(turn({ text: '做点事' }, { signal: new AbortController().signal }))

  const usage = published.filter((entry) => entry.topic === 'usage')
  assert.equal(usage.length, 2)
  const payload = usage[0]?.payload as {
    sessionId?: unknown
    model?: unknown
    inputTokens?: unknown
    outputTokens?: unknown
  }
  assert.equal(payload.model, 'test-model')
  assert.equal(typeof payload.sessionId, 'string')
  assert.notEqual(payload.sessionId, '')
  assert.equal(payload.inputTokens, 10)
  assert.equal(payload.outputTokens, 5)

  const toolAfter = published.find((entry) => entry.topic === 'tool.after')
  const toolPayload = toolAfter?.payload as
    | { sessionId?: unknown; model?: unknown }
    | undefined
  assert.equal(toolPayload?.model, 'test-model')
  assert.equal(toolPayload?.sessionId, payload.sessionId)
})

test('纠偏消息排在同轮所有工具结果之后，不会拆散 tool_calls 配对', async () => {
  const requests: ModelRequest[] = []
  const model = fakeModel((request) => {
    requests.push(request)
    if (request.messages.some((message) => message.role === 'tool')) {
      return [
        { type: 'text', text: '按新的要求完成' },
        { type: 'done', reason: 'stop' },
      ]
    }
    return [
      {
        type: 'tool_call',
        call: { id: 'c1', name: 'read', args: { path: 'a.txt' } },
      },
      {
        type: 'tool_call',
        call: { id: 'c2', name: 'read', args: { path: 'b.txt' } },
      },
      { type: 'done', reason: 'tool_calls' },
    ]
  })
  let loop: ReturnType<typeof createTurn>
  const tools: Client = {
    async call(method: string) {
      if (method === 'list') {
        return [{ name: 'read', kind: 'read', description: '读', parameters: {} }]
      }
      if (method === 'call') {
        loop.steer({ text: '改主意了' })
        return 'FILE'
      }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  loop = createTurn(model, tools, fakePolicy('allow'), fakeSession(), fakeEvents())
  await collect(loop.turn({ text: '读两个文件' }, { signal: new AbortController().signal }))

  const second = requests[1]
  assert.ok(second)
  const roles = second.messages.map((message) => message.role)
  const assistantIndex = roles.lastIndexOf('assistant')
  assert.ok(assistantIndex >= 0)
  assert.deepEqual(roles.slice(assistantIndex + 1, assistantIndex + 4), ['tool', 'tool', 'user'])
  const toolIds = second.messages
    .slice(assistantIndex + 1, assistantIndex + 3)
    .map((message) => message.toolCallId)
  assert.deepEqual(toolIds, ['c1', 'c2'])
})

test('工具执行中途取消时补齐未完成工具结果，重启后请求仍然合法', async () => {
  const appended: Array<Record<string, unknown>> = []
  const session: Client = {
    async call(method: string, payload?: unknown) {
      if (method === 'append') {
        appended.push((payload as { record: Record<string, unknown> }).record)
        return { seq: appended.length - 1 }
      }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  const controller = new AbortController()
  const model = fakeModel(() => [
    {
      type: 'tool_call',
      call: { id: 'c1', name: 'read', args: { path: 'a.txt' } },
    },
    {
      type: 'tool_call',
      call: { id: 'c2', name: 'read', args: { path: 'b.txt' } },
    },
    { type: 'done', reason: 'tool_calls' },
  ])
  const tools: Client = {
    async call(method: string) {
      if (method === 'list') {
        return [{ name: 'read', kind: 'read', description: '读', parameters: {} }]
      }
      if (method === 'call') controller.abort()
      return 'FILE'
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  const loop = createTurn(model, tools, fakePolicy('allow'), session, fakeEvents())
  await collect(loop.turn({ text: '读两个文件' }, { signal: controller.signal }))

  const assistant = appended.find((record) => record['role'] === 'assistant')
  assert.ok(assistant)
  const assistantIndex = appended.indexOf(assistant)
  const results = appended.slice(assistantIndex + 1)
  assert.deepEqual(
    results.map((record) => [record['role'], record['toolCallId']]),
    [
      ['tool', 'c1'],
      ['tool', 'c2'],
    ],
  )
})

test('恢复含旧版纠偏穿插的会话时，发请求前自动补齐并清理 tool_calls 配对', async () => {
  const legacy: Array<Record<string, unknown>> = [
    { role: 'user', content: '读文件', at: 1 },
    {
      role: 'assistant',
      content: '',
      toolCalls: [
        { id: 'c1', name: 'read', args: { path: 'a' } },
        { id: 'c2', name: 'read', args: { path: 'b' } },
      ],
      at: 2,
    },
    { role: 'tool', content: 'A', toolCallId: 'c1', toolName: 'read', at: 3 },
    { role: 'user', content: '[执行中纠偏] 改主意', at: 4 },
    { role: 'tool', content: 'B', toolCallId: 'c2', toolName: 'read', at: 5 },
  ]
  const session: Client = {
    async call(method: string) {
      if (method === 'load') return { id: 's-legacy', records: legacy }
      if (method === 'append') return { seq: 0 }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  const requests: ModelRequest[] = []
  const model = fakeModel((request) => {
    requests.push(request)
    return [
      { type: 'text', text: '继续' },
      { type: 'done', reason: 'stop' },
    ]
  })
  const previous = process.env['XATION_RESUME']
  process.env['XATION_RESUME'] = 's-legacy'
  try {
    const loop = createTurn(model, fakeTools([]), fakePolicy('allow'), session, fakeEvents())
    await collect(loop.turn({ text: '继续' }, { signal: new AbortController().signal }))
  } finally {
    if (previous === undefined) delete process.env['XATION_RESUME']
    else process.env['XATION_RESUME'] = previous
  }

  const request = requests[0]
  assert.ok(request)
  const roles = request.messages.map((message) => message.role)
  const assistantAt = roles.indexOf('assistant')
  assert.deepEqual(
    roles.slice(assistantAt, assistantAt + 4),
    ['assistant', 'tool', 'tool', 'user'],
  )
  const toolIds = request.messages
    .slice(assistantAt + 1, assistantAt + 3)
    .map((message) => message.toolCallId)
  assert.deepEqual(toolIds, ['c1', 'c2'])
})
