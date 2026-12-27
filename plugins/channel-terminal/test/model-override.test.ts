import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  clearModelOverrideSettings,
  modelOverridePresent,
  modelOverrideSettings,
  parseSessionModelCommand,
} from '../model-override.ts'

const profile = {
  provider: 'Work',
  baseUrl: 'https://session.example/v1',
  apiKey: 'session-key',
  model: 'session-model',
  protocol: 'responses' as const,
  verified: false,
  contextWindow: 64000,
}

test('session override 写入独立键，不改活动连接键', () => {
  const entries = Object.fromEntries(
    modelOverrideSettings(profile).map((item) => [item.key, item.value]),
  )
  assert.equal(entries['model.override.provider'], 'Work')
  assert.equal(entries['model.override.baseUrl'], 'https://session.example/v1')
  assert.equal(entries['model.override.apiKey'], 'session-key')
  assert.equal(entries['model.override.model'], 'session-model')
  assert.equal(entries['model.override.protocol'], 'responses')
  assert.equal(entries['model.override.contextWindow'], '64000')
  assert.equal(entries['model.baseUrl'], undefined)
  assert.equal(modelOverridePresent(entries), true)
})

test('session 命令解析：状态、清除、切换与普通模型命令区分', () => {
  assert.deepEqual(parseSessionModelCommand('--session'), { kind: 'status' })
  assert.deepEqual(parseSessionModelCommand('session'), { kind: 'status' })
  assert.deepEqual(parseSessionModelCommand('--session off'), { kind: 'clear' })
  assert.deepEqual(parseSessionModelCommand('session clear'), { kind: 'clear' })
  assert.deepEqual(parseSessionModelCommand('--session work/gpt-4o'), {
    kind: 'switch',
    query: 'work/gpt-4o',
  })
  assert.deepEqual(parseSessionModelCommand('session gpt-4o'), {
    kind: 'switch',
    query: 'gpt-4o',
  })
  assert.deepEqual(parseSessionModelCommand('work/gpt-4o'), { kind: 'not-session' })
  assert.deepEqual(parseSessionModelCommand('protocol responses'), { kind: 'not-session' })
})

test('session override 清理键覆盖所有覆盖字段', () => {
  const cleared = clearModelOverrideSettings()
  assert.deepEqual(
    cleared.map((item) => item.key).sort(),
    [
      'model.override.apiKey',
      'model.override.baseUrl',
      'model.override.contextWindow',
      'model.override.model',
      'model.override.protocol',
      'model.override.provider',
    ],
  )
  assert.ok(cleared.every((item) => item.value === ''))
  assert.equal(modelOverridePresent(Object.fromEntries(cleared.map((item) => [item.key, item.value]))), false)
})
