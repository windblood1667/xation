import { test } from 'node:test'
import assert from 'node:assert/strict'

import { runSessionConformance } from '../../../contracts/session/testkit.ts'
import { createSessionStore } from '../session.ts'

runSessionConformance('内存会话', () => createSessionStore())

test('内存会话：remove 删除会话', () => {
  const store = createSessionStore()
  store.append({ sessionId: 'a', record: { role: 'user', content: '好', at: 1 } })

  assert.deepEqual(store.remove({ sessionId: 'a' }), { removed: true })
  assert.equal(store.load({ sessionId: 'a' }), null)
  assert.deepEqual(store.remove({ sessionId: 'a' }), { removed: false })
})

test('内存会话：describe 报告能力名和方法', () => {
  assert.deepEqual(createSessionStore().describe(), {
    capability: 'session-memory',
    version: '1.0.0',
    methods: ['append', 'load', 'latest', 'list', 'remove', 'describe'],
  })
})
