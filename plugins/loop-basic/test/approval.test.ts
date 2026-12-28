import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from '../contracts/chat-model/types.ts'
import { createTurn } from '../loop.ts'

function fakeModel(): Client {
  return {
    async call() {
      return null
    },
    stream(_method: string, payload?: unknown) {
      const request = payload as ModelRequest
      const answered = request.messages.some((message) => message.role === 'tool')
      const chunks: ModelChunk[] = answered
        ? [
            { type: 'text', text: '处理完成' },
            { type: 'done', reason: 'stop' },
          ]
        : [
            {
              type: 'tool_call',
              call: {
                id: 'call-1',
                name: 'run',
                args: { command: 'echo hello' },
              },
            },
            { type: 'done', reason: 'tool_calls' },
          ]
      return {
        async *[Symbol.asyncIterator]() {
          for (const chunk of chunks) yield chunk
        },
      }
    },
    close() {},
  }
}

function fakeTools(executions: unknown[]): Client {
  return {
    async call(method: string, payload?: unknown) {
      if (method === 'list') {
        return [
          {
            name: 'run',
            kind: 'execute',
            description: '执行命令',
            parameters: {},
          },
        ]
      }
      if (method !== 'call') return null
      executions.push(payload)
      return '命令输出'
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function fakePolicy(
  decision: 'allow' | 'deny' | 'ask',
  calls: Array<{ method: string; payload: unknown }>,
): Client {
  return {
    async call(method: string, payload?: unknown) {
      calls.push({ method, payload })
      if (method === 'decide') return { decision, reason: '策略要求确认' }
      if (method === 'allowForSession') return true
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function stub(): Client {
  return {
    async call() {
      return null
    },
    async *stream() {
      yield null
    },
    close() {},
  }
}

async function runTurn(
  decision: 'allow' | 'deny' | 'ask',
  answer?: string,
): Promise<{
  events: Array<Record<string, unknown>>
  executions: unknown[]
  policyCalls: Array<{ method: string; payload: unknown }>
}> {
  const executions: unknown[] = []
  const policyCalls: Array<{ method: string; payload: unknown }> = []
  const loop = createTurn(
    fakeModel(),
    fakeTools(executions),
    fakePolicy(decision, policyCalls),
    stub(),
    stub(),
  )
  const iterator = loop.turn(
    { text: '帮我运行命令', language: 'zh-CN' },
    { signal: new AbortController().signal },
  )[Symbol.asyncIterator]()
  const events: Array<Record<string, unknown>> = []

  for (;;) {
    const next = await iterator.next()
    if (next.done === true) break
    const event = next.value as Record<string, unknown>
    events.push(event)
    if (event['type'] === 'approval' && answer !== undefined) {
      await loop.answer({ id: String(event['id']), value: answer })
    }
  }

  return { events, executions, policyCalls }
}

test('命令审批：允许本次才执行，并把用户上下文交给策略', async () => {
  const result = await runTurn('ask', 'allow')

  assert.equal(result.events.filter((event) => event['type'] === 'approval').length, 1)
  assert.deepEqual(result.executions, [
    { name: 'run', args: { command: 'echo hello' } },
  ])
  assert.ok(
    result.policyCalls.some(
      (call) =>
        call.method === 'allowForSession' &&
        (call.payload as { name?: unknown }).name === 'run',
    ) === false,
  )

  const decide = result.policyCalls.find((call) => call.method === 'decide')
  assert.match(String((decide?.payload as { context?: unknown }).context), /帮我运行命令/)
})

test('命令审批：拒绝时不会执行命令', async () => {
  const result = await runTurn('ask', 'deny')

  assert.deepEqual(result.executions, [])
  const tool = result.events.find((event) => event['type'] === 'tool')
  assert.match(String(tool?.['output']), /已拒绝/)
})

test('命令审批：本会话允许会记录本次调用的精确参数', async () => {
  const result = await runTurn('ask', 'allow-session')

  assert.deepEqual(result.executions, [
    { name: 'run', args: { command: 'echo hello' } },
  ])
  const allow = result.policyCalls.find((call) => call.method === 'allowForSession')
  assert.equal((allow?.payload as { kind?: unknown }).kind, 'execute')
  assert.notEqual((allow?.payload as { args?: unknown }).args, undefined)
  assert.match(
    String((allow?.payload as { scope?: unknown }).scope),
    /.+/,
  )
})

test('命令审批：策略直接放行时不弹审批', async () => {
  const result = await runTurn('allow')

  assert.equal(result.events.filter((event) => event['type'] === 'approval').length, 0)
  assert.deepEqual(result.executions, [
    { name: 'run', args: { command: 'echo hello' } },
  ])
})
