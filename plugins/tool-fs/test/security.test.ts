import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createTools } from '../tools.ts'

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-sec-'))
  fs.writeFileSync(path.join(dir, 'hello.txt'), '你好', 'utf8')
  return dir
}

test('相对路径越界被拒绝', () => {
  const tools = createTools(workspace())
  assert.throws(() => tools.call({ name: 'read', args: { path: '../../etc/passwd' } }), /越界/)
})

test('绝对路径越界被拒绝', () => {
  const tools = createTools(workspace())
  assert.throws(() => tools.call({ name: 'read', args: { path: '/etc/passwd' } }), /越界/)
})

test('符号链接逃逸被拒绝', (t) => {
  const root = workspace()
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-sec-outside-'))
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret', 'utf8')

  try {
    fs.symlinkSync(
      outside,
      path.join(root, 'escape'),
      process.platform === 'win32' ? 'junction' : 'dir',
    )
  } catch {
    t.skip('当前文件系统不支持符号链接，跳过这一项')
    return
  }

  const tools = createTools(root)
  assert.throws(
    () => tools.call({ name: 'read', args: { path: 'escape/secret.txt' } }),
    /符号链接|越界/,
  )
})

test('写入越界也被拒绝', () => {
  const tools = createTools(workspace())
  assert.throws(
    () => tools.call({ name: 'write', args: { path: '../escape.txt', content: 'x' } }),
    /越界/,
  )
})
