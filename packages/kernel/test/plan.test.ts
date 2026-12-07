import { test } from 'node:test'
import assert from 'node:assert/strict'

import { planOrder } from '../src/plan.ts'
import type { Plugin } from '../src/types.ts'

function plugin(
  name: string,
  manifest: { provides?: Record<string, string>; requires?: Record<string, string> },
): Plugin {
  return {
    manifest: { name, version: '1.0.0', ...manifest },
    activate() {},
  }
}

const model = plugin('model', { provides: { 'chat-model': '1.0.0' } })
const channel = plugin('channel', { provides: { channel: '1.0.0' } })
const loop = plugin('loop', { requires: { 'chat-model': '^1.0.0', channel: '^1.0.0' } })

test('按依赖排出顺序，同层保持输入顺序', () => {
  const order = planOrder([loop, model, channel]).map((entry) => entry.manifest.name)

  assert.deepEqual(order, ['model', 'channel', 'loop'])
})

test('缺提供者时报出能力名与发起方', () => {
  assert.throws(() => planOrder([loop]), /loop[\s\S]*chat-model/)
})

test('重复提供同一能力被拒绝', () => {
  const modelAgain = plugin('model-again', { provides: { 'chat-model': '1.0.0' } })

  assert.throws(() => planOrder([model, modelAgain]), /chat-model/)
})

test('循环依赖被拒绝并点名所有相关插件', () => {
  const a = plugin('a', { provides: { 'a-cap': '1.0.0' }, requires: { 'b-cap': '^1.0.0' } })
  const b = plugin('b', { provides: { 'b-cap': '1.0.0' }, requires: { 'a-cap': '^1.0.0' } })

  assert.throws(() => planOrder([a, b]), /a[\s\S]*b/)
})

test('隔离的插件互不影响', () => {
  const solo = plugin('solo', { provides: { 'solo-cap': '1.0.0' } })
  const order = planOrder([solo, model]).map((entry) => entry.manifest.name)

  assert.deepEqual(order, ['solo', 'model'])
})
