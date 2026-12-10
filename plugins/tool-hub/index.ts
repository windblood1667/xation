import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import type { ToolDescriptor } from '../../contracts/tool/types.ts'
import { createHub } from './hub.ts'
import type { Hub, SourceClient } from './hub.ts'

function clientSource(name: string, client: Client): SourceClient {
  return {
    name,
    async list() {
      return (await client.call('list', {})) as readonly ToolDescriptor[]
    },
    async call(toolName, args) {
      return (await client.call('call', { name: toolName, args })) as string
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

let resolveHub: (hub: Hub) => void = () => {}
const ready = new Promise<Hub>((resolve) => {
  resolveHub = resolve
})

const runtime = await serve({
  name: 'tool-hub',
  version: '0.1.0',
  provides: { tool: '1.1.0' },
  optionalRequires: {
    'tool-fs': '^1.1.0',
    'tool-mcp': '^1.0.0',
    'tool-cmd': '^1.1.0',
  },
  methods: {
    list: async () => (await ready).list(),
    call: async (payload) => {
      const input = (payload ?? {}) as { name?: unknown; args?: unknown }
      return (await ready).call({
        name: String(input.name ?? ''),
        args: (input.args ?? {}) as Record<string, unknown>,
      })
    },
    setWorkspace: async (payload) => {
      const input = (payload ?? {}) as { path?: unknown }
      return (await ready).setWorkspace(String(input.path ?? ''))
    },
    sources: async () => (await ready).sources(),
    reloadSource: async (payload) => {
      const input = (payload ?? {}) as { name?: unknown }
      return (await ready).reloadSource(String(input.name ?? ''))
    },
    describe: async () => (await ready).describe(),
  },
})

const sources: SourceClient[] = []
for (const capability of ['tool-fs', 'tool-mcp', 'tool-cmd'] as const) {
  if (runtime.has(capability)) sources.push(clientSource(capability, runtime.client(capability)))
}

resolveHub(createHub(sources))
