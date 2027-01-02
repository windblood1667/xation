import path from 'node:path'

import { serve, xationHome } from '../../sdk/src/index.ts'
import type { Client, Runtime } from '../../sdk/src/index.ts'
import { createBackendRegistry } from './registry.ts'
import type { AttachedBackend } from './registry.ts'
import { createRouter } from './router.ts'
import type { Backend, BackendSession, Router } from './types.ts'

const indexFile =
  process.env['XATION_SESSION_INDEX'] ??
  (process.env['XATION_SESSION_DIR'] === undefined
    ? path.join(xationHome(), 'session-index.json')
    : path.join(process.env['XATION_SESSION_DIR'], 'session-index.json'))

let activeRuntime: Runtime | undefined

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
    ...(name === 'tree'
      ? {
          async tree(input: { sessionId: string }) {
            return (await client.call('tree', input)) as Awaited<ReturnType<Router['tree']>>
          },
          async checkout(input: { sessionId: string; nodeId: string }) {
            return (await client.call('checkout', input)) as { activeLeaf: string; records: number }
          },
        }
      : {}),
  }
  return { backend, close: () => client.close() }
}

const registry = createBackendRegistry((name, binding) => {
  if (activeRuntime === undefined) {
    throw new Error('会话路由运行时尚未就绪')
  }
  return clientBackend(name, activeRuntime.peer(`session-${name}`, binding))
})

async function readDefaultStorage(): Promise<string | undefined> {
  const fromEnv = (process.env['XATION_SESSION_STORAGE'] ?? '').trim()
  if (fromEnv.length > 0) return fromEnv
  const rt = activeRuntime
  if (rt === undefined || !rt.has('settings-file')) return undefined
  try {
    if (!(await rt.available('settings-file'))) return undefined
    const value = (await rt.client('settings-file').call('get', {
      key: 'session.defaultStorage',
    })) as string | null
    const trimmed = typeof value === 'string' ? value.trim() : ''
    return trimmed.length > 0 ? trimmed : undefined
  } catch {
    // 设置服务不可用时回退默认存储顺序
    return undefined
  }
}

async function currentRouter(): Promise<Router> {
  const defaultStorage = await readDefaultStorage()
  return createRouter({
    indexFile,
    backends: registry.backends(),
    ...(defaultStorage !== undefined && defaultStorage.length > 0 ? { defaultStorage } : {}),
  })
}

await serve({
  name: 'session-router',
  version: '0.1.0',
  optionalRequires: {
    'settings-file': '^0.0.1',
  },
  methods: {
    attach: (payload, context) => registry.attach(payload, context.signal),
    append: async (payload) => (await currentRouter()).append(payload as Parameters<Router['append']>[0]),
    load: async (payload) => (await currentRouter()).load(payload as Parameters<Router['load']>[0]),
    latest: async () => (await currentRouter()).latest(),
    list: async () => (await currentRouter()).list(),
    create: async (payload) => (await currentRouter()).create(payload as Parameters<Router['create']>[0]),
    backends: async () => (await currentRouter()).backends(),
    storageOf: async (payload) => (await currentRouter()).storageOf(payload as Parameters<Router['storageOf']>[0]),
    convert: async (payload) => (await currentRouter()).convert(payload as Parameters<Router['convert']>[0]),
    rename: async (payload) => (await currentRouter()).rename(payload as Parameters<Router['rename']>[0]),
    search: async (payload) => (await currentRouter()).search(payload as Parameters<Router['search']>[0]),
    tree: async (payload) => (await currentRouter()).tree(payload as Parameters<Router['tree']>[0]),
    checkout: async (payload) => (await currentRouter()).checkout(payload as Parameters<Router['checkout']>[0]),
    remove: async (payload) => (await currentRouter()).remove(payload as Parameters<Router['remove']>[0]),
    describe: async () => (await currentRouter()).describe(),
  },
  onReady(readyRuntime) {
    activeRuntime = readyRuntime
  },
})
