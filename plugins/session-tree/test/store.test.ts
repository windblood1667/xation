import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createSessionStore } from '../store.ts'

function temp(): { store: ReturnType<typeof createSessionStore>; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-tree-'))
  return { store: createSessionStore(dir), dir }
}

test('树形会话：追加沿当前叶子成链，load 返回整条路径', () => {
  const { store } = temp()
  store.append({ sessionId: 'a', record: { role: 'user', content: '一', at: 1 } })
  store.append({ sessionId: 'a', record: { role: 'assistant', content: '二', at: 2 } })

  const data = store.load({ sessionId: 'a' })
  assert.deepEqual(
    data?.records.map((record) => record.content),
    ['一', '二'],
  )
})

test('树形会话：切回旧节点后追加会生成新分支，旧分支保留', () => {
  const { store } = temp()
  store.append({ sessionId: 'a', record: { role: 'user', content: '一', at: 1 } })
  store.append({ sessionId: 'a', record: { role: 'assistant', content: '二', at: 2 } })

  const initial = store.tree({ sessionId: 'a' })
  const root = initial?.nodes[0]?.id
  assert.ok(root !== undefined)

  store.checkout({ sessionId: 'a', nodeId: root })
  store.append({ sessionId: 'a', record: { role: 'user', content: '分支', at: 3 } })

  const data = store.load({ sessionId: 'a' })
  assert.deepEqual(
    data?.records.map((record) => record.content),
    ['一', '分支'],
  )

  const all = store.tree({ sessionId: 'a' })
  assert.equal(all?.nodes.length, 3)
  assert.equal(all?.leaf, 'n3')
  assert.equal(all?.nodes[1]?.parentId, 'n1')
  assert.equal(all?.nodes[2]?.parentId, 'n1')
})

test('树形会话：appendAt 可以从指定节点长分支，并切换当前叶子', () => {
  const { store } = temp()
  store.append({ sessionId: 'a', record: { role: 'user', content: '一', at: 1 } })
  store.append({ sessionId: 'a', record: { role: 'assistant', content: '二', at: 2 } })

  const result = store.appendAt({
    sessionId: 'a',
    parentId: 'n1',
    record: { role: 'user', content: '另一支', at: 3 },
  })

  assert.equal(result.id, 'n3')
  assert.deepEqual(
    store.load({ sessionId: 'a' })?.records.map((record) => record.content),
    ['一', '另一支'],
  )
})

test('树形会话：appendAt 用 null 父节点可以开第二条根分支', () => {
  const { store } = temp()
  store.append({ sessionId: 'a', record: { role: 'user', content: '一', at: 1 } })

  store.appendAt({
    sessionId: 'a',
    parentId: null,
    record: { role: 'user', content: '新根', at: 2 },
  })

  assert.deepEqual(
    store.load({ sessionId: 'a' })?.records.map((record) => record.content),
    ['新根'],
  )
})

test('树形会话：换一个 store 实例仍能读回树', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-tree-'))
  const first = createSessionStore(dir)
  first.append({ sessionId: 'a', record: { role: 'user', content: '一', at: 1 } })
  first.append({ sessionId: 'a', record: { role: 'assistant', content: '二', at: 2 } })

  const second = createSessionStore(dir)
  assert.deepEqual(
    second.load({ sessionId: 'a' })?.records.map((record) => record.content),
    ['一', '二'],
  )
  assert.equal(second.tree({ sessionId: 'a' })?.nodes.length, 2)
})

test('树形会话：latest 按最后追加时间，不按记录自带时间', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-tree-'))
  let time = 1000
  const store = createSessionStore(dir, { now: () => time })

  store.append({ sessionId: 'old', record: { role: 'user', content: '旧', at: 999 } })
  time = 2000
  store.append({ sessionId: 'new', record: { role: 'user', content: '新', at: 1 } })
  assert.equal(store.latest()?.id, 'new')

  time = 3000
  store.append({ sessionId: 'old', record: { role: 'assistant', content: '又写', at: 0 } })
  assert.equal(store.latest()?.id, 'old')
})

test('树形会话：主文件损坏时回退到 .bak', () => {
  const { store, dir } = temp()
  store.append({ sessionId: 'a', record: { role: 'user', content: '一', at: 1 } })
  store.append({ sessionId: 'a', record: { role: 'assistant', content: '二', at: 2 } })

  fs.writeFileSync(path.join(dir, 'a.json'), '{坏', 'utf8')

  assert.deepEqual(
    store.load({ sessionId: 'a' })?.records.map((record) => record.content),
    ['一'],
  )
})

test('树形会话：主文件和备份都坏时拒绝读写，列表扫描跳过', () => {
  const { store, dir } = temp()
  store.append({ sessionId: 'a', record: { role: 'user', content: '一', at: 1 } })
  fs.writeFileSync(path.join(dir, 'a.json'), '{坏', 'utf8')

  assert.throws(() => store.load({ sessionId: 'a' }), /损坏/)
  assert.throws(
    () =>
      store.append({ sessionId: 'a', record: { role: 'user', content: '二', at: 2 } }),
    /损坏/,
  )
  assert.equal(store.latest(), null)
  assert.deepEqual(
    store.list().map((ref) => ref.id),
    ['a'],
  )
})

test('树形会话：非法 id 被拒绝', () => {
  const { store } = temp()
  assert.throws(
    () =>
      store.append({ sessionId: '../escape', record: { role: 'user', content: 'x', at: 1 } }),
    /不合法/,
  )
})

test('树形会话：不存在的会话或节点给出下一步', () => {
  const { store } = temp()
  assert.equal(store.tree({ sessionId: 'missing' }), null)

  store.append({ sessionId: 'a', record: { role: 'user', content: '一', at: 1 } })
  assert.throws(() => store.checkout({ sessionId: 'a', nodeId: 'n9' }), /节点不存在/)
  assert.throws(
    () =>
      store.appendAt({
        sessionId: 'a',
        parentId: 'n9',
        record: { role: 'user', content: 'x', at: 2 },
      }),
    /父节点不存在/,
  )
  assert.throws(() => store.checkout({ sessionId: 'missing', nodeId: 'n1' }), /会话不存在/)
  assert.throws(
    () =>
      store.appendAt({
        sessionId: 'missing',
        parentId: null,
        record: { role: 'user', content: 'x', at: 2 },
      }),
    /会话不存在/,
  )
})

test('树形会话：describe 报告版本和方法清单', () => {
  const { store } = temp()
  assert.deepEqual(store.describe(), {
    capability: 'session-tree',
    version: '1.0.0',
    methods: [
      'append',
      'load',
      'latest',
      'list',
      'tree',
      'checkout',
      'appendAt',
      'remove',
      'describe',
    ],
  })
})

test('树形会话：remove 删除会话和备份', () => {
  const { store, dir } = temp()
  store.append({ sessionId: 'a', record: { role: 'user', content: '一', at: 1 } })
  store.append({ sessionId: 'a', record: { role: 'assistant', content: '二', at: 2 } })
  assert.ok(fs.existsSync(path.join(dir, 'a.json')))
  assert.ok(fs.existsSync(path.join(dir, 'a.json.bak')))

  assert.deepEqual(store.remove({ sessionId: 'a' }), { removed: true })
  assert.equal(store.load({ sessionId: 'a' }), null)
  assert.equal(fs.existsSync(path.join(dir, 'a.json.bak')), false)
  assert.deepEqual(store.remove({ sessionId: 'a' }), { removed: false })
})
