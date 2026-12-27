import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { runHeadlessCommand } from '../dispatch.ts'

test('channel-headless: 转发命令到 commands 能力并处理缺失与错误', async () => {
  const missing = await runHeadlessCommand(undefined, { type: 'command', text: '/plugins' })
  assert.equal(missing.type, 'error')

  const calls: unknown[] = []
  const commands: Client = {
    async call(method, payload) {
      calls.push({ method, payload })
      if ((payload as { text?: string }).text === '/boom') {
        throw new Error('爆炸。下一步：检查状态')
      }
      return { handled: true, output: 'demo@1.0.0 ✓' }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }

  const ok = await runHeadlessCommand(commands, {
    type: 'command',
    text: '/plugins',
    language: 'en',
  })
  assert.deepEqual(ok, {
    type: 'command_result',
    command: '/plugins',
    handled: true,
    output: 'demo@1.0.0 ✓',
    ok: true,
  })
  assert.equal(calls.length, 1)

  const failed = await runHeadlessCommand(commands, { type: 'command', text: '/boom' })
  assert.equal(failed.type, 'command_result')
  if (failed.type === 'command_result') {
    assert.equal(failed.ok, false)
    assert.match(failed.output, /爆炸/)
  }
})
