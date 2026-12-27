import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import type { ToolDescriptor } from './contracts/tool/types.ts'
import { createHub } from './hub.ts'
import type { SourceClient } from './hub.ts'
import { createToolSourceRegistry } from './registry.ts'
import type { AttachedSource } from './registry.ts'

function clientSource(name: string, client: Client): AttachedSource {
  const source: SourceClient = {
    name,
    async list() {
      return (await client.call('list', {}, { idempotent: true })) as readonly ToolDescriptor[]
    },
    async call(toolName, args, signal) {
      return (await client.call('call', { name: toolName, args }, signal ? { signal } : {})) as string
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
  (name, binding) => clientSource(name, runtime.peer(name, binding)),
  () => hub.invalidate(),
)
const hub = createHub(() => registry.sources())

const runtime = await serve({
  name: 'tool-hub',
  version: '0.1.0',
  provides: { tool: '1.0.0' },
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
})
