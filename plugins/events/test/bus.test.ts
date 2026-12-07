import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createBus } from '../bus.ts'

test('发布给匹配的主题', () => {
  const bus = createBus()
  const received: string[] = []

  const reading = (async () => {
    for await (const event of bus.subscribe({ topics: ['tool.*'] })) {
      received.push(event.topic)
      break
    }
  })()

  const result = bus.publish({ topic: 'tool.before', payload: { name: 'read' } })
  assert.equal(result.delivered, 1)

  return reading.then(() => assert.deepEqual(received, ['tool.before']))
})

test('不匹配的主题不投递', () => {
  const bus = createBus()
  const delivered = bus.publish({ topic: 'tool.before' })
  assert.equal(delivered.delivered, 0)
})

test('通配符收到全部', async () => {
  const bus = createBus()
  const received: string[] = []

  const reading = (async () => {
    for await (const event of bus.subscribe({ topics: ['*'] })) {
      received.push(event.topic)
      if (received.length === 2) return
    }
  })()

  bus.publish({ topic: 'a' })
  bus.publish({ topic: 'b' })
  await reading

  assert.deepEqual(received, ['a', 'b'])
})

test('取消订阅后不再投递', async () => {
  const bus = createBus()
  const iterator = bus.subscribe({ topics: ['*'] })[Symbol.asyncIterator]()

  const first = iterator.next()
  bus.publish({ topic: 'a' })
  await first
  await iterator.return?.(undefined)

  assert.equal(bus.publish({ topic: 'b' }).delivered, 0)
})
