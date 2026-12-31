import assert from 'node:assert/strict'
import test from 'node:test'

import type { LayoutStyle } from '../../../tui/src/index.ts'
import { createTitleController } from '../title-controller.ts'

test('title controller skips all writes when not a TTY', () => {
  const writes: string[] = []
  const controller = createTitleController((text) => writes.push(text), false, () => undefined)
  controller.update({ state: 'working', cwd: '/repo/xation' })
  controller.dispose()
  assert.deepEqual(writes, [])
})

test('title controller deduplicates updates, reacts to theme changes, and resets on dispose', () => {
  const writes: string[] = []
  let style: LayoutStyle = {
    titleBar: { enabled: true, template: '{icon} {app} · {cwd}' },
  }
  const controller = createTitleController((text) => writes.push(text), true, () => style)

  controller.update({ state: 'idle', cwd: '/home/user/xation' })
  controller.update({ state: 'idle', cwd: '/home/user/xation' })
  assert.deepEqual(writes, ['\x1b]2;◇ xation · xation\x07'])

  style = {
    titleBar: { enabled: true, template: '{icon} {model}', icons: { waiting: '?' } },
  }
  controller.refresh()
  controller.update({ state: 'waiting', cwd: '/home/user/xation', model: 'sonnet' })
  assert.equal(writes.at(-1), '\x1b]2;? sonnet\x07')

  style = { titleBar: { enabled: false } }
  controller.refresh()
  assert.equal(writes.at(-1), '\x1b]2;\x07')

  const countBeforeDispose = writes.length
  controller.dispose()
  assert.equal(writes.length, countBeforeDispose + 1)
  assert.equal(writes.at(-1), '\x1b]2;\x07')
})
