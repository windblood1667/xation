import path from 'node:path'

import { serve, xationHome } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { createBackendRegistry } from './registry.ts'
import type { AttachedBackend } from './registry.ts'
import { createRouter } from './router.ts'
import type { Backend, BackendSession, Router } from './types.ts'

const indexFile =
  process.env['XATION_SESSION_INDEX'] ??
  (process.env['XATION_SESSION_DIR'] === undefined
    ? path.join(xationHome(), 'session-index.json')
    : path.join(process.env['XATION_SESSION_DIR'], 'session-index.json'))

function clientBackend(name: string, client: Client): AttachedBackend {
  const backend: Backend = {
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
  return { backend, close: () => client.close() }
}

const registry = createBackendRegistry((name, binding) =>
  clientBackend(name, runtime.peer(`session-${name}`, binding)),
)

function currentRouter(): Router {
  return createRouter({ indexFile, backends: registry.backends() })
}

const runtime = await serve({
  name: 'session-router',
  version: '0.1.0',
  provides: { session: '1.0.0' },
  methods: {
    attach: (payload, context) => registry.attach(payload, context.signal),
    append: (payload) => currentRouter().append(payload as Parameters<Router['append']>[0]),
    load: (payload) => currentRouter().load(payload as Parameters<Router['load']>[0]),
    latest: () => currentRouter().latest(),
    list: () => currentRouter().list(),
    create: (payload) => currentRouter().create(payload as Parameters<Router['create']>[0]),
    backends: () => currentRouter().backends(),
    storageOf: (payload) => currentRouter().storageOf(payload as Parameters<Router['storageOf']>[0]),
    convert: (payload) => currentRouter().convert(payload as Parameters<Router['convert']>[0]),
    remove: (payload) => currentRouter().remove(payload as Parameters<Router['remove']>[0]),
    describe: () => currentRouter().describe(),
  },
})
