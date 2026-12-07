import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createCommandTool } from '../tool.ts'

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cmd-'))
  fs.writeFileSync(path.join(dir, 'hello.txt'), '你好', 'utf8')
  return fs.realpathSync(dir)
}

test('允许列表内的命令能跑', () => {
  const root = workspace()
  const tool = createCommandTool(root)

  if (process.platform === 'win32') {
    assert.match(
      tool.call({ name: 'run', args: { command: 'git', args: ['--version'] } }),
      /git version/,
    )
    return
  }

  assert.equal(tool.call({ name: 'run', args: { command: 'pwd' } }).trim(), root)
  assert.equal(tool.call({ name: 'run', args: { command: 'cat', args: ['hello.txt'] } }), '你好')
})

test('命令不在允许列表就被拒绝', () => {
  const tool = createCommandTool(workspace())
  assert.throws(() => tool.call({ name: 'run', args: { command: 'rm' } }), /允许列表/)
})

test('绝对路径与 .. 被拒绝', () => {
  const tool = createCommandTool(workspace())
  const command = process.platform === 'win32' ? 'git' : 'cat'
  const prefix = process.platform === 'win32' ? ['status'] : []

  assert.throws(
    () => tool.call({ name: 'run', args: { command, args: [...prefix, '/etc/passwd'] } }),
    /越界/,
  )
  assert.throws(
    () => tool.call({ name: 'run', args: { command, args: [...prefix, '../secret'] } }),
    /越界/,
  )
})

test('git 的写子命令被拒绝', () => {
  const tool = createCommandTool(workspace())
  assert.throws(
    () => tool.call({ name: 'run', args: { command: 'git', args: ['push'] } }),
    /不在允许列表/,
  )
})
