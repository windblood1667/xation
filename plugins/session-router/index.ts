import path from 'node:path'

import { serve, xationHome } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { createRouter } from './router.ts'
import type { Backend, BackendSession, Router } from './types.ts'

const indexFile =
  process.env['XATION_SESSION_INDEX'] ??
  (process.env['XATION_SESSION_DIR'] === undefined
    ? path.join(xationHome(), 'session-index.json')
    : path.join(process.env['XATION_SESSION_DIR'], 'session-index.json'))

function clientBackend(name: string, client: Client): Backend {
  return {
    name,
    async append(input) {
      return (await client.call('append', input)) as { seq: number }
    },
    async load(input) {
      return (await client.call('load', input)) as BackendSession | null
    },
    async latest() {
      return (await client.call('latest', {})) as { id: string } | null
    },
    async list() {
      return (await client.call('list', {})) as readonly { id: string }[]
    },
    async remove(input) {
      return (await client.call('remove', input)) as { removed: boolean }
    },
  }
}

const runtime = await serve({
  name: 'session-router',
  version: '0.1.0',
  provides: { session: '1.0.0' },
  optionalRequires: {
    'session-jsonl': '^1.0.0',
    'session-tree': '^1.0.0',
    'session-memory': '^1.0.0',
  },
  methods: {
    append: async (payload) => {
      const router = await currentRouter()
      return router.append(payload as Parameters<Router['append']>[0])
    },
    load: async (payload) => {
      const router = await currentRouter()
      return router.load(payload as Parameters<Router['load']>[0])
    },
    latest: async () => (await currentRouter()).latest(),
    list: async () => (await currentRouter()).list(),
    create: async (payload) => {
      const router = await currentRouter()
      return router.create(payload as Parameters<Router['create']>[0])
    },
    backends: async () => (await currentRouter()).backends(),
    storageOf: async (payload) => {
      const router = await currentRouter()
      return router.storageOf(payload as Parameters<Router['storageOf']>[0])
    },
    convert: async (payload) => {
      const router = await currentRouter()
      return router.convert(payload as Parameters<Router['convert']>[0])
    },
    remove: async (payload) => {
      const router = await currentRouter()
      return router.remove(payload as Parameters<Router['remove']>[0])
    },
    describe: async () => (await currentRouter()).describe(),
  },
})

const optional: ReadonlyArray<readonly [string, string]> = [
  ['jsonl', 'session-jsonl'],
  ['tree', 'session-tree'],
  ['memory', 'session-memory'],
]
async function currentRouter(): Promise<Router> {
  const backends: Backend[] = []
  for (const [name, capability] of optional) {
    if (await runtime.available(capability)) backends.push(clientBackend(name, runtime.client(capability)))
  }
  return createRouter({ indexFile, backends })
}
