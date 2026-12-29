import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { ToolDescriptor } from '../contracts/tool/types.ts'
import { createHub } from '../hub.ts'
import type { SourceClient } from '../hub.ts'

function tool(name: string): ToolDescriptor {
  return { name, kind: 'read', description: name, parameters: {} }
}

function source(
  name: string,
  tools: ToolDescriptor[],
  options: { failList?: boolean; failSet?: boolean; warnings?: readonly string[] } = {},
): SourceClient {
  return {
    name,
    async list() {
      if (options.failList === true) throw new Error(`${name} 列工具失败。下一步：检查服务器`)
      return tools
    },
    async call(toolName) {
      return `${name}:${toolName}`
    },
    async setWorkspace(path) {
      if (options.failSet === true) throw new Error(`${name} 切换失败。下一步：检查服务器`)
      return {
        workspace: path,
        ...(options.warnings === undefined ? {} : { warnings: options.warnings }),
      }
    },
  }
}

test('工具聚合：合并来源，按名字路由调用', async () => {
  const hub = createHub([
    source('tool-fs', [tool('read')]),
    source('tool-mcp', [tool('mcp__fake__echo')]),
  ])

  assert.deepEqual(
    (await hub.list()).map((entry) => entry.name),
    ['read', 'mcp__fake__echo'],
  )
  assert.equal(await hub.call({ name: 'mcp__fake__echo', args: {} }), 'tool-mcp:mcp__fake__echo')
})

test('工具聚合：名字冲突时拒绝并点名来源', async () => {
  const hub = createHub([
    source('tool-fs', [tool('read')]),
    source('tool-mcp', [tool('read')]),
  ])

  await assert.rejects(() => hub.list(), /工具名冲突.*tool-fs.*tool-mcp/)
})

test('工具聚合：一个来源失败不影响其他来源，错误可查', async () => {
  const hub = createHub([
    source('tool-fs', [tool('read')]),
    source('tool-mcp', [tool('mcp__fake__echo')], { failList: true }),
  ])

  assert.deepEqual(
    (await hub.list()).map((entry) => entry.name),
    ['read'],
  )
  assert.match(hub.describe().errors.join(' '), /tool-mcp/)
})

test('工具聚合：未知工具给出下一步', async () => {
  const hub = createHub([source('tool-fs', [tool('read')])])
  await assert.rejects(
    () => hub.call({ name: 'missing', args: {} }),
    /没有这个工具.*下一步/,
  )
})

test('工具聚合：切换工作区转发给来源，并保留提醒', async () => {
  const hub = createHub([
    source('tool-fs', [tool('read')], { warnings: ['MCP 未连上'] }),
    source('tool-mcp', [], { failSet: true }),
  ])

  const result = await hub.setWorkspace('/tmp/workspace')
  assert.equal(result.workspace, '/tmp/workspace')
  assert.ok(result.warnings.some((warning) => warning.includes('MCP 未连上')))
  assert.ok(result.warnings.some((warning) => warning.includes('tool-mcp：')))
})

test('工具聚合：所有来源都切换失败时拒绝', async () => {
  const hub = createHub([source('tool-fs', [tool('read')], { failSet: true })])
  await assert.rejects(
    () => hub.setWorkspace('/tmp/workspace'),
    /所有工具来源都切换失败/,
  )
})

test('工具聚合：sources 返回各来源状态', async () => {
  const fsSource: SourceClient = {
    ...source('tool-fs', [tool('read')]),
    async describe() {
      return { capability: 'tool-fs', tools: ['read'] }
    },
  }
  const mcpSource: SourceClient = {
    ...source('tool-mcp', []),
    async describe() {
      return { capability: 'tool-mcp', servers: ['fake'] }
    },
  }
  const hub = createHub([fsSource, mcpSource])

  const sources = await hub.sources()
  assert.deepEqual(
    sources.map((entry) => entry.name),
    ['tool-fs', 'tool-mcp'],
  )
  assert.deepEqual(sources[1]?.info, { capability: 'tool-mcp', servers: ['fake'] })
})

test('工具聚合：reloadSource 调用来源的 reload', async () => {
  let reloads = 0
  const mcpSource: SourceClient = {
    ...source('tool-mcp', []),
    async reload() {
      reloads += 1
      return { ok: true }
    },
  }
  const hub = createHub([mcpSource])

  assert.deepEqual(await hub.reloadSource('tool-mcp'), { ok: true })
  assert.equal(reloads, 1)
  await assert.rejects(() => hub.reloadSource('missing'), /没有这个工具来源/)
})

test('工具登记簿：支持未知第三方来源动态登记、冲突拒绝、同主替换和断线清理', async () => {
  const { createToolSourceRegistry } = await import('../registry.ts')
  let invalidations = 0
  const closed: string[] = []
  let makeCount = 0

  const registry = createToolSourceRegistry(
    (name, binding) => {
      const id = ++makeCount
      const label = `${name}#${id}@${binding.token}`
      return {
        source: source(name, [tool(`${name}_op_${id}`)]),
        close: () => {
          closed.push(label)
        },
      }
    },
    () => {
      invalidations += 1
    },
  )
  const hub = createHub(() => registry.sources())
  hub.invalidate = () => {
    invalidations += 1
  }

  const c1 = new AbortController()
  const gen1 = registry.attach(
    { name: 'tool-custom', owner: 'plugin-a', binding: { address: 'a.sock', token: 't1' } },
    c1.signal,
  )
  const it1 = gen1[Symbol.asyncIterator]()
  const ack1 = await it1.next()
  assert.deepEqual(ack1.value, { registered: true, name: 'tool-custom' })
  assert.deepEqual((await hub.list()).map((t) => t.name), ['tool-custom_op_1'])

  const genConflict = registry.attach(
    { name: 'tool-custom', owner: 'plugin-b', binding: { address: 'b.sock', token: 't2' } },
    new AbortController().signal,
  )
  await assert.rejects(() => genConflict[Symbol.asyncIterator]().next(), /已被 plugin-a 占用/)

  const c2 = new AbortController()
  const gen2 = registry.attach(
    { name: 'tool-custom', owner: 'plugin-a', binding: { address: 'a2.sock', token: 't3' } },
    c2.signal,
  )
  const it2 = gen2[Symbol.asyncIterator]()
  await it2.next()
  assert.deepEqual(closed, ['tool-custom#1@t1'])
  assert.deepEqual((await hub.list()).map((t) => t.name), ['tool-custom_op_2'])

  c1.abort()
  await it1.next()
  assert.deepEqual((await hub.list()).map((t) => t.name), ['tool-custom_op_2'])

  c2.abort()
  await it2.next()
  assert.deepEqual(await hub.list(), [])
  assert.ok(closed.includes('tool-custom#2@t3'))
  assert.ok(invalidations >= 3)
})

test('tool-hub: stream 转发输出/进度/审批并路由 approve，流结束自动清理', async () => {
  const approved: Array<{ id: string; decision: string }> = []
  let resolveApproval: ((decision: string) => void) | undefined
  const hub = createHub([
    {
      name: 'streamer',
      async list() {
        return [{ name: 'live', kind: 'execute', description: 'live tool', parameters: {} }]
      },
      async call() {
        return 'fallback'
      },
      async *stream() {
        yield { type: 'output', text: 'chunk-1' }
        yield { type: 'progress', event: { type: 'agent', phase: 'start', id: 'a1' } }
        const decisionPromise = new Promise<string>((resolve) => {
          resolveApproval = resolve
        })
        yield {
          type: 'approval',
          request: { id: 'req-1', tool: 'edit', kind: 'edit', args: {}, reason: 'need ok' },
        }
        const decision = await decisionPromise
        yield { type: 'result', output: `done:${decision}` }
      },
      async approve(input) {
        approved.push(input)
        resolveApproval?.(input.decision)
        return { ok: true }
      },
    },
  ])

  const seen: unknown[] = []
  for await (const chunk of hub.stream({ name: 'live', args: {} })) {
    seen.push(chunk)
    if (chunk.type === 'approval') {
      assert.deepEqual(await hub.approve({ id: chunk.request.id, decision: 'allow' }), { ok: true })
    }
  }

  assert.deepEqual(approved, [{ id: 'req-1', decision: 'allow' }])
  assert.equal((seen.at(-1) as { output?: string }).output, 'done:allow')
  assert.deepEqual(await hub.approve({ id: 'req-1', decision: 'deny' }), { ok: false })
  assert.ok(hub.describe().methods.includes('stream'))
  assert.ok(hub.describe().methods.includes('approve'))
})

test('tool-hub: 旧工具来源无 stream 或返回“没有这个方法”时自动回退到 call', async () => {
  let missingMethodCalls = 0
  const hub = createHub([
    {
      name: 'plain',
      async list() {
        return [{ name: 'plain_op', kind: 'read', description: 'plain', parameters: {} }]
      },
      async call() {
        return 'plain-result'
      },
    },
    {
      name: 'legacy-rpc',
      async list() {
        return [{ name: 'legacy_op', kind: 'read', description: 'legacy', parameters: {} }]
      },
      async call() {
        return 'legacy-result'
      },
      async *stream() {
        missingMethodCalls += 1
        throw new Error('legacy-rpc → stream：没有这个方法')
      },
    },
  ])

  const plainChunks: unknown[] = []
  for await (const chunk of hub.stream({ name: 'plain_op', args: {} })) plainChunks.push(chunk)
  assert.deepEqual(plainChunks, [{ type: 'result', output: 'plain-result' }])

  const legacyChunks1: unknown[] = []
  for await (const chunk of hub.stream({ name: 'legacy_op', args: {} })) legacyChunks1.push(chunk)
  assert.deepEqual(legacyChunks1, [{ type: 'result', output: 'legacy-result' }])
  const legacyChunks2: unknown[] = []
  for await (const chunk of hub.stream({ name: 'legacy_op', args: {} })) legacyChunks2.push(chunk)
  assert.deepEqual(legacyChunks2, [{ type: 'result', output: 'legacy-result' }])
  assert.equal(missingMethodCalls, 1)
})

