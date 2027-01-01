import { test } from 'node:test'
import assert from 'node:assert/strict'

import { executeAgentCommand } from '../commands.ts'

test('tool-agent: /agents 列出角色与运行任务并支持取消', async () => {
  const cancelled: string[] = []
  const target = {
    list: () => [{ id: 'a-1', name: 'reviewer', status: 'running', steps: 2, task: 'check' }],
    cancel: (id: string) => {
      cancelled.push(id)
      return { cancelled: id === 'a-1' || id === 'all' ? 1 : 0 }
    },
  }
  const roles = [{ name: 'reviewer', description: 'Review code', scope: 'user', model: 'fast' }]

  const listed = await executeAgentCommand(target, roles, { text: '/agents', language: 'en' })
  assert.equal(listed.handled, true)
  assert.match(listed.output, /reviewer \[user · model=fast\]/)
  assert.match(listed.output, /a-1/)

  const stopped = await executeAgentCommand(target, roles, { text: '/agents cancel a-1', language: 'en' })
  assert.match(stopped.output, /Cancelled 1/)
  assert.deepEqual(cancelled, ['a-1'])

  const missing = await executeAgentCommand(target, roles, { text: '/agents cancel nope', language: 'zh-CN' })
  assert.match(missing.output, /没有在运行/)
})
