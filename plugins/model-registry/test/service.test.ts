import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { createModelRegistry } from '../service.ts'

function fakeSettings(initial: Record<string, string> = {}): { client: Client; data: Record<string, string> } {
  const data: Record<string, string> = { ...initial }
  const client: Client = {
    async call(method, payload) {
      if (method === 'all') return { ...data }
      if (method === 'set') {
        const input = payload as { key: string; value: string }
        data[input.key] = input.value
        return { ok: true }
      }
      throw new Error(`未知方法：${method}。下一步：检查测试桩`)
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  return { client, data }
}

function fakeModel(): Client {
  return {
    async call(method) {
      if (method === 'describe') return { model: 'm1', efforts: ['low', 'high'] }
      return {}
    },
    async *stream() {
      yield { type: 'text', text: 'ok' }
      yield { type: 'done', reason: 'stop' }
    },
    close() {},
  }
}

test('model-registry: 启动清理残留覆盖、支持保存切换、会话覆盖与删除', async () => {
  const settings = fakeSettings({ 'model.override.model': 'stale' })
  const registry = createModelRegistry({
    settings: settings.client,
    model: fakeModel(),
    env: {},
  })

  const initial = await registry.state()
  assert.equal(settings.data['model.override.model'], '')
  assert.deepEqual(initial.effortLevels, ['auto', 'low', 'high'])

  const saved = await registry.saveAndActivate(
    {
      provider: 'work',
      baseUrl: 'https://example.test/v1',
      apiKey: 'k1',
      model: 'alpha',
      protocol: 'auto',
      verified: true,
    },
    'en',
  )
  assert.equal(saved.active.model, 'alpha')
  assert.equal(settings.data['model.model'], 'alpha')

  const overridden = await registry.sessionCommand({ rest: '--session beta', language: 'en' })
  assert.equal(overridden.handled, true)
  assert.equal(overridden.state.active.model, 'beta')
  assert.equal(overridden.state.sessionOverride?.model, 'beta')

  const cleared = await registry.clearSessionOverride()
  assert.equal(cleared.active.model, 'alpha')
  assert.equal(cleared.sessionOverride, null)

  const deleted = await registry.deleteModel(
    { provider: 'work', baseUrl: 'https://example.test/v1', model: 'alpha' },
    new AbortController().signal,
  )
  assert.equal(deleted.deactivated, true)
  assert.equal(deleted.state.active.model, '')
})

test('model-registry: 开放协议清单来自 backends、校验 setProtocol 并委托 discover（支持回退）', async () => {
  const settings = fakeSettings()
  const calls: Array<{ method: string; payload: unknown }> = []
  let discoverMode: 'supported' | 'unsupported' = 'supported'

  const model: Client = {
    async call(method, payload) {
      calls.push({ method, payload })
      if (method === 'backends') return { protocols: ['auto', 'chat-completions', 'anthropic', 'custom-x'] }
      if (method === 'describe') return { model: 'm1', efforts: ['low', 'high'] }
      if (method === 'discover') {
        if (discoverMode === 'supported') return { supported: true, models: ['delegated-model'] }
        return { supported: false, models: [] }
      }
      return {}
    },
    async *stream() {
      yield { type: 'text', text: 'ok' }
      yield { type: 'done', reason: 'stop' }
    },
    close() {},
  }

  const registry = createModelRegistry({ settings: settings.client, model, env: {} })
  const state = await registry.state()
  assert.deepEqual(state.availableProtocols, ['auto', 'chat-completions', 'anthropic', 'custom-x'])

  await registry.saveAndActivate(
    {
      provider: 'claude',
      baseUrl: 'https://example.test/v1',
      apiKey: 'k',
      model: 'claude-test',
      protocol: 'anthropic',
      verified: true,
    },
    'en',
  )
  const switched = await registry.setProtocol('custom-x')
  assert.equal(switched.ok, true)
  assert.equal(switched.protocol, 'custom-x')
  assert.equal(settings.data['model.protocol'], 'custom-x')

  const rejected = await registry.setProtocol('not-installed')
  assert.equal(rejected.ok, false)

  const discovered = await registry.discover(
    { baseUrl: 'https://example.test/v1', apiKey: 'k', protocol: 'anthropic' },
    new AbortController().signal,
  )
  assert.deepEqual(discovered, ['delegated-model'])
  assert.deepEqual(calls.find((c) => c.method === 'discover')?.payload, {
    baseUrl: 'https://example.test/v1',
    apiKey: 'k',
    protocol: 'anthropic',
  })

  discoverMode = 'unsupported'
  const fallback = await registry.discover(
    { baseUrl: 'not-a-url', apiKey: 'k', protocol: 'custom-x' },
    new AbortController().signal,
  )
  assert.deepEqual(fallback, [])
})
