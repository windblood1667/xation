import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { ToolDescriptor } from '../../../contracts/tool/types.ts'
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
