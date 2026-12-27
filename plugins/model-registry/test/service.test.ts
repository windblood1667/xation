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
