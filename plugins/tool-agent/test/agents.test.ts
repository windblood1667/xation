import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Client } from '../../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from '../contracts/chat-model/types.ts'
import type { ToolDescriptor } from '../contracts/tool/types.ts'
import type { SubagentDeps } from '../subagents.ts'
import { createSubagents } from '../subagents.ts'
import type { ToolSources } from '../sources.ts'

const TOOL_LIST: readonly ToolDescriptor[] = [
  { name: 'read', kind: 'read', description: '读取文件', parameters: {} },
  { name: 'edit', kind: 'edit', description: '修改文件', parameters: {} },
]

function fakeEvents(calls: unknown[] = []): Client {
  return {
    async call(method: string, payload?: unknown) {
      calls.push({ method, payload })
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
    async call() {
      return { id: 's-1' }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function fakePolicy(decision: 'allow' | 'deny' | 'ask' = 'allow'): Client {
  return {
    async call(method: string) {
      return method === 'decide'
        ? { decision, reason: method === 'decide' ? 'ok' : '' }
        : { ok: true }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function fakeSources(
  tools: readonly ToolDescriptor[] = TOOL_LIST,
  calls: string[] = [],
): ToolSources {
  return {
    names: () => ['fake'],
    async list() {
      return tools
    },
    async call(name, args) {
      calls.push(`${name}:${String(args['path'] ?? '')}`)
      return `${name}:${String(args['path'] ?? '')}`
    },
    async setWorkspace(path) {
      return { workspace: path, warnings: [] }
    },
    async describe() {
      return []
    },
  }
}

function model(
  stream: (
    request: ModelRequest,
    signal: AbortSignal,
  ) => AsyncIterable<ModelChunk>,
  describedModel = 'main-model',
): Client {
  return {
    async call(method: string) {
      if (method === 'describe') return { model: describedModel }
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

async function* chunks(...items: ModelChunk[]): AsyncGenerator<ModelChunk> {
  for (const item of items) yield item
}

function serviceFor(overrides: Partial<SubagentDeps>): ReturnType<typeof createSubagents> {
  return createSubagents({
    model: model(() => chunks({ type: 'done', reason: 'stop' })),
    sources: fakeSources(),
    policy: fakePolicy(),
    workspace: () => process.cwd(),
    skills: () => [],
    hooks: () => ({ config: {}, warnings: [] }),
    ...overrides,
  })
}

test('子代理：独立上下文可以调用工作区工具并返回结果', async () => {
  const seen: ModelRequest[] = []
  const toolCalls: string[] = []
  const events: unknown[] = []
  const fake = model((request) => {
    seen.push(request)
    const last = request.messages.at(-1)
    if (last?.role === 'tool') {
      return chunks(
        { type: 'text', text: `子代理读到：${last.content}` },
        { type: 'done', reason: 'stop' },
      )
    }
    return chunks(
      { type: 'tool_call', call: { id: 'r1', name: 'read', args: { path: 'a.txt' } } },
      { type: 'done', reason: 'tool_calls' },
    )
  })
  const service = serviceFor({
    model: fake,
    sources: fakeSources(TOOL_LIST, toolCalls),
    events: fakeEvents(),
    session: fakeSession(),
    onEvent: (event) => events.push(event),
  })

  const output = await service.run({ task: '检查 a.txt' })

  assert.equal(output, '子代理读到：read:a.txt')
  assert.deepEqual(toolCalls, ['read:a.txt'])
  assert.ok(seen[0]?.tools?.some((tool) => tool.name === 'read'))
  assert.ok(!seen[0]?.tools?.some((tool) => tool.name === 'agent'))
  assert.ok(
    events.some(
      (event) =>
        (event as { type?: string; phase?: string }).type === 'agent' &&
        (event as { phase?: string }).phase === 'tool',
    ),
  )
  assert.equal(
    events.some(
      (event) =>
        (event as { type?: string }).type === 'agent' &&
        (event as { phase?: string }).phase === 'end',
    ),
    true,
  )
})

test('子代理：超过原固定轮次后仍继续执行，直到自然结束', async () => {
  const events: unknown[] = []
  const fake = model((request) => {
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
  const service = serviceFor({
    model: fake,
    onEvent: (event) => events.push(event),
  })

  const output = await service.run({ task: '连续读取' })

  assert.equal(output, '子代理连续读取完成')
  const toolEvents = events.filter(
    (event) =>
      (event as { type?: string; phase?: string }).type === 'agent' &&
      (event as { phase?: string }).phase === 'tool',
  )
  assert.equal(toolEvents.length, 8)
})

test('子代理：tasks 会同时启动并合并结果', async () => {
  let started = 0
  let release: () => void = () => {}
  const bothStarted = new Promise<void>((resolve) => {
    release = resolve
  })
  const events: unknown[] = []

  const fake = model((request, signal) => {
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

  const service = serviceFor({
    model: fake,
    onEvent: (event) => events.push(event),
  })
  const output = await service.run({ tasks: ['任务 A', '任务 B'] })

  const starts = events.filter(
    (event) =>
      (event as { type?: string; phase?: string }).type === 'agent' &&
      (event as { phase?: string }).phase === 'start',
  )
  assert.equal(starts.length, 2)
  assert.match(output, /任务 A 完成/)
  assert.match(output, /任务 B 完成/)
})

test('命名子代理：读取角色定义、限制工具并采用角色指定模型', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-agent-'))
  writeFileSync(
    join(dir, 'reviewer.md'),
    '---\nname: reviewer\ndescription: 代码审查\ntools: read\nmodel: review-model\n---\n\n你是严格的代码审查员。\n',
    'utf8',
  )
  process.env['XATION_AGENT_DIRS'] = dir

  try {
    const seen: ModelRequest[] = []
    const fake = model((request) => {
      seen.push(request)
      return chunks(
        { type: 'text', text: '没有发现问题' },
        { type: 'done', reason: 'stop' },
      )
    })
    const service = serviceFor({ model: fake })

    const output = await service.run({ task: '审查代码', name: 'reviewer' })

    assert.equal(output, '没有发现问题')
    assert.match(String(seen[0]?.messages[0]?.content), /严格的代码审查员/)
    assert.deepEqual(
      seen[0]?.tools?.map((tool) => tool.name),
      ['read'],
    )
    assert.equal(seen[0]?.model, 'review-model')
    const descriptor = service.descriptor()
    assert.ok(descriptor.description.includes('reviewer'))
    assert.ok(descriptor.description.includes('review-model'))
  } finally {
    delete process.env['XATION_AGENT_DIRS']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('子代理：工具参数 model 覆盖角色模型，未指定时沿用当前模型', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-agent-'))
  writeFileSync(
    join(dir, 'worker.md'),
    '---\nname: worker\ndescription: 执行任务\nmodel: role-model\n---\n\n执行任务。\n',
    'utf8',
  )
  process.env['XATION_AGENT_DIRS'] = dir

  try {
    const seen: ModelRequest[] = []
    const fake = model((request) => {
      seen.push(request)
      return chunks({ type: 'text', text: '完成' }, { type: 'done', reason: 'stop' })
    })
    const service = serviceFor({ model: fake })

    await service.run({ task: '一', name: 'worker', model: 'call-model' })
    await service.run({ task: '二', name: 'general' })

    assert.equal(seen[0]?.model, 'call-model')
    assert.equal(seen[1]?.model, undefined)
  } finally {
    delete process.env['XATION_AGENT_DIRS']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('子代理：需要交互审批时拒绝执行并说明原因', async () => {
  const toolCalls: string[] = []
  let captured = ''
  const fakeModel: Client = {
    async call(method: string) {
      if (method === 'describe') return { model: 'main-model' }
      throw new Error('not used')
    },
    stream: (_method: string, payload?: unknown) => {
      const request = payload as ModelRequest
      return (async function* () {
        const last = request.messages.at(-1)
        if (last?.role === 'tool') {
          captured = last.content
          yield { type: 'text', text: '无法编辑' } as const
          yield { type: 'done', reason: 'stop' } as const
          return
        }
        yield {
          type: 'tool_call',
          call: { id: 'e1', name: 'edit', args: { path: 'a.txt' } },
        } as const
        yield { type: 'done', reason: 'tool_calls' } as const
      })()
    },
    close() {},
  }
  const asking = createSubagents({
    model: fakeModel,
    sources: fakeSources(TOOL_LIST, toolCalls),
    policy: fakePolicy('ask'),
    workspace: () => process.cwd(),
    skills: () => [],
    hooks: () => ({ config: {}, warnings: [] }),
  })

  const output = await asking.run({ task: '改文件' })

  assert.equal(output, '无法编辑')
  assert.deepEqual(toolCalls, [])
  assert.match(captured, /cannot ask for interactive approval/)
})

test('子代理：可以单独取消', async () => {
  let release: () => void = () => {}
  const started = new Promise<void>((resolve) => {
    release = resolve
  })
  const events: unknown[] = []
  const fake = model((_request, signal) => {
    return (async function* () {
      release()
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve()
        else signal.addEventListener('abort', () => resolve(), { once: true })
      })
      yield { type: 'done', reason: 'aborted' } as const
    })()
  })
  const service = serviceFor({ model: fake, onEvent: (event) => events.push(event) })

  const running = service.run({ task: '慢任务' })
  await started
  let id = ''
  for (let attempt = 0; attempt < 50 && id.length === 0; attempt += 1) {
    const found = service.agents().find((agent) => agent.status === 'running')
    if (found !== undefined) id = found.id
    else await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.notEqual(id, '')
  assert.deepEqual(service.cancel({ id }), { cancelled: 1 })

  const output = await running
  assert.equal(output, '(subagent cancelled)')
  assert.equal(service.agents().find((agent) => agent.id === id)?.status, 'cancelled')
  const end = events.find(
    (event) =>
      (event as { type?: string; phase?: string }).type === 'agent' &&
      (event as { phase?: string }).phase === 'end',
  ) as { status?: string } | undefined
  assert.equal(end?.status, 'cancelled')
})

test('子代理：缺少任务或未知角色给出可操作的提示', async () => {
  const service = serviceFor({})
  assert.match(await service.run({}), /task/)
  assert.match(await service.run({ task: 'x', name: 'missing' }), /missing/)
})

test('子代理：经 tool-hub 消费工具时自动过滤自身、透传第三方工具且不递归回调', async () => {
  const { createHubToolSources } = await import('../sources.ts')
  const calls: Array<{ method: string; payload: unknown }> = []
  const fakeHub: Client = {
    async call(method, payload) {
      calls.push({ method, payload })
      if (method === 'list') {
        return [
          { name: 'read', kind: 'read', description: '读', parameters: {} },
          { name: 'custom_ping', kind: 'read', description: '第三方', parameters: {} },
          { name: 'agent', kind: 'read', description: '子代理', parameters: {} },
        ]
      }
      if (method === 'call') return 'pong'
      throw new Error(`不应调用 ${method}。下一步：检查递归保护`)
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }

  const hubSources = createHubToolSources(fakeHub)
  assert.deepEqual(
    (await hubSources.list()).map((entry) => entry.name),
    ['read', 'custom_ping'],
  )
  assert.equal(await hubSources.call('custom_ping', {}), 'pong')
  await assert.rejects(() => hubSources.call('agent', {}), /子代理不能调用 agent/)
  assert.deepEqual(await hubSources.setWorkspace('/tmp/ws'), { workspace: '/tmp/ws', warnings: [] })
  assert.deepEqual(await hubSources.describe(), [])
  assert.equal(calls.some((entry) => entry.method === 'setWorkspace' || entry.method === 'sources'), false)
})
