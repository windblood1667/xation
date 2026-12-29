import assert from 'node:assert/strict'
import test from 'node:test'

import { applyEvent, initialState } from '../src/store.ts'

test('tasks state defaults collapsed and clears on tasks.clear and history reset', () => {
  let state = initialState('inline')
  assert.deepEqual(state.tasks, [])
  assert.equal(state.expandTasks, false)

  state = applyEvent(state, {
    type: 'tasks',
    items: [
      { title: '设计边界', status: 'done' },
      { title: '实现功能', status: 'in_progress' },
      { title: '补测试', status: 'pending' },
    ],
  })
  assert.equal(state.tasks.length, 3)
  assert.equal(state.expandTasks, false)

  state = applyEvent(state, { type: 'tasks.toggle' })
  assert.equal(state.expandTasks, true)

  state = applyEvent(state, { type: 'tasks.clear' })
  assert.deepEqual(state.tasks, [])
  assert.equal(state.expandTasks, false)

  state = applyEvent(state, {
    type: 'tasks',
    items: [{ title: '临时步骤', status: 'in_progress' }],
  })
  state = applyEvent(state, { type: 'history', messages: [] })
  assert.deepEqual(state.tasks, [])
  assert.equal(state.expandTasks, false)
})
