import { serve } from '../../sdk/src/index.ts'
import type { Client, Runtime } from '../../sdk/src/index.ts'
import type { ToolChunk, ToolDescriptor } from './contracts/tool/types.ts'
import { createHub } from './hub.ts'
import type { SourceClient } from './hub.ts'
import { createToolSourceRegistry } from './registry.ts'
import type { AttachedSource } from './registry.ts'

let activeRuntime: Runtime | undefined

function clientSource(name: string, client: Client): AttachedSource {
  const source: SourceClient = {
    name,
    async list() {
      return (await client.call('list', {}, { idempotent: true })) as readonly ToolDescriptor[]
    },
    async call(toolName, args, signal) {
      return (await client.call('call', { name: toolName, args }, signal ? { signal } : {})) as string
    },
    async *stream(toolName, args, options) {
      const payload = {
        name: toolName,
        args,
        ...(options?.sessionId !== undefined && options.sessionId.length > 0
          ? { sessionId: options.sessionId }
          : {}),
      }
      const callOptions = options?.signal ? { signal: options.signal } : {}
      for await (const chunk of client.stream('stream', payload, callOptions)) {
        yield chunk as ToolChunk
      }
    },
    async approve(input) {
      const result = (await client.call('approve', input)) as { ok?: unknown } | null
      return { ok: result?.ok === true }
    },
    async setWorkspace(path) {
      return (await client.call('setWorkspace', { path })) as {
        workspace: string
        warnings?: readonly string[]
      }
    },
    async describe() {
      return client.call('describe', {})
    },
    async reload() {
      return client.call('reload', {})
    },
  }
  return { source, close: () => client.close() }
}

const registry = createToolSourceRegistry(
  (name, binding) => {
    if (activeRuntime === undefined) {
      throw new Error('工具聚合运行时尚未就绪')
    }
    return clientSource(name, activeRuntime.peer(name, binding))
  },
  () => hub.invalidate(),
)
const hub = createHub(() => registry.sources())

await serve({
  name: 'tool-hub',
  version: '0.1.0',
  methods: {
    attach: (payload, context) => registry.attach(payload, context.signal),
    list: async () => hub.list(),
    call: async (payload, context) => {
      const input = (payload ?? {}) as { name?: unknown; args?: unknown }
      return hub.call(
        {
          name: String(input.name ?? ''),
          args: (input.args ?? {}) as Record<string, unknown>,
        },
        context.signal,
      )
    },
    stream: (payload, context) => {
      const input = (payload ?? {}) as { name?: unknown; args?: unknown; sessionId?: unknown }
      const sessionId = typeof input.sessionId === 'string' && input.sessionId.length > 0
        ? input.sessionId
        : undefined
      return hub.stream(
        {
          name: String(input.name ?? ''),
          args: (input.args ?? {}) as Record<string, unknown>,
        },
        {
          signal: context.signal,
          ...(sessionId === undefined ? {} : { sessionId }),
        },
      )
    },
    approve: (payload) => {
      const input = (payload ?? {}) as { id?: unknown; decision?: unknown }
      return hub.approve({
        id: String(input.id ?? ''),
        decision: String(input.decision ?? 'deny'),
      })
    },
    setWorkspace: async (payload) => {
      const input = (payload ?? {}) as { path?: unknown }
      return hub.setWorkspace(String(input.path ?? ''))
    },
    sources: async () => hub.sources(),
    reloadSource: async (payload) => {
      const input = (payload ?? {}) as { name?: unknown }
      return hub.reloadSource(String(input.name ?? ''))
    },
    describe: async () => hub.describe(),
  },
  onReady(readyRuntime) {
    activeRuntime = readyRuntime
  },
})
