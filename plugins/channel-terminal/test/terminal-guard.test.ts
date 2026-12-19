import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { installTerminalGuard } from '../terminal-guard.ts'
import type { CrashGuardSource } from '../terminal-guard.ts'

function source(): EventEmitter {
  return new EventEmitter()
}

test('正常退出时恢复终端一次', () => {
  const proc = source()
  let restored = 0
  installTerminalGuard(
    proc as unknown as CrashGuardSource,
    () => { restored += 1 },
    () => {},
  )

  proc.emit('exit', 0)
  proc.emit('exit', 0)

  assert.equal(restored, 1)
})

test('未捕获异常先恢复终端再上报，后续退出不重复恢复', () => {
  const proc = source()
  const events: string[] = []
  installTerminalGuard(
    proc as unknown as CrashGuardSource,
    () => { events.push('restore') },
    (error) => { events.push(`crash:${error instanceof Error ? error.message : String(error)}`) },
  )

  proc.emit('uncaughtException', new Error('boom'))
  proc.emit('exit', 1)

  assert.deepEqual(events, ['restore', 'crash:boom'])
})

test('未处理的 Promise 拒绝也先恢复终端再上报', () => {
  const proc = source()
  const events: string[] = []
  installTerminalGuard(
    proc as unknown as CrashGuardSource,
    () => { events.push('restore') },
    (reason) => { events.push(`crash:${String(reason)}`) },
  )

  proc.emit('unhandledRejection', 'offline')
  proc.emit('uncaughtException', new Error('second'))

  assert.deepEqual(events, ['restore', 'crash:offline'])
})
