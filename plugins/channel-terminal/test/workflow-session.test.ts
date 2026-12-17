import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { loadPlanState, readPlan } from '../plans.ts'
import { WorkflowSession } from '../workflow-session.ts'

test('workflow-session: 自动命名、落盘并停止重复捕获', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-workflow-'))
  process.env['XATION_PLAN_DIR'] = dir

  try {
    const workflow = new WorkflowSession()
    workflow.begin()
    const name = workflow.ensureName()
    assert.ok(name)
    assert.equal(workflow.ensureName(), name)

    const saved = workflow.complete('第一步：调查\n第二步：修改', 'zh-CN')
    assert.equal(saved, name)
    assert.equal(readPlan(name, dir), '第一步：调查\n第二步：修改\n')
    const state = loadPlanState(dir)
    assert.equal(state?.name, name)
    assert.equal(state?.status, 'draft')
    assert.equal(typeof state?.updatedAt, 'number')
    assert.equal(workflow.capture, false)
    assert.equal(workflow.complete('不应覆盖', 'zh-CN'), null)
    assert.equal(readPlan(name, dir), '第一步：调查\n第二步：修改\n')
  } finally {
    delete process.env['XATION_PLAN_DIR']
    rmSync(dir, { recursive: true, force: true })
  }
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
