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

test('计划模式切换由策略插件负责，并能恢复或进入执行', () => {
  const policy = createPolicy('manual', () => EMPTY_RULES)
  assert.deepEqual(policy.enterPlan(), { mode: 'plan', previousMode: 'manual' })
  assert.equal(policy.isPlanMode(), true)
  assert.deepEqual(policy.leavePlan(), { mode: 'manual' })
  assert.equal(policy.isPlanMode(), false)

  policy.enterPlan()
  assert.deepEqual(policy.beginPlanExecution(), { mode: 'acceptEdits' })
  assert.equal(policy.isPlanMode(), false)
})

test('manual 模式对非只读操作要求确认', async () => {
  assert.equal(await decide('manual', 'edit'), 'ask')
  assert.equal(await decide('manual', 'execute'), 'ask')
})

test('acceptEdits 放行修改，但执行仍要问', async () => {
  assert.equal(await decide('acceptEdits', 'edit'), 'allow')
  assert.equal(await decide('acceptEdits', 'execute'), 'ask')
})

test('auto 模式没有审批器时直接放行，不弹人工审批', async () => {
  assert.equal(await decide('auto', 'edit'), 'allow')
  assert.equal(await decide('auto', 'execute'), 'allow')
})

test('auto 模式审批器只返回放行或拒绝，不会产生人工确认', async () => {
  const allowed = createPolicy('auto', () => EMPTY_RULES, async () => ({
    decision: 'allow',
    reason: '审批器放行',
  }))
  assert.equal(
    (await allowed.decide({ tool: { name: 'run', kind: 'execute' } })).decision,
    'allow',
  )
  const denied = createPolicy('auto', () => EMPTY_RULES, async () => ({
    decision: 'deny',
    reason: '审批器拒绝',
  }))
  assert.equal(
    (await denied.decide({ tool: { name: 'run', kind: 'execute' } })).decision,
    'deny',
  )
})

test('auto 模式把非只读操作、参数与上下文交给审批器', async () => {
  let seen = ''
  const policy = createPolicy('auto', () => EMPTY_RULES, async (_tool, _kind, args, context) => {
    seen = `${JSON.stringify(args)}|${context ?? ''}`
    return { decision: 'deny', reason: '审批器拒绝' }
  })
  assert.equal(
    (
      await policy.decide({
        tool: { name: 'write', kind: 'edit' },
        args: { path: 'a.txt' },
        context: '用户要求修改 a.txt',
      })
    ).decision,
    'deny',
  )
  assert.equal((await policy.decide({ tool: { name: 'read', kind: 'read' } })).decision, 'allow')
  assert.match(seen, /a\.txt/)
  assert.match(seen, /用户要求修改 a\.txt/)
})

test('本会话允许后不再询问', async () => {
  const policy = createPolicy('manual', () => EMPTY_RULES)
  assert.equal((await policy.decide({ tool: { name: 'write', kind: 'edit' } })).decision, 'ask')
  policy.allowForSession('write')
  assert.equal((await policy.decide({ tool: { name: 'write', kind: 'edit' } })).decision, 'allow')
})

test('本会话允许命令时只放行相同参数，不放行全部 execute', async () => {
  const policy = createPolicy('manual', () => EMPTY_RULES)
  const allowed = { command: 'npm', args: ['test'] }

  assert.equal(
    (
      await policy.decide({
        tool: { name: 'run', kind: 'execute' },
        args: allowed,
      })
    ).decision,
    'ask',
  )

  policy.allowForSession({
    name: 'run',
    kind: 'execute',
    args: allowed,
    scope: 'session-a',
  })

  assert.equal(
    (
      await policy.decide({
        tool: { name: 'run', kind: 'execute' },
        args: { args: ['test'], command: 'npm' },
        scope: 'session-a',
      })
    ).decision,
    'allow',
  )
  assert.equal(
    (
      await policy.decide({
        tool: { name: 'run', kind: 'execute' },
        args: allowed,
        scope: 'session-b',
      })
    ).decision,
    'ask',
  )
  assert.equal(
    (
      await policy.decide({
        tool: { name: 'run', kind: 'execute' },
        args: { command: 'rm', args: ['-rf', 'dist'] },
        scope: 'session-a',
      })
    ).decision,
    'ask',
  )
})

test('本会话允许修改时绑定当前会话与工作区', async () => {
  const policy = createPolicy('manual', () => EMPTY_RULES)
  policy.allowForSession({
    name: 'write',
    kind: 'edit',
    args: { path: 'a.txt' },
    scope: 'session-a',
  })

  assert.equal(
    (
      await policy.decide({
        tool: { name: 'write', kind: 'edit' },
        args: { path: 'b.txt' },
        scope: 'session-a',
      })
    ).decision,
    'allow',
  )
  assert.equal(
    (
      await policy.decide({
        tool: { name: 'write', kind: 'edit' },
        args: { path: 'b.txt' },
        scope: 'session-b',
      })
    ).decision,
    'ask',
  )
})

test('未知模式被拒绝并给出可选值', () => {
  const policy = createPolicy('manual', () => EMPTY_RULES)
  assert.throws(() => policy.setMode('yolo'), /./)
})

test('deny 策略拒绝所有工具调用，包括只读操作', async () => {
  const policy = createPolicy('deny', () => ({ allow: ['read', 'write'], ask: [], deny: [] }))
  assert.equal((await policy.decide({ tool: { name: 'read', kind: 'read' } })).decision, 'deny')
  assert.equal((await policy.decide({ tool: { name: 'write', kind: 'edit' } })).decision, 'deny')
  assert.equal((await policy.decide({ tool: { name: 'run', kind: 'execute' } })).decision, 'deny')
})
