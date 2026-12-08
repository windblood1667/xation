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

test('写入前的旧内容可以回退', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-'))
  const tools = createTools(root, { directory: checkpoints })

  tools.call({ name: 'write', args: { path: 'hello.txt', content: '新内容' } })
  tools.call({ name: 'rewind', args: { path: 'hello.txt' } })

  assert.equal(fs.readFileSync(path.join(root, 'hello.txt'), 'utf8'), '你好')
  fs.rmSync(checkpoints, { recursive: true, force: true })
})

test('不传路径时回退最近一次写入', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-'))
  const tools = createTools(root, { directory: checkpoints })

  tools.call({ name: 'write', args: { path: 'hello.txt', content: '第一次' } })
  tools.call({ name: 'write', args: { path: 'hello.txt', content: '第二次' } })
  tools.call({ name: 'rewind', args: {} })

  assert.equal(fs.readFileSync(path.join(root, 'hello.txt'), 'utf8'), '第一次')
  fs.rmSync(checkpoints, { recursive: true, force: true })
})

test('检查点只保留最近 20 份', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-'))
  const tools = createTools(root, { directory: checkpoints })

  for (let index = 0; index < 25; index += 1) {
    tools.call({ name: 'write', args: { path: 'hello.txt', content: `版本 ${index}` } })
  }

  let total = 0
  for (const folder of fs.readdirSync(checkpoints)) {
    total += fs.readdirSync(path.join(checkpoints, folder)).length
  }
  assert.equal(total, 20)
  fs.rmSync(checkpoints, { recursive: true, force: true })
})

test('关闭检查点时不会写记录，也不能回退', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-'))
  const tools = createTools(root, { enabled: false, directory: checkpoints })

  tools.call({ name: 'write', args: { path: 'hello.txt', content: '新内容' } })

  assert.deepEqual(fs.readdirSync(checkpoints), [])
  assert.throws(() => tools.call({ name: 'rewind', args: {} }), /没有可回退/)
  fs.rmSync(checkpoints, { recursive: true, force: true })
})
