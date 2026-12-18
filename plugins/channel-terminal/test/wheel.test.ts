import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createWheelScroll } from '../wheel.ts'

test('触控板：首步立即滚动，合并后续位移，边缘反向不积压', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const painted: number[] = []
  const wheel = createWheelScroll(position => painted.push(position))
  const move = (direction: 'up' | 'down') => wheel.move(direction, painted.at(-1) ?? 0, 100)
  move('up')
  assert.deepEqual(painted, [3])
  for (let index = 0; index < 40; index++) move('up')
  move('down')
  assert.deepEqual(painted, [3])
  context.mock.timers.tick(8)
  assert.deepEqual(painted, [3, 97])
  move('down')
  move('down')
  context.mock.timers.tick(8)
  assert.deepEqual(painted, [3, 97, 91])
  move('up')
  wheel.flush()
  assert.deepEqual(painted, [3, 97, 91, 94])
  move('down')
  move('down')
  wheel.close()
  context.mock.timers.tick(32)
  assert.equal(painted.at(-1), 91)
})
