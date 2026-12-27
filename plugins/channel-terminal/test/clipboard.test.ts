import { test } from 'node:test'
import assert from 'node:assert/strict'

import { copyToClipboard } from '../clipboard.ts'
import { terminalCopy } from '../copy.ts'

const copy = terminalCopy('en')

test('clipboard: Linux 首选工具失败时回退到 xclip', () => {
  const calls: string[] = []
  copyToClipboard('hello', copy, {
    platform: 'linux',
    run: (command) => {
      calls.push(command)
      return command === 'xclip' ? { status: 0 } : { status: 1 }
    },
  })
  assert.deepEqual(calls, ['wl-copy', 'xclip'])
})

test('clipboard: 没有剪贴板工具时给出可读错误', () => {
  const calls: string[] = []
  assert.throws(
    () =>
      copyToClipboard('hello', copy, {
        platform: 'linux',
        run: (command) => {
          calls.push(command)
          return { status: null, error: new Error(`${command}: not found`) }
        },
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /Copy failed/)
      assert.match(error.message, /check that a system clipboard tool is available/)
      return true
    },
  )
  assert.deepEqual(calls, ['wl-copy', 'xclip'])
})
