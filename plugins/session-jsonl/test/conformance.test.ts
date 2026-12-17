import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { runSessionConformance } from '../contracts/session/testkit.ts'
import { createSessionStore } from '../session.ts'

runSessionConformance('磁盘会话', () =>
  createSessionStore(fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-'))),
)

test('磁盘会话：remove 删除会话文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-'))
  const store = createSessionStore(dir)
  store.append({ sessionId: 'a', record: { role: 'user', content: '好', at: 1 } })

  assert.deepEqual(store.remove({ sessionId: 'a' }), { removed: true })
  assert.equal(store.load({ sessionId: 'a' }), null)
  assert.deepEqual(store.remove({ sessionId: 'a' }), { removed: false })
})

test('磁盘会话：describe 报告能力名和方法', () => {
  const store = createSessionStore(fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-')))
  assert.deepEqual(store.describe(), {
    capability: 'session-jsonl',
    version: '1.0.0',
    methods: ['append', 'load', 'latest', 'list', 'remove', 'describe'],
  })
})

test('磁盘会话：坏行被跳过，其余照常读回', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-'))
  const store = createSessionStore(dir)

  store.append({ sessionId: 'a', record: { role: 'user', content: '好', at: 1 } })
  fs.appendFileSync(path.join(dir, 'a.jsonl'), '{坏行}\n', 'utf8')
  store.append({ sessionId: 'a', record: { role: 'assistant', content: '在', at: 2 } })

  const data = store.load({ sessionId: 'a' })
  assert.deepEqual(
    data?.records.map((record) => record.content),
    ['好', '在'],
  )
})

test('断电后续写保留多字节前缀和无换行的完整记录，隔离残片并增量计数', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-tail-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const store = createSessionStore(dir)
  const file = path.join(dir, 'a.jsonl')
  const record = { role: 'user' as const, content: '你好🌸', at: 1 }
  fs.writeFileSync(file, JSON.stringify(record))
  const append = () => store.append({ sessionId: 'a', record }).seq
  assert.equal(append(), 1)
  fs.appendFileSync(file, '{"content":"残')
  assert.equal(append(), 2)
  assert.equal(append(), 3)
  assert.deepEqual(store.load({ sessionId: 'a' })?.records, Array(4).fill(record))
  assert.ok(fs.readdirSync(dir).some(name => name.endsWith('.partial')))
})
