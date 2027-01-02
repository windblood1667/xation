import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { createRecapRequest } from '../recap-request.ts'
import { resolveSavedProviderTarget, savedProviderOptions } from '../saved-providers.ts'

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

test('savedProviderOptions: 合并 model.providers、model.profiles 与当前提供商并按优先级去重模型', () => {
  const stored = {
    'model.providers': JSON.stringify([
      { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o', 'gpt-4o-mini'] },
      { name: 'CustomNoCatalog', baseUrl: 'http://127.0.0.1:9000/v1', models: [] },
      { name: 'current', baseUrl: 'https://ignored.example/v1', models: ['x'] },
      { name: 'broken', baseUrl: '', models: ['y'] },
    ]),
    'model.profiles': JSON.stringify([
      { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
      { provider: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-haiku-4-5' },
    ]),
    'model.provider': 'anthropic',
    'model.baseUrl': 'https://api.anthropic.com/v1',
    'model.model': 'claude-sonnet-4-5',
  }

  assert.deepEqual(savedProviderOptions(stored), [
    { name: 'OpenAI', models: ['gpt-4o-mini', 'gpt-4o'] },
    { name: 'CustomNoCatalog', models: [] },
    { name: 'Anthropic', models: ['claude-haiku-4-5', 'claude-sonnet-4-5'] },
  ])
  assert.deepEqual(savedProviderOptions({ 'model.providers': '{bad json' }), [])
  assert.deepEqual(savedProviderOptions({}), [])
})

test('resolveSavedProviderTarget: 支持已保存提供商名、显式模型和历史 provider/model', () => {
  const stored = {
    'model.providers': JSON.stringify([
      { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o-mini', 'gpt-4o'] },
      { name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', models: [] },
    ]),
  }

  assert.equal(resolveSavedProviderTarget('current', undefined, stored), null)
  assert.equal(resolveSavedProviderTarget('endpoint', 'm', stored), null)
  assert.equal(resolveSavedProviderTarget('openai', undefined, stored), 'OpenAI/gpt-4o-mini')
  assert.equal(resolveSavedProviderTarget('openai', 'gpt-4o', stored), 'OpenAI/gpt-4o')
  assert.equal(resolveSavedProviderTarget('Local', undefined, stored), null)
  assert.equal(resolveSavedProviderTarget('Local', 'qwen2.5', stored), 'Local/qwen2.5')
  assert.equal(
    resolveSavedProviderTarget('anthropic/claude-haiku-4-5', undefined, stored),
    'anthropic/claude-haiku-4-5',
  )
})

test('recap-request: current、已保存提供商和历史 provider/model 正确透传给 loop.recap', async () => {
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

  const savedWithModel = createRecapRequest(
    settingsClient({
      'recap.provider': 'Anthropic',
      'recap.model': 'claude-haiku-4-5',
      'model.providers': JSON.stringify([
        { name: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', models: ['claude-sonnet-4-5', 'claude-haiku-4-5'] },
      ]),
    }),
    loop,
  )
  assert.equal(await savedWithModel('zh-CN'), '摘要')
  assert.deepEqual(seen[1], {
    method: 'recap',
    payload: { model: 'Anthropic/claude-haiku-4-5' },
  })

  const savedCatalogFallback = createRecapRequest(
    settingsClient({
      'recap.provider': 'OpenAI',
      'model.providers': JSON.stringify([
        { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o-mini'] },
      ]),
    }),
    loop,
  )
  assert.equal(await savedCatalogFallback('zh-CN'), '摘要')
  assert.deepEqual(seen[2], {
    method: 'recap',
    payload: { model: 'OpenAI/gpt-4o-mini' },
  })

  const profileReq = createRecapRequest(
    settingsClient({ 'recap.provider': 'anthropic/claude-haiku-4-5' }),
    loop,
  )
  assert.equal(await profileReq('zh-CN'), '摘要')
  assert.deepEqual(seen[3], {
    method: 'recap',
    payload: { model: 'anthropic/claude-haiku-4-5' },
  })
})
