import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DependencyError, PluginFailure } from '../src/errors.ts'

test('失败的错误可被程序判别，信息包含谁失败与下一步', () => {
  const error = new PluginFailure('plugin-a', new Error('boom'))

  assert.equal(error.code, 'PLUGIN_FAILURE')
  assert.equal(error.name, 'PluginFailure')
  assert.ok(error instanceof Error)
  assert.match(error.message, /plugin-a/)
  assert.match(error.message, /boom/)
  assert.match(error.message, /下一步/)
})

test('依赖错误点名缺失的能力和发起方', () => {
  const error = new DependencyError('plugin-b', 'chat-model', '缺失提供者')

  assert.equal(error.code, 'DEPENDENCY_ERROR')
  assert.equal(error.plugin, 'plugin-b')
  assert.equal(error.capability, 'chat-model')
  assert.match(error.message, /plugin-b/)
  assert.match(error.message, /chat-model/)
  assert.match(error.message, /下一步/)
})
