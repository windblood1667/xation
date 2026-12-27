import assert from 'node:assert/strict'
import { test } from 'node:test'

import { subagentCopy } from '../copy.ts'

test('子代理英文界面提示不包含中文', () => {
  const copy = subagentCopy('en')
  const messages = [
    copy.subagentMissingTask,
    copy.subagentNoAnswer,
    copy.skillMissing('demo', 'read'),
    copy.unknownTool('missing'),
    copy.denied('policy'),
    copy.approvalUnavailable('reviewer', 'edit', 'manual'),
    copy.toolFailed('boom'),
  ]
  assert.ok(messages.every((message) => !/\p{Script=Han}/u.test(message)))
})

test('子代理中文界面保留原文', () => {
  const copy = subagentCopy('zh-CN')
  assert.equal(copy.subagentNoAnswer, '子代理没有返回内容。')
  assert.match(copy.approvalUnavailable('reviewer', 'edit', 'manual'), /交互审批/)
})
