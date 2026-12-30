import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  buildSandbox,
  describeSandbox,
  macProfile,
  SandboxUnavailableError,
} from '../sandbox.ts'

test('sandbox: macOS 使用 sandbox-exec，禁止联网与工作区外写入', () => {
  const plan = buildSandbox('darwin', 'ls', ['-la'], '/tmp/ws', 'preferred', () => true)
  assert.equal(plan.program, '/usr/bin/sandbox-exec')
  assert.equal(plan.sandboxed, true)
  assert.ok(plan.args.some((arg) => arg.includes('/tmp/ws')))
  assert.ok(macProfile('/tmp/ws').includes('(deny network*)'))
  assert.ok(macProfile('/tmp/ws').includes('(deny file-write*)'))
  assert.ok(macProfile('/tmp/ws').includes('/dev/null'))
})

test('sandbox: Linux 使用 bubblewrap 并禁网', () => {
  const plan = buildSandbox('linux', 'cat', ['a.txt'], '/tmp/ws', 'preferred', () => true)
  assert.equal(plan.program, '/usr/bin/bwrap')
  assert.ok(plan.args.includes('--unshare-net'))
  assert.ok(plan.args.includes('--dev'))
  assert.ok(plan.args.includes('--proc'))
  assert.equal(plan.sandboxed, true)
})

test('sandbox: Windows 使用 xation-win-sandbox（AppContainer）并阻断网络', () => {
  const fakeHelper = 'C:/xation/runtime/xation-win-sandbox.exe'
  const exists = (file: string) => file === fakeHelper
  const env = { XATION_WIN_SANDBOX: fakeHelper }
  const plan = buildSandbox('win32', 'git', ['status'], 'C:/ws', 'preferred', exists, env)
  assert.equal(plan.program, fakeHelper)
  assert.equal(plan.sandboxed, true)
  assert.deepEqual(plan.args, ['--workspace', 'C:/ws', '--', 'git', 'status'])

  const caps = describeSandbox('win32', 'preferred', exists, env)
  assert.equal(caps.backend, 'xation-win-sandbox')
  assert.equal(caps.writeIsolated, true)
  assert.equal(caps.processTreeIsolated, true)
  assert.equal(caps.networkBlocked, true)
  assert.match(caps.summary, /AppContainer/)
})

test('sandbox: 没有工具时 auto 降级，require 拒绝', () => {
  const fallback = buildSandbox('win32', 'git', ['--version'], 'C:/ws', 'preferred', () => false)
  assert.equal(fallback.sandboxed, false)
  assert.equal(fallback.program, 'git')

  assert.throws(
    () => buildSandbox('win32', 'git', ['--version'], 'C:/ws', 'require', () => false),
    SandboxUnavailableError,
  )
})

test('sandbox: off 直接执行且能力说明如实报告无隔离', () => {
  const plan = buildSandbox('darwin', 'ls', [], '/tmp/ws', 'off', () => true)
  assert.equal(plan.sandboxed, false)
  assert.equal(plan.program, 'ls')

  const caps = describeSandbox('darwin', 'off', () => true)
  assert.equal(caps.sandboxed, false)
  assert.equal(caps.writeIsolated, false)
  assert.equal(caps.networkBlocked, false)
  assert.equal(caps.processTreeIsolated, false)
})
