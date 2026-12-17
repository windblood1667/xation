import assert from 'node:assert/strict'
import { test } from 'node:test'

import { loopCopy } from '../copy.ts'

test('主循环英文界面提示不包含中文', () => {
  const copy = loopCopy('en')
  const messages = [
    copy.promptHookBlocked('exit 2'),
    copy.compactNoWindow,
    copy.compactSummarized(copy.compactSourceUsage, 3),
    copy.toolHookBlocked('write', 'exit 2'),
    copy.subagentMissingTask,
    copy.subagentNoAnswer,
    copy.skillMissing('demo', 'read'),
    copy.askMissingQuestion,
    copy.askCancelled,
    copy.askNoAnswer,
    copy.unknownTool('missing'),
    copy.denied('policy'),
    copy.deniedByUser('write'),
    copy.toolFailed('boom'),
    copy.toolCallLimit,
  ]
  assert.ok(messages.every((message) => !/\p{Script=Han}/u.test(message)))
})

test('主循环中文界面保留原文', () => {
  const copy = loopCopy('zh-CN')
  assert.match(copy.compactNoWindow, /当前模型没有报告上下文窗口/)
  assert.equal(copy.deniedByUser('write'), '已拒绝：用户没有允许执行 write')
})
