import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createKernel } from '../src/kernel.ts'
import { PluginFailure } from '../src/errors.ts'
import type { KernelContext, Plugin } from '../src/types.ts'

function makePlugin(
  name: string,
  manifest: { provides?: Record<string, string>; requires?: Record<string, string> },
  hooks: { activate?: (ctx: KernelContext) => void | Promise<void>; deactivate?: () => void | Promise<void> } = {},
): Plugin {
  return {
    manifest: { name, version: '1.0.0', ...manifest },
    activate: hooks.activate ?? (() => {}),
    ...(hooks.deactivate === undefined ? {} : { deactivate: hooks.deactivate }),
  }
}

test('按依赖顺序激活', async () => {
  const order: string[] = []
  const model = makePlugin('model', { provides: { 'chat-model': '1.0.0' } }, {
    activate: () => void order.push('model'),
  })
  const channel = makePlugin('channel', { provides: { channel: '1.0.0' } }, {
    activate: () => void order.push('channel'),
  })
  const loop = makePlugin('loop', { requires: { 'chat-model': '^1.0.0', channel: '^1.0.0' } }, {
    activate: () => void order.push('loop'),
  })

  await createKernel().boot([loop, model, channel])

  assert.deepEqual(order, ['model', 'channel', 'loop'])
})

test('激活失败时逆序回滚已激活的插件', async () => {
  const deactivated: string[] = []
  const first = makePlugin('first', { provides: { a: '1.0.0' } }, {
    deactivate: () => void deactivated.push('first'),
  })
  const second = makePlugin('second', { provides: { b: '1.0.0' }, requires: { a: '^1.0.0' } }, {
    deactivate: () => void deactivated.push('second'),
  })
  const bad = makePlugin('bad', { requires: { b: '^1.0.0' } }, {
    activate: () => {
      throw new Error('boom')
    },
  })

  const kernel = createKernel()

  await assert.rejects(() => kernel.boot([first, second, bad]), PluginFailure)

  assert.deepEqual(deactivated, ['second', 'first'])
  assert.equal(kernel.stateOf('bad'), 'failed')
  assert.equal(kernel.stateOf('first'), 'stopped')
})

test('停机按激活的反序执行', async () => {
  const deactivated: string[] = []
  const first = makePlugin('first', { provides: { a: '1.0.0' } }, {
    deactivate: () => void deactivated.push('first'),
  })
  const second = makePlugin('second', { requires: { a: '^1.0.0' } }, {
    deactivate: () => void deactivated.push('second'),
  })

  const kernel = createKernel()
  await kernel.boot([first, second])
  await kernel.shutdown()

  assert.deepEqual(deactivated, ['second', 'first'])
  assert.equal(kernel.stateOf('second'), 'stopped')
})

test('激活超时被当作失败并回滚', async () => {
  const slow = makePlugin('slow', { provides: { a: '1.0.0' } }, {
    activate: () => new Promise<void>(() => {}),
  })

  const kernel = createKernel({ activateTimeoutMs: 20 })

  await assert.rejects(
    () => kernel.boot([slow]),
    (error: unknown) => {
      assert.ok(error instanceof PluginFailure)
      assert.match(error.message, /slow[\s\S]*毫秒/)
      return true
    },
  )
  assert.equal(kernel.stateOf('slow'), 'failed')
})
