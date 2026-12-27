import { test } from 'node:test'
import assert from 'node:assert/strict'

import { resolveAnthropicOptions } from '../options.ts'

test('Anthropic 模型读取保存的活动连接', () => {
  assert.deepEqual(
    resolveAnthropicOptions(
      {
        'model.baseUrl': 'https://anthropic.example/v1',
        'model.apiKey': 'stored-key',
        'model.model': 'claude-test',
        'model.contextWindow': '180000',
      },
      {},
    ),
    {
      baseUrl: 'https://anthropic.example/v1',
      apiKey: 'stored-key',
      model: 'claude-test',
      contextWindow: 180000,
      timeoutMs: 60000,
    },
  )
})

test('session override 覆盖已保存连接但不覆盖环境变量', () => {
  const stored = {
    'model.baseUrl': 'https://saved.example/v1',
    'model.apiKey': 'saved-key',
    'model.model': 'claude-saved',
    'model.contextWindow': '180000',
    'model.override.baseUrl': 'https://session.example/v1',
    'model.override.apiKey': 'session-key',
    'model.override.model': 'claude-opus-4-6',
    'model.override.contextWindow': '240000',
  }
  const resolved = resolveAnthropicOptions(stored, {})
  assert.equal(resolved.baseUrl, 'https://session.example/v1')
  assert.equal(resolved.apiKey, 'session-key')
  assert.equal(resolved.model, 'claude-opus-4-6')
  assert.equal(resolved.contextWindow, 240000)

  const pinned = resolveAnthropicOptions(stored, { XATION_MODEL: 'claude-env' })
  assert.equal(pinned.model, 'claude-env')
})

test('Anthropic 模型保留官方默认地址与环境变量优先', () => {
  assert.equal(resolveAnthropicOptions({}, {}).baseUrl, 'https://api.anthropic.com/v1')
  const options = resolveAnthropicOptions(
    { 'model.baseUrl': 'https://saved.example/v1', 'model.model': 'saved' },
    {
      XATION_BASE_URL: 'https://env.example/v1',
      XATION_MODEL: 'env',
      XATION_CONTEXT_WINDOW: '250000',
    },
  )
  assert.equal(options.baseUrl, 'https://env.example/v1')
  assert.equal(options.model, 'env')
  assert.equal(options.contextWindow, 250000)
})
