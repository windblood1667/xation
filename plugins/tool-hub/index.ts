import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import type { ToolDescriptor } from './contracts/tool/types.ts'
import { createHub } from './hub.ts'
import type { Hub, SourceClient } from './hub.ts'

function clientSource(name: string, client: Client): SourceClient {
  return {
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
}

const runtime = await serve({
  name: 'tool-hub',
  version: '0.1.0',
  provides: { tool: '1.0.0' },
  optionalRequires: {
    'tool-fs': '^1.1.0',
    'tool-mcp': '^1.0.0',
    'tool-cmd': '^1.1.0',
    'tool-web': '^1.0.0',
    'tool-agent': '^1.0.0',
  },
  methods: {
    list: async () => (await currentHub()).list(),
    call: async (payload, context) => {
      const input = (payload ?? {}) as { name?: unknown; args?: unknown }
      return (await currentHub()).call({
        name: String(input.name ?? ''),
        args: (input.args ?? {}) as Record<string, unknown>,
      }, context.signal)
    },
    setWorkspace: async (payload) => {
      const input = (payload ?? {}) as { path?: unknown }
      return (await currentHub()).setWorkspace(String(input.path ?? ''))
    },
    sources: async () => (await currentHub()).sources(),
    reloadSource: async (payload) => {
      const input = (payload ?? {}) as { name?: unknown }
      return (await currentHub()).reloadSource(String(input.name ?? ''))
    },
    describe: async () => (await currentHub()).describe(),
  },
})

let current: { key: string; hub: Hub } | undefined
async function currentHub(): Promise<Hub> {
  const names: string[] = []
  for (const capability of ['tool-fs', 'tool-mcp', 'tool-cmd', 'tool-web', 'tool-agent']) {
    if (await runtime.available(capability)) names.push(capability)
  }
  const key = names.join(',')
  if (current?.key !== key) {
    current = { key, hub: createHub(names.map(name => clientSource(name, runtime.client(name)))) }
  }
  return current.hub
}
