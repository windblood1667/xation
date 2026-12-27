import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel } from '../model.ts'
import { effortsForModel } from '../metadata.ts'

test('metadata: OpenAI 推理模型返回三档 effort', () => {
  assert.deepEqual(effortsForModel('o1'), ['low', 'medium', 'high'])
  assert.deepEqual(effortsForModel('o3-mini'), ['low', 'medium', 'high'])
  assert.deepEqual(effortsForModel('gpt-5.1'), ['low', 'medium', 'high'])
  assert.deepEqual(effortsForModel('gpt-5-codex'), ['low', 'medium', 'high'])
})

test('metadata: OpenAI 非推理模型不提供 effort 档位', () => {
  assert.deepEqual(effortsForModel('gpt-4o'), [])
  assert.deepEqual(effortsForModel('gpt-4.1-mini'), [])
  assert.deepEqual(effortsForModel('gpt-3.5-turbo'), [])
})

test('metadata: OpenAI 未知兼容模型保留三档回退', () => {
  assert.deepEqual(effortsForModel('custom-model'), ['low', 'medium', 'high'])
})

test('metadata: describe 按当前模型返回 effort 档位', () => {
  const base = { baseUrl: 'http://example.test/v1', apiKey: 'k' }
  assert.deepEqual(createModel({ ...base, model: 'gpt-4o' }).describe?.().efforts, [])
  assert.deepEqual(createModel({ ...base, model: 'o3-mini' }).describe?.().efforts, [
    'low',
    'medium',
    'high',
  ])
})
