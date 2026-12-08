import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createPolicy } from '../policy.ts'
import { EMPTY_RULES } from '../permissions.ts'

async function decide(
  mode: 'manual' | 'acceptEdits' | 'plan' | 'auto',
  kind: 'read' | 'edit' | 'execute' | 'network',
): Promise<string> {
  const policy = createPolicy(mode, () => EMPTY_RULES)
  return (await policy.decide({ tool: { name: 'x', kind } })).decision
}

test('只读操作在所有模式下都放行', async () => {
  for (const mode of ['manual', 'acceptEdits', 'plan', 'auto'] as const) {
    assert.equal(await decide(mode, 'read'), 'allow')
  }
})

test('plan 模式拒绝修改与执行', async () => {
  assert.equal(await decide('plan', 'edit'), 'deny')
  assert.equal(await decide('plan', 'execute'), 'deny')
})

test('manual 模式对非只读操作要求确认', async () => {
  assert.equal(await decide('manual', 'edit'), 'ask')
  assert.equal(await decide('manual', 'execute'), 'ask')
})

test('acceptEdits 放行修改，但执行仍要问', async () => {
  assert.equal(await decide('acceptEdits', 'edit'), 'allow')
  assert.equal(await decide('acceptEdits', 'execute'), 'ask')
})

test('auto 模式没有审批器时保持放行（兼容默认装配）', async () => {
  assert.equal(await decide('auto', 'edit'), 'allow')
  assert.equal(await decide('auto', 'execute'), 'allow')
})

test('auto 模式把非只读操作交给审批器', async () => {
  const policy = createPolicy('auto', () => EMPTY_RULES, async () => ({
    decision: 'deny',
    reason: '审批器拒绝',
  }))
  assert.equal((await policy.decide({ tool: { name: 'write', kind: 'edit' } })).decision, 'deny')
  assert.equal((await policy.decide({ tool: { name: 'read', kind: 'read' } })).decision, 'allow')
})

test('本会话允许后不再询问', async () => {
  const policy = createPolicy('manual', () => EMPTY_RULES)
  assert.equal((await policy.decide({ tool: { name: 'write', kind: 'edit' } })).decision, 'ask')
  policy.allowForSession('write')
  assert.equal((await policy.decide({ tool: { name: 'write', kind: 'edit' } })).decision, 'allow')
})

test('未知模式被拒绝并给出可选值', () => {
  const policy = createPolicy('manual', () => EMPTY_RULES)
  assert.throws(() => policy.setMode('yolo'), /下一步/)
})
