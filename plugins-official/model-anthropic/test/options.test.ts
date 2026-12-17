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
