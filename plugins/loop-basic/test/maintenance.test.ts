import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from '../contracts/chat-model/types.ts'
import { createTurn } from '../loop.ts'

function model(): Client {
  return {
    async call() {
      throw new Error('not used')
    },
    stream(_method: string, payload?: unknown) {
      const request = payload as ModelRequest
      const chunks: ModelChunk[] =
        request.messages.some((message) => message.role === 'tool')
          ? [{ type: 'text', text: '工具后的回答' }, { type: 'done', reason: 'stop' }]
          : [{ type: 'text', text: '回答' }, { type: 'done', reason: 'stop' }]
      return {
        async *[Symbol.asyncIterator]() {
          for (const chunk of chunks) yield chunk
        },
      }
    },
    close() {},
  }
}

function tools(): Client {
  return {
    async call(method: string) {
      if (method === 'list') return []
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function policy(): Client {
  return {
    async call() {
      return { decision: 'allow', reason: 'ok' }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function session(): Client {
  return {
    async call(method: string) {
      if (method === 'latest' || method === 'load') return null
      if (method === 'append') return { seq: 0 }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function events(): Client {
  return {
    async call() {
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

async function runTurn(loop: ReturnType<typeof createTurn>, text: string): Promise<void> {
  for await (const _event of loop.turn({ text }, { signal: new AbortController().signal })) {
    // 只推进生成器
  }
}

test('clear: 清空当前对话并换一个新会话 id', async () => {
  const loop = createTurn(model(), tools(), policy(), session(), events())
  await runTurn(loop, '你好')
  const before = await loop.info()
  assert.ok(before.messages > 0)

  const cleared = await loop.clear()
  assert.notEqual(cleared.id, before.id)
  assert.equal(loop.history().length, 0)
  assert.equal((await loop.info()).messages, 0)
  assert.equal((await loop.info()).turns, 0)
})

test('compact: 手动压缩后返回丢弃数量并保留最近消息', async () => {
  const loop = createTurn(model(), tools(), policy(), session(), events())
  for (let index = 0; index < 8; index += 1) {
    await runTurn(loop, `第 ${index} 条`)
  }

  const before = loop.history().length
  const result = await loop.compact()
  assert.ok(result.dropped > 0)
  assert.ok(result.messages < before)
  assert.equal((await loop.info()).turns, 8)
  assert.equal(loop.history()[0]?.role, 'system')
  assert.equal(result.summarized, true)
})

test('compact: 手动压缩进行中取消不触发丢弃，也不替换原记录', async () => {
  const controller = new AbortController()
  const base = model()
  const loop = createTurn({ ...base, stream(method, payload, options) {
    if ((payload as ModelRequest).tools?.length === 0) {
      controller.abort()
      assert.ok(options?.signal?.aborted)
    }
    return base.stream(method, payload, options)
  } }, tools(), policy(), session(), events())
  for (let index = 0; index < 8; index++) await runTurn(loop, `task ${index}`)
  const before = loop.history()
  await assert.rejects(loop.compact(controller.signal), { name: 'AbortError' })
  assert.deepEqual(loop.history(), before)
})

for (const outcome of ['done', 'failed', 'interrupted'] as const) {
  test(`compact: 自动压缩在模型调用前发出开始，${outcome} 后单次收尾，不混入回答`, async () => {
    const controller = new AbortController()
    const base = model()
    const trace: string[] = []
    const loop = createTurn({ ...base, stream(method, payload, options) {
      if ((payload as ModelRequest).tools?.length === 0) {
        trace.push('model')
        if (outcome === 'failed') throw new Error('summary unavailable')
        if (outcome === 'interrupted') controller.abort()
      }
      return base.stream(method, payload, options)
    } }, tools(), policy(), session(), events())
    for (let index = 0; index < 8; index++) await runTurn(loop, `task ${index}`)
    const before = loop.history()
    const payload = { text: 'continue', autocompact: { mode: 'tokens', tokens: '1' } }
    for await (const item of loop.turn(payload, { signal: controller.signal })) {
      const event = item as { type: string; phase?: string; text?: string }
      if (event.type === 'compaction') trace.push(String(event.phase))
      if (event.type === 'text') assert.doesNotMatch(event.text ?? '', /\[compact\]/)
    }
    assert.deepEqual(trace, ['start', 'model', outcome])
    if (outcome === 'interrupted') assert.deepEqual(loop.history().slice(0, before.length), before)
    assert.ok(loop.history().every(record => !record.content.includes('[compact]')))
  })
}

test('recap: 返回模型生成的会话回顾', async () => {
  const loop = createTurn(model(), tools(), policy(), session(), events())
  await runTurn(loop, '回顾一下')
  assert.equal(await loop.recap(), '回答')
})

test('compact: 摘要失败时降级为丢弃并标记失败', async () => {
  const summaryFails: Client = {
    async call() {
      throw new Error('not used')
    },
    stream(_method: string, payload?: unknown) {
      const request = payload as ModelRequest
      if (request.messages[0]?.content.includes('会话压缩器')) {
        throw new Error('summary failed')
      }
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: 'text', text: '回答' }
          yield { type: 'done', reason: 'stop' }
        },
      }
    },
    close() {},
  }

  const loop = createTurn(summaryFails, tools(), policy(), session(), events())
  for (let index = 0; index < 8; index += 1) {
    await runTurn(loop, `第 ${index} 条`)
  }

  const result = await loop.compact()
  assert.equal(result.summarized, false)
  assert.match(loop.history()[0]?.content ?? '', /已压缩/)
})

test('rewind: 回到用户消息，创建新会话并保留摘要', async () => {
  const loop = createTurn(model(), tools(), policy(), session(), events())
  await runTurn(loop, '第一件事')
  await runTurn(loop, '第二件事')

  const history = loop.history()
  const second = history.findIndex(
    (message) => message.role === 'user' && message.content === '第二件事',
  )
  assert.ok(second > 0)
  const before = (await loop.info()).id

  const result = await loop.rewind(second, true)
  assert.equal(result.editorText, '第二件事')
  assert.ok(result.dropped > 0)
  assert.equal(result.summarized, true)
  assert.equal(result.records[0]?.role, 'user')
  assert.equal(result.records[0]?.content, '第一件事')
  assert.equal(result.records.at(-1)?.role, 'system')
  assert.notEqual((await loop.info()).id, before)
})
