import fs from 'node:fs'
import path from 'node:path'

import { attachToHub, serve } from '../../sdk/src/index.ts'
import { createHubToolSources, createToolSources } from './sources.ts'
import type { ToolSources } from './sources.ts'
import { createAgentTools, createSubagents } from './subagents.ts'

let subagents: ReturnType<typeof createSubagents> | undefined
let sources: ToolSources | undefined

function current(): ReturnType<typeof createSubagents> {
  if (subagents === undefined) throw new Error('子代理还没装配完成。下一步：确认宿主已启动')
  return subagents
}

await serve({
  name: 'tool-agent',
  version: '0.0.1',
  provides: { 'tool-agent': '1.0.0', subagent: '1.0.0' },
  requires: { 'chat-model': '^1.0.0', policy: '^1.0.0' },
  optionalRequires: {
    tool: '^1.0.0',
    events: '^1.0.0',
    session: '^1.0.0',
  },
  methods: {
    list: () => createAgentTools(current()).list(),
    call: async (payload, context) => {
      const input = (payload ?? {}) as { name?: unknown; args?: unknown }
      const name = String(input.name ?? '')
      const args =
        input.args !== null &&
        typeof input.args === 'object' &&
        !Array.isArray(input.args)
          ? (input.args as Record<string, unknown>)
          : {}
      if (name !== 'agent') {
        throw new Error(`没有这个工具：${name}。下一步：向 list 查询可用工具`)
      }
      return current().run(args, context.signal)
    },
    stream: (payload, context) => {
      const input = (payload ?? {}) as { name?: unknown; args?: unknown; sessionId?: unknown }
      const name = String(input.name ?? '')
      const args =
        input.args !== null &&
        typeof input.args === 'object' &&
        !Array.isArray(input.args)
          ? (input.args as Record<string, unknown>)
          : {}
      if (name !== 'agent') {
        throw new Error(`没有这个工具：${name}。下一步：向 list 查询可用工具`)
      }
      const sessionId =
        typeof input.sessionId === 'string' && input.sessionId.length > 0
          ? input.sessionId
          : undefined
      return current().stream(args, {
        signal: context.signal,
        ...(sessionId === undefined ? {} : { sessionId }),
      })
    },
    approve: (payload) => {
      const input = (payload ?? {}) as { id?: unknown; decision?: unknown }
      return current().approve({
        id: String(input.id ?? ''),
        decision: String(input.decision ?? 'deny'),
      })
    },
    setWorkspace: async (payload) => {
      const target = path.resolve(String((payload as { path?: unknown }).path ?? ''))
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        throw new Error(`工作目录不存在：${target}。下一步：确认路径是一个目录`)
      }
      const pool = sources
      const result =
        pool === undefined
          ? { workspace: target, warnings: [] }
          : await pool.setWorkspace(target)
      process.chdir(target)
      process.env['XATION_WORKSPACE'] = target
      return { workspace: target, warnings: result.warnings }
    },
    currentWorkspace: () => ({ workspace: process.env['XATION_WORKSPACE'] ?? process.cwd() }),
    describe: () => ({
      capability: 'tool-agent',
      sourceKind: 'agent',
      version: '1.0.0',
      tools: ['agent'],
    }),
    agents: () => current().agents(),
    cancelAgent: (payload) => {
      const input = (payload ?? {}) as { id?: unknown }
      return current().cancel(
        typeof input.id === 'string' ? { id: input.id } : {},
      )
    },
  },
  async onReady(runtime) {
    sources = runtime.has('tool')
      ? createHubToolSources(runtime.client('tool'))
      : createToolSources([])
    const events = runtime.has('events') ? runtime.client('events') : undefined
    const session = runtime.has('session') ? runtime.client('session') : undefined

    subagents = createSubagents({
      model: runtime.client('chat-model'),
      sources,
      policy: runtime.client('policy'),
      ...(events === undefined ? {} : { events }),
      ...(session === undefined ? {} : { session }),
      workspace: () => process.env['XATION_WORKSPACE'] ?? process.cwd(),
    })

    if (runtime.has('tool')) {
      await attachToHub(
        runtime.client('tool'),
        { name: 'tool-agent', owner: 'tool-agent', binding: runtime.binding() },
        'tool-agent',
      )
    }
  },
})
