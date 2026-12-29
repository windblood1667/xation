import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from '../contracts/chat-model/types.ts'
import { createTurn } from '../loop.ts'

function fakeModel(script: (request: ModelRequest) => ModelChunk[]): Client {
  return {
    async call() {
      return { model: 'fake', contextWindow: 8192 }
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

function fakePolicy(): Client {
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

test('loop-basic: 流式工具转发 tool.delta、进度、用量与交互审批，并在结束时同卡收尾', async () => {
  const approved: Array<Record<string, unknown>> = []
  let resolveDecision: ((decision: string) => void) | undefined
  const model = fakeModel((request) => {
    const toolMsgs = request.messages.filter((m) => m.role === 'tool')
    if (toolMsgs.length === 0) {
      return [
        { type: 'tool_call', call: { id: 'c1', name: 'live', args: {} } },
        { type: 'done', reason: 'tool_calls' },
      ]
    }
    return [
      { type: 'text', text: `完成:${toolMsgs[0]?.content ?? ''}` },
      { type: 'done', reason: 'stop' },
    ]
  })
  const tools: Client = {
    async call(method, payload) {
      if (method === 'describe') return { methods: ['list', 'call', 'stream', 'approve'] }
      if (method === 'list') return [{ name: 'live', kind: 'execute', description: 'live', parameters: {} }]
      if (method === 'approve') {
        const input = payload as Record<string, unknown>
        approved.push(input)
        resolveDecision?.(String(input['decision'] ?? 'deny'))
        return { ok: true }
      }
      throw new Error(`unexpected call ${method}`)
    },
    stream(method) {
      assert.equal(method, 'stream')
      return (async function* () {
        yield { type: 'output', text: 'out-1\n' }
        yield { type: 'progress', event: { type: 'agent', phase: 'start', id: 'a1', name: 'worker' } }
        yield { type: 'progress', event: { type: 'usage', inputTokens: 12, outputTokens: 8, contextWindow: 8192 } }
        const decisionPromise = new Promise<string>((resolve) => {
          resolveDecision = resolve
        })
        yield {
          type: 'approval',
          request: {
            id: 'sub-app-1',
            tool: 'edit',
            kind: 'edit',
            args: { path: 'a.ts' },
            reason: 'edit file',
            agent: 'worker',
          },
        }
        const decision = await decisionPromise
        yield { type: 'result', output: `final:${decision}` }
      })()
    },
    close() {},
  }

  const loop = createTurn(model, tools, fakePolicy(), fakeSession(), fakeEvents())
  const events: Array<Record<string, unknown>> = []
  for await (const event of loop.turn({ text: 'run live' }, { signal: new AbortController().signal })) {
    const record = event as Record<string, unknown>
    events.push(record)
    if (record['type'] === 'approval' && typeof record['id'] === 'string') {
      assert.deepEqual(loop.answer({ id: record['id'], value: 'allow' }), { ok: true })
    }
  }

  const delta = events.find((e) => e['type'] === 'tool.delta')
  const toolDone = events.find((e) => e['type'] === 'tool')
  const approval = events.find((e) => e['type'] === 'approval')
  const usage = events.find((e) => e['type'] === 'usage')
  assert.ok(delta !== undefined)
  assert.equal(delta['text'], 'out-1\n')
  assert.equal(toolDone?.['id'], delta['id'])
  assert.equal(toolDone?.['output'], 'final:allow')
  assert.equal(approval?.['reason'], '[worker] edit file')
  assert.deepEqual(approved, [{ id: 'sub-app-1', decision: 'allow' }])
  assert.equal(usage?.['sessionTokens'], 20)
  assert.ok(events.some((e) => e['type'] === 'agent' && e['phase'] === 'start'))
})
