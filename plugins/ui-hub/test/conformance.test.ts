import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createUiRegistry } from '../registry.ts'

test('ui 契约一致性：注册、替换、快照顺序与注销', () => {
  const registry = createUiRegistry()
  registry.registerComponent({
    owner: 'demo',
    component: {
      id: 'demo.second',
      title: 'Second',
      body: 'two',
    },
  })
  registry.registerComponent({
    owner: 'demo',
    component: {
      id: 'demo.first',
      title: 'First',
      body: 'one',
    },
  })
  registry.registerComponent({
    owner: 'demo',
    component: {
      id: 'demo.first',
      title: 'First replaced',
      body: 'one updated',
    },
  })
  const snapshot = registry.snapshot()
  assert.deepEqual(snapshot.components.map((item) => item.id), [
    'demo.first',
    'demo.second',
  ])
  assert.equal(snapshot.components[0]?.body, 'one updated')

  assert.equal(
    registry.unregisterComponent({ owner: 'demo', id: 'demo.first' }).removed,
    true,
  )
  assert.equal(
    registry.unregisterComponent({ owner: 'demo', id: 'demo.first' }).removed,
    false,
  )
  assert.deepEqual(registry.snapshot().components.map((item) => item.id), [
    'demo.second',
  ])
})
