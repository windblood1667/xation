import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { createRecapRequest } from '../recap-request.ts'
import { savedModelProfiles } from '../interactive/settings-panel.ts'

function settingsClient(values: Record<string, string>): Client {
  return {
    async call(method: string) {
      if (method === 'all') return values
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

test('savedModelProfiles: 从 model.profiles 提取去重后的 provider/model 列表', () => {
  const raw = JSON.stringify([
    { provider: 'openai', model: 'gpt-4o-mini' },
    { provider: ' anthropic ', model: ' claude-haiku-4-5 ' },
    { provider: 'openai', model: 'gpt-4o-mini' },
    { provider: '', model: 'broken' },
    { provider: 'broken', model: '' },
  ])
  assert.deepEqual(savedModelProfiles(raw), [
    'openai/gpt-4o-mini',
    'anthropic/claude-haiku-4-5',
  ])
  assert.deepEqual(savedModelProfiles('{bad json'), [])
  assert.deepEqual(savedModelProfiles(undefined), [])
})

test('recap-request: current 不传 model，已保存 provider/model 透传给 loop.recap', async () => {
  const seen: Array<{ method: string; payload: unknown }> = []
  const loop: Client = {
    async call(method: string, payload?: unknown) {
      seen.push({ method, payload })
      return '摘要'
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }

  const currentReq = createRecapRequest(settingsClient({ 'recap.provider': 'current' }), loop)
  assert.equal(await currentReq('zh-CN'), '摘要')
  assert.deepEqual(seen[0], { method: 'recap', payload: {} })

  const profileReq = createRecapRequest(
    settingsClient({ 'recap.provider': 'anthropic/claude-haiku-4-5' }),
    loop,
  )
  assert.equal(await profileReq('zh-CN'), '摘要')
  assert.deepEqual(seen[1], {
    method: 'recap',
    payload: { model: 'anthropic/claude-haiku-4-5' },
  })
})
