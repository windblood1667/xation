import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { createCommandHub } from '../commands.ts'
import { createCommandRegistry } from '../registry.ts'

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

test('command-hub: 开放注册转发外部命令、拒绝冲突、断线自动清理', async () => {
  const closed: string[] = []
  const registry = createCommandRegistry((owner, _binding) => ({
    client: stub((_method, payload) => ({
      handled: true,
      output: `from:${owner}:${String((payload as { text?: unknown }).text ?? '')}`,
    })),
    close: () => {
      closed.push(owner)
    },
  }))

  const controller = new AbortController()
  const iter = registry.attach(
    {
      owner: 'demo-plugin',
      commands: ['/demo'],
      binding: { address: 'tcp:127.0.0.1:9', token: 'tok' },
    },
    controller.signal,
  )[Symbol.asyncIterator]()
  const first = await iter.next()
  assert.equal(first.done, false)

  await assert.rejects(async () => {
    const conflict = registry.attach({
      owner: 'other-plugin',
      commands: ['/demo'],
      binding: { address: 'tcp:127.0.0.1:10', token: 'tok2' },
    })[Symbol.asyncIterator]()
    await conflict.next()
  }, /已被 demo-plugin 占用/)

  const hub = createCommandHub({ host: stub(() => []), registry })
  const routed = await hub.execute({ text: '/demo hello', language: 'en' })
  assert.equal(routed.handled, true)
  assert.equal(routed.output, 'from:demo-plugin:/demo hello')

  const missingLoop = await hub.execute({ text: '/storage', language: 'en' })
  assert.equal(missingLoop.handled, true)
  assert.match(missingLoop.output, /loop-basic/)

  controller.abort()
  await iter.next()
  assert.equal(registry.find('/demo'), undefined)
  assert.deepEqual(closed, ['demo-plugin'])

  const unknown = await hub.execute({ text: '/demo', language: 'en' })
  assert.equal(unknown.handled, false)
})

test('command-hub: 统一处理 /plugins /mode /storage /status 与待命状态展示', async () => {
  const hub = createCommandHub({
    loop: stub((method) => {
      if (method === 'sessionBackends') return { available: ['jsonl', 'tree'], default: 'jsonl' }
      if (method === 'sessionStorage') return { storage: 'jsonl' }
      return { exists: false }
    }),
    model: stub(() => ({ model: 'fake', contextWindow: 8192 })),
    tools: stub(() => []),
    policy: stub(() => ({ rules: { allow: [], ask: [], deny: [] }, warnings: [] })),
    mode: stub((method) => {
      if (method === 'current') return { name: 'steady', tools: 'all', policy: 'ask', memory: true, isPlan: false }
      if (method === 'set') return { mode: { name: 'steady', isPlan: false }, warnings: [] }
      return { current: 'steady', modes: [], warnings: [] }
    }),
    host: stub(() => [
      { name: 'live', version: '1.0.0', state: 'active', requires: { host: '^1.0.0' } },
      { name: 'lazy', version: '1.0.0', state: 'standby' },
    ]),
    settings: stub(() => ({})),
    workspace: stub(() => ({ workspace: '/tmp/ws', trusted: true, trustPath: '/tmp/trust.json' })),
    modelProfiles: stub(() => ({ handled: false, output: '' })),
  })

  const enPlugins = await hub.execute({ text: '/plugins', language: 'en' })
  assert.match(enPlugins.output, /live@1\.0\.0 ✓/)
  assert.match(enPlugins.output, /requires: host@\^1\.0\.0/)
  assert.match(enPlugins.output, /lazy@1\.0\.0 ○ standby/)
  assert.doesNotMatch(enPlugins.output, /provides:/)

  const zhPlugins = await hub.execute({ text: '/plugins', language: 'zh-CN' })
  assert.match(zhPlugins.output, /lazy@1\.0\.0 ○ 待命/)

  const enStatus = await hub.execute({ text: '/status', language: 'en' })
  assert.match(enStatus.output, /1\/2 active \(1 standby\)/)
  assert.doesNotMatch(enStatus.output, /Inactive plugins:/)

  const zhStatus = await hub.execute({ text: '/status', language: 'zh-CN' })
  assert.match(zhStatus.output, /1\/2 运行中（1 待命）/)
  assert.doesNotMatch(zhStatus.output, /未运行插件：/)

  const storage = await hub.execute({ text: '/storage', language: 'en' })
  assert.match(storage.output, /Available: linear, tree/)

  const interactive = await hub.execute({ text: '/usage', language: 'en' })
  assert.equal(interactive.handled, true)
  assert.match(interactive.output, /interactive/)
})
