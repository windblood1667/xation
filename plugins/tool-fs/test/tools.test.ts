import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createTools } from '../tools.ts'

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-tools-'))
  fs.writeFileSync(path.join(dir, 'hello.txt'), '你好', 'utf8')
  fs.mkdirSync(path.join(dir, 'sub'))
  return dir
}

test('读取工作目录内的文件', () => {
  const tools = createTools(workspace())
  assert.equal(tools.call({ name: 'read', args: { path: 'hello.txt' } }), '你好')
})

test('写入并读回', () => {
  const root = workspace()
  const tools = createTools(root)

  tools.call({ name: 'write', args: { path: 'sub/new.txt', content: '写进来的' } })

  assert.equal(fs.readFileSync(path.join(root, 'sub/new.txt'), 'utf8'), '写进来的')
})

test('列出目录时目录带斜杠', () => {
  const tools = createTools(workspace())
  const listing = tools.call({ name: 'list', args: {} })

  assert.ok(listing.includes('hello.txt'))
  assert.ok(listing.includes('sub/'))
})

test('未知工具给出可执行的下一步', () => {
  const tools = createTools(workspace())
  assert.throws(() => tools.call({ name: 'nope', args: {} }), /没有这个工具/)
})
