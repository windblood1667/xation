import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Client } from '../../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from '../contracts/chat-model/types.ts'
import type { ToolDescriptor } from '../contracts/tool/types.ts'
import { createTurn } from '../loop.ts'

const TOOL_LIST: readonly ToolDescriptor[] = [
  { name: 'read', kind: 'read', description: '读取文件', parameters: {} },
  { name: 'edit', kind: 'edit', description: '修改文件', parameters: {} },
]

function fakeEvents(): Client {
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

function fakeSession(): Client {
  return {
    async call(method: string) {
      if (method === 'latest' || method === 'load') return null
      return { seq: 0 }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function allowPolicy(): Client {
  return {
    async call(method: string) {
      return method === 'decide'
        ? { decision: 'allow', reason: 'ok' }
        : { ok: true }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function fakeTools(): Client {
  return {
    async call(method: string, payload?: unknown) {
      if (method === 'list') return TOOL_LIST
      if (method === 'call') {
        const call = payload as { name?: string; args?: { path?: string } }
        return `${call.name}:${call.args?.path ?? ''}`
      }
      return ''
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function model(
  stream: (
    request: ModelRequest,
    signal: AbortSignal,
  ) => AsyncIterable<ModelChunk>,
): Client {
  return {
    async call() {
      throw new Error('not used')
    },
    stream(_method: string, payload?: unknown, options?: { signal?: AbortSignal }) {
      return stream(
        payload as ModelRequest,
        options?.signal ?? new AbortController().signal,
      )
    },
    close() {},
  }
}

async function collect(iterator: AsyncIterable<unknown>): Promise<unknown[]> {
  const events: unknown[] = []
  for await (const event of iterator) events.push(event)
  return events
}

function mainRequest(request: ModelRequest): boolean {
  return request.tools?.some((tool) => tool.name === 'agent') === true
}

async function* chunks(...items: ModelChunk[]): AsyncGenerator<ModelChunk> {
  for (const item of items) yield item
}

test('工具子代理：独立上下文可以调用工作区工具并返回结果', async () => {
  const seen: ModelRequest[] = []
  const fake = model((request) => {
    seen.push(request)
    if (mainRequest(request)) {
      const last = request.messages.at(-1)
      if (last?.role === 'tool') {
        return chunks(
          { type: 'text', text: `主代理收到：${last.content}` },
          { type: 'done', reason: 'stop' },
        )
      }
      return chunks(
        {
          type: 'tool_call',
          call: { id: 'a1', name: 'agent', args: { task: '检查 a.txt' } },
        },
        { type: 'done', reason: 'tool_calls' },
      )
    }

    const last = request.messages.at(-1)
    if (last?.role === 'tool') {
      return chunks(
        { type: 'text', text: `子代理读到：${last.content}` },
        { type: 'done', reason: 'stop' },
      )
    }
    return chunks(
      {
        type: 'tool_call',
        call: { id: 'r1', name: 'read', args: { path: 'a.txt' } },
      },
      { type: 'done', reason: 'tool_calls' },
    )
  })

  const loop = createTurn(fake, fakeTools(), allowPolicy(), fakeSession(), fakeEvents())
  const events = await collect(
    loop.turn({ text: '委托检查' }, { signal: new AbortController().signal }),
  )

  const subRequest = seen.find((request) => !mainRequest(request))
  assert.ok(subRequest?.tools?.some((tool) => tool.name === 'read'))
  assert.ok(!subRequest?.tools?.some((tool) => tool.name === 'agent'))
  assert.ok(
    events.some(
      (event) =>
        (event as { type?: string; phase?: string }).type === 'agent' &&
        (event as { phase?: string }).phase === 'tool',
    ),
  )
  assert.ok(
    events.some((event) =>
      (event as { text?: string }).text?.includes('主代理收到：子代理读到：read:a.txt'),
    ),
  )
})

test('子代理超过原固定轮次后仍继续执行，直到自然结束', async () => {
  const fake = model((request) => {
    if (mainRequest(request)) {
      const last = request.messages.at(-1)
      if (last?.role === 'tool') {
        return chunks(
          { type: 'text', text: `主代理收到：${last.content}` },
          { type: 'done', reason: 'stop' },
        )
      }
      return chunks(
        {
          type: 'tool_call',
          call: { id: 'a1', name: 'agent', args: { task: '连续读取' } },
        },
        { type: 'done', reason: 'tool_calls' },
      )
    }

    const toolMessages = request.messages.filter((message) => message.role === 'tool')
    if (toolMessages.length < 8) {
      return chunks(
        {
          type: 'tool_call',
          call: {
            id: `s${toolMessages.length + 1}`,
            name: 'read',
            args: { path: `f${toolMessages.length}.txt` },
          },
        },
        { type: 'done', reason: 'tool_calls' },
      )
    }
    return chunks(
      { type: 'text', text: '子代理连续读取完成' },
      { type: 'done', reason: 'stop' },
    )
  })

  const loop = createTurn(fake, fakeTools(), allowPolicy(), fakeSession(), fakeEvents())
  const events = await collect(
    loop.turn({ text: '委托连续读取' }, { signal: new AbortController().signal }),
  )

  const subagentTools = events.filter(
    (event) =>
      (event as { type?: string; phase?: string }).type === 'agent' &&
      (event as { phase?: string }).phase === 'tool',
  )
  assert.equal(subagentTools.length, 8)
  assert.ok(
    events.some((event) =>
      (event as { text?: string }).text?.includes('主代理收到：子代理连续读取完成'),
    ),
  )
})

test('并行子代理：tasks 会同时启动并合并结果', async () => {
  let started = 0
  let release: () => void = () => {}
  const bothStarted = new Promise<void>((resolve) => {
    release = resolve
  })

  const fake = model((request, signal) => {
    if (mainRequest(request)) {
      const last = request.messages.at(-1)
      if (last?.role === 'tool') {
        return chunks(
          { type: 'text', text: last.content },
          { type: 'done', reason: 'stop' },
        )
      }
      return chunks(
        {
          type: 'tool_call',
          call: { id: 'a1', name: 'agent', args: { tasks: ['任务 A', '任务 B'] } },
        },
        { type: 'done', reason: 'tool_calls' },
      )
    }

    const task = String(request.messages.find((message) => message.role === 'user')?.content)
    return (async function* () {
      started += 1
      if (started === 2) release()
      const timeout = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('子代理没有并行启动')), 1000)
      })
      await Promise.race([bothStarted, timeout])
      if (signal.aborted) {
        yield { type: 'done', reason: 'aborted' } as const
        return
      }
      yield { type: 'text', text: `${task} 完成` } as const
      yield { type: 'done', reason: 'stop' } as const
    })()
  })

  const loop = createTurn(fake, fakeTools(), allowPolicy(), fakeSession(), fakeEvents())
  const events = await collect(
    loop.turn({ text: '并行处理' }, { signal: new AbortController().signal }),
  )

  const starts = events.filter(
    (event) =>
      (event as { type?: string; phase?: string }).type === 'agent' &&
      (event as { phase?: string }).phase === 'start',
  )
  assert.equal(starts.length, 2)
  const tool = events.find((event) => (event as { type?: string }).type === 'tool') as {
    output?: string
  }
  assert.match(tool.output ?? '', /任务 A 完成/)
  assert.match(tool.output ?? '', /任务 B 完成/)
})

test('命名子代理：读取项目角色定义并限制工具', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-agent-'))
  const skills = mkdtempSync(join(tmpdir(), 'xation-agent-skills-'))
  writeFileSync(
    join(dir, 'reviewer.md'),
    '---\nname: reviewer\ndescription: 代码审查\ntools: read\n---\n\n你是严格的代码审查员。\n',
    'utf8',
  )
  process.env['XATION_AGENT_DIRS'] = dir
  process.env['XATION_SKILL_DIRS'] = skills

  try {
    const seen: ModelRequest[] = []
    const fake = model((request) => {
      seen.push(request)
      if (mainRequest(request)) {
        if (request.messages.at(-1)?.role === 'tool') {
          return chunks(
            { type: 'text', text: '审查完成' },
            { type: 'done', reason: 'stop' },
          )
        }
        return chunks(
          {
            type: 'tool_call',
            call: {
              id: 'a1',
              name: 'agent',
              args: { task: '审查代码', name: 'reviewer' },
            },
          },
          { type: 'done', reason: 'tool_calls' },
        )
      }
      return chunks(
        { type: 'text', text: '没有发现问题' },
        { type: 'done', reason: 'stop' },
      )
    })

    const loop = createTurn(fake, fakeTools(), allowPolicy(), fakeSession(), fakeEvents())
    await collect(
      loop.turn({ text: '审查' }, { signal: new AbortController().signal }),
    )

    const subRequest = seen.find((request) => !mainRequest(request))
    assert.match(String(subRequest?.messages[0]?.content), /严格的代码审查员/)
    assert.deepEqual(
      subRequest?.tools?.map((tool) => tool.name),
      ['read'],
    )
    assert.ok(
      seen[0]?.tools
        ?.find((tool) => tool.name === 'agent')
        ?.description.includes('reviewer'),
    )
  } finally {
    delete process.env['XATION_AGENT_DIRS']
    delete process.env['XATION_SKILL_DIRS']
    rmSync(dir, { recursive: true, force: true })
    rmSync(skills, { recursive: true, force: true })
  }
})

test('子代理可以单独取消，主循环继续收尾', async () => {
  const fake = model((request, signal) => {
    if (mainRequest(request)) {
      if (request.messages.at(-1)?.role === 'tool') {
        return chunks(
          { type: 'text', text: '主代理收到取消结果' },
          { type: 'done', reason: 'stop' },
        )
      }
      return chunks(
        {
          type: 'tool_call',
          call: { id: 'a1', name: 'agent', args: { task: '慢任务' } },
        },
        { type: 'done', reason: 'tool_calls' },
      )
    }

    return (async function* () {
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve()
        else signal.addEventListener('abort', () => resolve(), { once: true })
      })
      yield { type: 'done', reason: 'aborted' } as const
    })()
  })

  const loop = createTurn(fake, fakeTools(), allowPolicy(), fakeSession(), fakeEvents())
  const events: unknown[] = []
  let cancelledId = ''

  for await (const event of loop.turn(
    { text: '启动并取消' },
    { signal: new AbortController().signal },
  )) {
    events.push(event)
    const chunk = event as { type?: string; phase?: string; id?: string }
    if (chunk.type === 'agent' && chunk.phase === 'start' && chunk.id !== undefined) {
      cancelledId = chunk.id
      assert.deepEqual(loop.cancelAgent({ id: chunk.id }), { cancelled: 1 })
    }
  }

  const end = events.find(
    (event) =>
      (event as { type?: string; phase?: string }).type === 'agent' &&
      (event as { phase?: string }).phase === 'end',
  ) as { status?: string } | undefined
  assert.equal(end?.status, 'cancelled')
  assert.equal(loop.agents().find((agent) => agent.id === cancelledId)?.status, 'cancelled')
  assert.ok(
    events.some(
      (event) => (event as { text?: string }).text === '主代理收到取消结果',
    ),
  )
})
