import { test } from 'node:test'
import assert from 'node:assert/strict'

import { resolveOpenAiModelOptions } from '../options.ts'

test('options: session override 覆盖已保存连接但不覆盖环境变量', () => {
  const stored = {
    'model.baseUrl': 'https://saved.example/v1',
    'model.apiKey': 'saved-key',
    'model.model': 'saved-model',
    'model.protocol': 'responses',
    'model.contextWindow': '64000',
    'model.override.baseUrl': 'https://session.example/v1',
    'model.override.apiKey': 'session-key',
    'model.override.model': 'session-model',
    'model.override.protocol': 'chat-completions',
    'model.override.contextWindow': '32000',
  }
  const resolved = resolveOpenAiModelOptions(stored, {})
  assert.equal(resolved.baseUrl, 'https://session.example/v1')
  assert.equal(resolved.apiKey, 'session-key')
  assert.equal(resolved.model, 'session-model')
  assert.equal(resolved.protocol, 'chat-completions')
  assert.equal(resolved.contextWindow, 32000)

  const pinned = resolveOpenAiModelOptions(stored, {
    XATION_BASE_URL: 'https://env.example/v1',
    XATION_MODEL: 'env-model',
  })
  assert.equal(pinned.baseUrl, 'https://env.example/v1')
  assert.equal(pinned.model, 'env-model')
})

test('options: 空的 session override 不生效', () => {
  const resolved = resolveOpenAiModelOptions(
    {
      'model.baseUrl': 'https://saved.example/v1',
      'model.model': 'saved-model',
      'model.override.baseUrl': '',
      'model.override.model': '',
    },
    {},
  )
  assert.equal(resolved.baseUrl, 'https://saved.example/v1')
  assert.equal(resolved.model, 'saved-model')
})
