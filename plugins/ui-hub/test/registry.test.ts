import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createUiRegistry } from '../registry.ts'

function take(iterator: AsyncIterator<unknown>, timeoutMs = 250): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待 UI 事件超时')), timeoutMs)
    void iterator.next().then((result) => {
      clearTimeout(timer)
      if (result.done) reject(new Error('UI 流意外结束'))
      else resolve(result.value)
    }, (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

test('ui registry publishes snapshots and removes stale components when owner leaves', async () => {
  const registry = createUiRegistry()
  const controller = new AbortController()
  const watch = registry.watch(controller.signal)[Symbol.asyncIterator]()
  const initial = await take(watch) as { revision: number; components: unknown[] }
  assert.equal(initial.revision, 0)

  const ownerController = new AbortController()
  const owner = registry.watchOwner({ owner: 'demo' }, ownerController.signal)[Symbol.asyncIterator]()
  const ownerNext = owner.next()
  await new Promise<void>((resolve) => setImmediate(resolve))
  registry.registerComponent({
    owner: 'demo',
    component: {
      id: 'demo.jobs',
      title: 'Jobs',
      body: '1 running',
      actions: [{ id: 'stop', label: 'Stop' }],
    },
  })
  const updated = await take(watch) as { components: Array<{ id: string }> }
  assert.equal(updated.components[0]?.id, 'demo.jobs')

  const action = registry.invoke({ componentId: 'demo.jobs', actionId: 'stop', payload: { id: 'j-1' } })
  assert.equal(action.delivered, 1)
  const request = (await ownerNext).value as { componentId: string; actionId: string }
  assert.equal(request.componentId, 'demo.jobs')
  assert.equal(request.actionId, 'stop')

  ownerController.abort()
  await owner.next()
  const afterLeave = await take(watch) as { components: unknown[] }
  assert.equal(afterLeave.components.length, 0)
  controller.abort()
})

test('ui registry rejects colliding owners and invalid component ids', () => {
  const registry = createUiRegistry()
  registry.registerComponent({
    owner: 'first',
    component: { id: 'shared.panel', title: 'First', body: 'one' },
  })
  assert.throws(() => registry.registerComponent({
    owner: 'second',
    component: { id: 'shared.panel', title: 'Second', body: 'two' },
  }), /已被 first 占用/)
  assert.throws(() => registry.registerComponent({
    owner: 'first',
    component: { id: 'bad;id', title: 'Bad', body: '' },
  }), /只能包含/)
})

test('ui registry queues an action until the owner connects', async () => {
  const registry = createUiRegistry()
  registry.registerComponent({
    owner: 'late',
    component: {
      id: 'late.panel',
      title: 'Late',
      body: 'waiting',
      actions: [{ id: 'run', label: 'Run' }],
    },
  })
  assert.equal(
    registry.invoke({ componentId: 'late.panel', actionId: 'run' }).delivered,
    1,
  )
  const controller = new AbortController()
  const owner = registry.watchOwner({ owner: 'late' }, controller.signal)[Symbol.asyncIterator]()
  const request = await take(owner) as { componentId: string; actionId: string }
  assert.equal(request.componentId, 'late.panel')
  assert.equal(request.actionId, 'run')
  controller.abort()
  await owner.next()
})
