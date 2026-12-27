import { test } from 'node:test'
import assert from 'node:assert/strict'

import { WorkflowSession } from '../workflow-session.ts'

test('workflow-session: 自动命名、落盘并停止重复捕获', async () => {
  const saved: Array<{ name: string; content: string; language: string; updatedAt: number }> = []
  const persist = async (name: string, content: string, language: string, updatedAt: number) => {
    saved.push({ name, content, language, updatedAt })
  }

  const workflow = new WorkflowSession()
  workflow.begin()
  const name = workflow.ensureName()
  assert.ok(name)
  assert.match(name, /^plan-\d{8}-\d{6}$/)
  assert.equal(workflow.ensureName(), name)

  const result = await workflow.complete('第一步：调查\n第二步：修改', 'zh-CN', persist)
  assert.equal(result, name)
  assert.equal(saved.length, 1)
  assert.equal(saved[0]?.name, name)
  assert.equal(saved[0]?.content, '第一步：调查\n第二步：修改')
  assert.equal(saved[0]?.language, 'zh-CN')
  assert.equal(typeof saved[0]?.updatedAt, 'number')
  assert.equal(workflow.capture, false)

  assert.equal(await workflow.complete('不应覆盖', 'zh-CN', persist), null)
  assert.equal(saved.length, 1)
})

test('workflow-session: 激活已有计划或停止捕获', () => {
  const workflow = new WorkflowSession()
  workflow.activate('release')
  assert.equal(workflow.name, 'release')
  assert.equal(workflow.capture, false)

  workflow.begin()
  assert.equal(workflow.capture, true)
  workflow.stop()
  assert.equal(workflow.capture, false)
})
