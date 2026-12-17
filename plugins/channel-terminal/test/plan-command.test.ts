import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parsePlanCommand } from '../workflow-command.ts'

test('plan-command: 进入、任务、批准和继续命令解析', () => {
  assert.deepEqual(parsePlanCommand(''), { kind: 'enter', value: '' })
  assert.deepEqual(parsePlanCommand('修复登录'), { kind: 'task', value: '修复登录' })
  assert.deepEqual(parsePlanCommand('new 修复登录'), {
    kind: 'new',
    value: '修复登录',
  })
  assert.deepEqual(parsePlanCommand('approve release'), {
    kind: 'approve',
    value: 'release',
  })
  assert.deepEqual(parsePlanCommand('resume'), { kind: 'resume', value: '' })
})

test('plan-command: 列表、状态、完成和删除命令解析', () => {
  assert.deepEqual(parsePlanCommand('list'), { kind: 'list', value: '' })
  assert.deepEqual(parsePlanCommand('status'), { kind: 'status', value: '' })
  assert.deepEqual(parsePlanCommand('done release'), {
    kind: 'done',
    value: 'release',
  })
  assert.deepEqual(parsePlanCommand('delete release'), {
    kind: 'delete',
    value: 'release',
  })
})
