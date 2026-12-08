import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createPolicy } from '../policy.ts'
import { EMPTY_RULES } from '../permissions.ts'

function decide(mode: 'manual' | 'acceptEdits' | 'plan' | 'auto', kind: 'read' | 'edit' | 'execute' | 'network'): string {
  const policy = createPolicy(mode, () => EMPTY_RULES)
  return policy.decide({ tool: { name: 'x', kind } }).decision
}

test('只读操作在所有模式下都放行', () => {
  for (const mode of ['manual', 'acceptEdits', 'plan', 'auto'] as const) {
    assert.equal(decide(mode, 'read'), 'allow')
  }
})

test('plan 模式拒绝修改与执行', () => {
  assert.equal(decide('plan', 'edit'), 'deny')
  assert.equal(decide('plan', 'execute'), 'deny')
})

test('manual 模式对非只读操作要求确认', () => {
  assert.equal(decide('manual', 'edit'), 'ask')
  assert.equal(decide('manual', 'execute'), 'ask')
})

test('acceptEdits 放行修改，但执行仍要问', () => {
  assert.equal(decide('acceptEdits', 'edit'), 'allow')
  assert.equal(decide('acceptEdits', 'execute'), 'ask')
})

test('auto 模式全部放行', () => {
  assert.equal(decide('auto', 'edit'), 'allow')
  assert.equal(decide('auto', 'execute'), 'allow')
})

test('本会话允许后不再询问', () => {
  const policy = createPolicy('manual', () => EMPTY_RULES)
  assert.equal(policy.decide({ tool: { name: 'write', kind: 'edit' } }).decision, 'ask')
  policy.allowForSession('write')
  assert.equal(policy.decide({ tool: { name: 'write', kind: 'edit' } }).decision, 'allow')
})

test('未知模式被拒绝并给出可选值', () => {
  const policy = createPolicy('manual', () => EMPTY_RULES)
  assert.throws(() => policy.setMode('yolo'), /下一步/)
})
