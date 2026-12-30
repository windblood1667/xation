import { test } from 'node:test'
import assert from 'node:assert/strict'

import { approvalPrompt } from '../approval.ts'

test('审批提示显示工具、原因、参数与四项选择（含永久允许）', () => {
  const prompt = approvalPrompt(
    {
      id: 'a1',
      tool: 'run',
      kind: 'execute',
      args: { command: 'npm', args: ['test'] },
      reason: 'manual 模式需要确认',
    },
    'zh-CN',
  )

  assert.match(prompt.question, /run/)
  assert.match(prompt.question, /manual 模式需要确认/)
  assert.match(prompt.question, /npm/)
  assert.deepEqual(prompt.options, [
    '允许本次',
    '本会话允许相同调用',
    '是，且不再询问 `npm test`',
    '拒绝',
  ])
  assert.deepEqual(prompt.values, ['allow', 'allow-session', 'allow-always', 'deny'])
})

test('审批提示支持英文并清理控制字符', () => {
  const prompt = approvalPrompt(
    {
      id: 'a2',
      tool: 'run',
      kind: 'execute',
      args: { command: 'echo \u001b[31mred' },
      reason: 'review\u0007 asks',
    },
    'en',
  )

  assert.match(prompt.question, /Allow run/)
  assert.doesNotMatch(prompt.question, /\u001b|\u0007/)
  assert.equal(prompt.options[0], 'Allow once')
  assert.match(prompt.options[2] ?? '', /^Yes and don't ask me again for `echo`$/)
  assert.equal(prompt.values[2], 'allow-always')
  assert.equal(prompt.values[3], 'deny')
})

test('审批提示对非命令工具说明本会话允许整个工具', () => {
  const prompt = approvalPrompt(
    {
      id: 'a3',
      tool: 'write',
      kind: 'edit',
      args: { path: 'a.txt', content: 'hi' },
      reason: '需要确认',
    },
    'zh-CN',
  )

  assert.equal(prompt.options[1], '本会话允许此工具')
})

test('审批提示优先展示工具参数里的 reason 并提示可输入意见', () => {
  const prompt = approvalPrompt(
    {
      id: 'a4',
      tool: 'memory_edit',
      kind: 'edit',
      args: {
        scope: 'user',
        action: 'append',
        content: '以后都开篇用头脑风暴然后执行和修改',
        reason: '我把这条“以后都开篇用头脑风暴然后执行和修改”记下来，下次就不会忘，可以吗？',
      },
      reason: 'manual 模式需要确认',
    },
    'zh-CN',
  )

  assert.match(prompt.question, /下次就不会忘，可以吗？/)
  assert.match(prompt.question, /也可以直接输入意见/)
})

