import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { createModeStore } from './modes.ts'
import type { ModeStore } from './modes.ts'

let policy: Client | undefined
let synced = false
let store: ModeStore | undefined

function currentStore(): ModeStore {
  if (store === undefined) {
    throw new Error('模式插件还没装配完成。下一步：确认宿主已启动')
  }
  return store
}

async function applyPolicy(policyMode: string): Promise<void> {
  const client = policy
  if (client === undefined) {
    throw new Error('策略插件还没接好。下一步：确认 policy-basic 已启动')
  }
  await client.call('setMode', { mode: policyMode })
  synced = true
}

async function ensureSynced(): Promise<void> {
  if (synced) return
  await applyPolicy(currentStore().current().policy)
}

await serve({
  name: 'mode-file',
  version: '0.0.1',
  provides: { mode: '1.0.0' },
  requires: { policy: '^1.0.0' },
  methods: {
    list: async () => {
      await ensureSynced()
      return currentStore().list()
    },
    current: async () => {
      await ensureSynced()
      return currentStore().current()
    },
    set: async (payload) => {
      const input = (payload ?? {}) as { name?: unknown }
      const name = typeof input.name === 'string' ? input.name : ''
      const mode = await currentStore().set(name)
      return { mode, warnings: currentStore().list().warnings }
    },
    reload: async () => {
      const result = currentStore().reload()
      await applyPolicy(currentStore().current().policy)
      return result
    },
    setWorkspace: async (payload) => {
      const input = (payload ?? {}) as { path?: unknown }
      const result = currentStore().setWorkspace(String(input.path ?? ''))
      await applyPolicy(currentStore().current().policy)
      return result
    },
  },
  onReady(runtime) {
    policy = runtime.client('policy')
    store = createModeStore({
      applyPolicy,
    })
  },
})
