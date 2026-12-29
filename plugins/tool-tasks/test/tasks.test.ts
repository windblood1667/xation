import assert from 'node:assert/strict'
import test from 'node:test'

import { createTaskTools, formatTaskSummary, parseTaskSteps } from '../tasks.ts'

test('parseTaskSteps accepts valid steps and formats summary percentage', () => {
  const steps = parseTaskSteps([
    { title: '检查结构', status: 'done' },
    { title: '实现功能', status: 'in_progress' },
    { title: '补测试', status: 'pending' },
    { title: '忽略项', status: 'skipped' },
  ])
  assert.equal(steps.length, 4)
  const summary = formatTaskSummary(steps)
  assert.match(summary, /2\/4（50%）/)
  assert.match(summary, /当前：实现功能/)
  assert.match(summary, /✓ 检查结构/)
  assert.match(summary, /▸ 实现功能/)
  assert.match(summary, /○ 补测试/)
  assert.match(summary, /– 忽略项/)
})

test('createTaskTools validates input and returns actionable errors', () => {
  const tools = createTaskTools()
  assert.equal(tools.list()[0]?.name, 'update_tasks')
  assert.throws(() => tools.call({ name: 'update_tasks', args: { steps: [] } }), /下一步/)
  assert.throws(
    () => tools.call({ name: 'update_tasks', args: { steps: [{ title: 'A', status: 'weird' }] } }),
    /下一步/,
  )
  assert.throws(() => tools.call({ name: 'nope', args: {} }), /下一步/)
})
