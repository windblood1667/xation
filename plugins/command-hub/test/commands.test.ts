import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { createCommandHub } from '../commands.ts'

function stub(handler: (method: string, payload?: unknown) => unknown): Client {
  return {
    async call(method, payload) {
      return handler(method, payload)
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

test('command-hub: 统一处理 /plugins /mode /storage /market 与未知命令透传', async () => {
  const hub = createCommandHub({
    loop: stub((method) => {
      if (method === 'sessionBackends') return { available: ['jsonl', 'tree'], default: 'jsonl' }
      if (method === 'sessionStorage') return { storage: 'jsonl' }
      return {}
    }),
    model: stub(() => ({ model: 'fake', contextWindow: 8192 })),
    tools: stub(() => 'ok'),
    policy: stub(() => ({ rules: { allow: [], ask: [], deny: [] }, warnings: [] })),
    mode: stub((method) => {
      if (method === 'current') return { name: 'steady', tools: 'all', policy: 'ask', memory: true, isPlan: false }
      if (method === 'set') return { mode: { name: 'steady', isPlan: false }, warnings: [] }
      return { current: 'steady', modes: [], warnings: [] }
    }),
    host: stub(() => [{ name: 'demo', version: '1.0.0', state: 'active', provides: { demo: '1.0.0' } }]),
    settings: stub(() => ({})),
    diagnostics: stub(() => []),
    workspace: stub(() => ({ workspace: '/tmp/ws', trusted: true, trustPath: '/tmp/trust.json' })),
    market: stub((method) => {
      if (method === 'list') return [{ name: 'demo', version: '1.0.0' }]
      if (method === 'remove') return { status: 'blocked', dependents: [{ plugin: 'a', capability: 'demo' }] }
      return {}
    }),
    modelProfiles: stub(() => ({ handled: false, output: '' })),
  })

  const plugins = await hub.execute({ text: '/plugins', language: 'en' })
  assert.equal(plugins.handled, true)
  assert.match(plugins.output, /demo@1\.0\.0 ✓/)

  const storage = await hub.execute({ text: '/storage', language: 'en' })
  assert.match(storage.output, /Available: linear, tree/)

  const market = await hub.execute({ text: '/market list', language: 'en' })
  assert.equal(market.output, 'demo@1.0.0')

  const blocked = await hub.execute({ text: '/market remove demo --trust', language: 'en' })
  assert.ok(blocked.marketBlocked !== undefined)
  assert.match(blocked.output, /--force/)

  const unknown = await hub.execute({ text: '/not-a-command', language: 'en' })
  assert.equal(unknown.handled, false)

  const interactive = await hub.execute({ text: '/usage', language: 'en' })
  assert.equal(interactive.handled, true)
  assert.match(interactive.output, /interactive/)
})
