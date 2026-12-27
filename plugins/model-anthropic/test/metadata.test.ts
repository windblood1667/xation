import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createModel } from '../model.ts'
import { effortsForModel } from '../metadata.ts'

test('metadata: Anthropic 旧模型不提供 effort 档位', () => {
  assert.deepEqual(effortsForModel('claude-3-5-sonnet'), [])
  assert.deepEqual(effortsForModel('claude-3-haiku'), [])
})

test('metadata: Anthropic 思考模型提供三档，Opus 4.6 提供五档', () => {
  assert.deepEqual(effortsForModel('claude-sonnet-4-5'), ['low', 'medium', 'high'])
  assert.deepEqual(effortsForModel('claude-3-7-sonnet'), ['low', 'medium', 'high'])
  assert.deepEqual(effortsForModel('claude-opus-4-6'), [
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ])
})

test('metadata: Anthropic 未知兼容模型保留五档回退', () => {
  assert.deepEqual(effortsForModel('custom-claude'), [
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ])
})

test('metadata: Anthropic describe 按当前模型返回 effort 档位', () => {
  const base = { apiKey: 'k' }
  assert.deepEqual(createModel({ ...base, model: 'claude-3-5-sonnet' }).describe?.().efforts, [])
  assert.deepEqual(createModel({ ...base, model: 'claude-opus-4-6' }).describe?.().efforts, [
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ])
})
