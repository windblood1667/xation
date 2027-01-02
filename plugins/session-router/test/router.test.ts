import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { SessionRecord } from '../contracts/session/types.ts'
import { createRouter } from '../router.ts'
import type { Backend } from '../types.ts'

function memoryBackend(name: string, failAfter?: number): Backend {
  const sessions = new Map<string, SessionRecord[]>()

  return {
    name,
    async append({ sessionId, record }) {
      const records = sessions.get(sessionId) ?? []
      if (failAfter !== undefined && records.length >= failAfter) {
        throw new Error('目标存储写入失败')
      }
      records.push(record)
      sessions.set(sessionId, records)
      return { seq: records.length - 1 }
    },
    async load({ sessionId }) {
      const records = sessions.get(sessionId)
      return records === undefined ? null : { id: sessionId, records: [...records] }
    },
    async latest() {
      let best: { id: string; at: number } | null = null
      for (const [id, records] of sessions) {
        const last = records.at(-1)
        if (last === undefined) continue
        if (best === null || last.at > best.at) best = { id, at: last.at }
      }
      return best === null ? null : { id: best.id }
    },
    async list() {
      return [...sessions.keys()].map((id) => ({ id }))
    },
    async remove({ sessionId }) {
      return { removed: sessions.delete(sessionId) }
    },
  }
}

function setup(): {
  indexFile: string
  jsonl: Backend
  tree: Backend
  clock: { value: number }
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-router-'))
  return {
    indexFile: path.join(dir, 'session-index.json'),
    jsonl: memoryBackend('jsonl'),
    tree: memoryBackend('tree'),
    clock: { value: 1000 },
  }
}

function routerOf(
  context: ReturnType<typeof setup>,
  backends: readonly Backend[] = [context.jsonl, context.tree],
) {
  return createRouter({
    indexFile: context.indexFile,
    backends,
    now: () => context.clock.value,
    random: () => 'abc123',
  })
}

test('路由：create 按指定存储建会话，append/load 走同一个后端', async () => {
  const context = setup()
  const router = routerOf(context)

  const created = await router.create({ storage: 'tree' })
  assert.equal(created.id, 's-1000-abc123')
  assert.equal(created.storage, 'tree')

  await router.append({
    sessionId: created.id,
    record: { role: 'user', content: '一', at: 1 },
  })

  assert.deepEqual(
    (await router.load({ sessionId: created.id }))?.records.map((record) => record.content),
    ['一'],
  )
  assert.equal((await router.storageOf({ sessionId: created.id })).storage, 'tree')
})

test('路由：不指定存储时使用默认后端，并报告可用后端', async () => {
  const context = setup()
  const router = routerOf(context)

  const created = await router.create({})
  assert.equal(created.storage, 'jsonl')
  assert.deepEqual(router.backends(), { available: ['jsonl', 'tree'], default: 'jsonl' })
})

test('路由：索引缺失时会从后端探测已有会话', async () => {
  const context = setup()
  const router = routerOf(context)

  await context.tree.append({
    sessionId: 's-manual',
    record: { role: 'user', content: '手动写入', at: 5 },
  })

  const loaded = await router.load({ sessionId: 's-manual' })
  assert.equal(loaded?.records[0]?.content, '手动写入')
  assert.equal((await router.storageOf({ sessionId: 's-manual' })).storage, 'tree')
})

test('路由：list 带存储类型，latest 按最后追加时间', async () => {
  const context = setup()
  const router = routerOf(context)

  const first = await router.create({ storage: 'jsonl' })
  context.clock.value = 2000
  await router.append({
    sessionId: first.id,
    record: { role: 'user', content: '旧', at: 999 },
  })

  context.clock.value = 3000
  const second = await router.create({ storage: 'tree' })
  await router.append({
    sessionId: second.id,
    record: { role: 'user', content: '新', at: 1 },
  })

  assert.equal((await router.latest())?.id, second.id)
  const listed = await router.list()
  assert.deepEqual(
    listed.map((entry) => [entry.id, entry.storage]),
    [
      [second.id, 'tree'],
      [first.id, 'jsonl'],
    ],
  )

  context.clock.value = 4000
  await router.append({
    sessionId: first.id,
    record: { role: 'assistant', content: '又写', at: 0 },
  })
  assert.equal((await router.latest())?.id, first.id)
})

test('路由：线性转树形再转回线性，索引和内容都跟着变', async () => {
  const context = setup()
  const router = routerOf(context)

  const created = await router.create({ storage: 'jsonl' })
  await router.append({
    sessionId: created.id,
    record: { role: 'user', content: '一', at: 1 },
  })
  await router.append({
    sessionId: created.id,
    record: { role: 'assistant', content: '二', at: 2 },
  })

  const toTree = await router.convert({ sessionId: created.id, storage: 'tree' })
  assert.deepEqual(toTree, {
    sessionId: created.id,
    from: 'jsonl',
    to: 'tree',
    records: 2,
    converted: true,
  })
  assert.equal((await router.storageOf({ sessionId: created.id })).storage, 'tree')
  assert.equal((await context.jsonl.load({ sessionId: created.id })), null)
  assert.deepEqual(
    (await context.tree.load({ sessionId: created.id }))?.records.map((record) => record.content),
    ['一', '二'],
  )

  const toJsonl = await router.convert({ sessionId: created.id, storage: 'jsonl' })
  assert.equal(toJsonl.converted, true)
  assert.equal((await router.storageOf({ sessionId: created.id })).storage, 'jsonl')
  assert.equal((await context.tree.load({ sessionId: created.id })), null)
})

test('路由：格式转换原样保留真实用量与 Worked 收尾信息', async () => {
  const context = setup()
  const router = routerOf(context)
  const created = await router.create({ storage: 'jsonl' })
  const record: SessionRecord = {
    role: 'assistant',
    content: '完成',
    at: 2,
    usage: { inputTokens: 120, outputTokens: 30, contextWindow: 8192 },
    worked: { durationMs: 1500, tokens: 30 },
  }
  await router.append({ sessionId: created.id, record })

  await router.convert({ sessionId: created.id, storage: 'tree' })
  assert.deepEqual(
    (await context.tree.load({ sessionId: created.id }))?.records[0],
    record,
  )

  await router.convert({ sessionId: created.id, storage: 'jsonl' })
  assert.deepEqual(
    (await context.jsonl.load({ sessionId: created.id }))?.records[0],
    record,
  )
})

test('路由：转换目标写入失败时源会话保留，索引不变', async () => {
  const context = setup()
  const failing = memoryBackend('tree', 0)
  const router = routerOf(context, [context.jsonl, failing])

  const created = await router.create({ storage: 'jsonl' })
  await router.append({
    sessionId: created.id,
    record: { role: 'user', content: '一', at: 1 },
  })

  await assert.rejects(
    () => router.convert({ sessionId: created.id, storage: 'tree' }),
    /写入失败/,
  )

  assert.deepEqual(
    (await context.jsonl.load({ sessionId: created.id }))?.records.map((record) => record.content),
    ['一'],
  )
  assert.equal((await router.storageOf({ sessionId: created.id })).storage, 'jsonl')
})

test('路由：没有后端或指定后端未安装时报错', async () => {
  const context = setup()
  const empty = routerOf(context, [])
  await assert.rejects(() => empty.create({}), /没有安装会话存储插件/)
  assert.deepEqual(empty.backends(), { available: [], default: '' })

  const onlyJsonl = routerOf(context, [context.jsonl])
  await assert.rejects(
    () => onlyJsonl.create({ storage: 'tree' }),
    /没有安装存储后端 tree/,
  )
})

test('路由：索引在换一个 router 实例后仍然有效', async () => {
  const context = setup()
  const first = routerOf(context)
  const created = await first.create({ storage: 'tree' })
  await first.append({
    sessionId: created.id,
    record: { role: 'user', content: '一', at: 1 },
  })

  const second = routerOf(context)
  assert.equal((await second.storageOf({ sessionId: created.id })).storage, 'tree')
  assert.equal((await second.load({ sessionId: created.id }))?.records.length, 1)
})

test('路由：remove 同时删除后端记录和索引', async () => {
  const context = setup()
  const router = routerOf(context)
  const created = await router.create({ storage: 'jsonl' })
  await router.append({
    sessionId: created.id,
    record: { role: 'user', content: '一', at: 1 },
  })

  assert.deepEqual(await router.remove({ sessionId: created.id }), { removed: true })
  assert.equal(await router.load({ sessionId: created.id }), null)
  assert.equal((await router.storageOf({ sessionId: created.id })).storage, null)
})

test('路由：索引损坏时拒绝读写并提示', async () => {
  const context = setup()
  fs.writeFileSync(context.indexFile, '{坏', 'utf8')
  const router = routerOf(context)

  await assert.rejects(() => router.create({}), /会话索引损坏/)
})

test('路由：后端重启后清理索引里的失效会话', async () => {
  const context = setup()
  const first = routerOf(context)
  const created = await first.create({ storage: 'jsonl' })
  await first.append({
    sessionId: created.id,
    record: { role: 'user', content: '一', at: 1 },
  })

  const restarted = createRouter({
    indexFile: context.indexFile,
    backends: [memoryBackend('jsonl')],
    now: () => context.clock.value,
    random: () => 'abc123',
  })

  assert.equal(await restarted.latest(), null)
  assert.deepEqual(await restarted.list(), [])
})

test('后端登记簿：支持未知第三方后端动态登记、冲突拒绝、断线清理及会话读写转换', async () => {
  const { createBackendRegistry } = await import('../registry.ts')
  const context = setup()
  const closed: string[] = []
  const store = new Map<string, Backend>([
    ['jsonl', context.jsonl],
    ['custom', memoryBackend('custom')],
  ])

  const registry = createBackendRegistry((name, binding) => {
    const backend = store.get(name)
    assert.ok(backend !== undefined)
    const token = binding.token
    return {
      backend,
      close: () => {
        closed.push(`${name}@${token}`)
      },
    }
  })

  const cJsonl = new AbortController()
  const itJsonl = registry
    .attach(
      { name: 'jsonl', owner: 'plugin-jsonl', binding: { address: 'j.sock', token: 'tj' } },
      cJsonl.signal,
    )[Symbol.asyncIterator]()
  await itJsonl.next()

  const cCustom = new AbortController()
  const itCustom = registry
    .attach(
      { name: 'custom', owner: 'plugin-custom', binding: { address: 'c.sock', token: 'tc' } },
      cCustom.signal,
    )[Symbol.asyncIterator]()
  const ack = await itCustom.next()
  assert.deepEqual(ack.value, { registered: true, name: 'custom' })

  const conflict = registry
    .attach(
      { name: 'custom', owner: 'plugin-other', binding: { address: 'o.sock', token: 'to' } },
      new AbortController().signal,
    )[Symbol.asyncIterator]()
  await assert.rejects(() => conflict.next(), /已被 plugin-custom 占用/)

  const router = () =>
    createRouter({
      indexFile: context.indexFile,
      backends: registry.backends(),
      now: () => context.clock.value,
      random: () => 'ext123',
    })

  assert.deepEqual(router().backends(), { available: ['custom', 'jsonl'], default: 'jsonl' })
  const created = await router().create({ storage: 'custom' })
  await router().append({
    sessionId: created.id,
    record: { role: 'user', content: '第三方存储', at: 10 },
  })
  assert.equal((await router().load({ sessionId: created.id }))?.records[0]?.content, '第三方存储')
  const converted = await router().convert({ sessionId: created.id, storage: 'jsonl' })
  assert.equal(converted.from, 'custom')
  assert.equal(converted.to, 'jsonl')
  assert.equal(converted.converted, true)

  cCustom.abort()
  await itCustom.next()
  assert.deepEqual(router().backends(), { available: ['jsonl'], default: 'jsonl' })
  assert.deepEqual(closed, ['custom@tc'])

  cJsonl.abort()
  await itJsonl.next()
  assert.deepEqual(router().backends(), { available: [], default: '' })
})

test('路由：配置的默认存储未安装时报错，不静默回退到其他后端', async () => {
  const context = setup()
  const router = createRouter({
    indexFile: context.indexFile,
    backends: [context.jsonl],
    defaultStorage: 'tree',
    now: () => context.clock.value,
    random: () => 'abc123',
  })
  await assert.rejects(() => router.create({}), /tree.*未安装/)
  const explicit = await router.create({ storage: 'jsonl' })
  assert.equal(explicit.storage, 'jsonl')
})

test('路由：默认存储设为 tree 时新会话落在树形后端', async () => {
  const context = setup()
  const router = createRouter({
    indexFile: context.indexFile,
    backends: [context.jsonl, context.tree],
    defaultStorage: 'tree',
    now: () => context.clock.value,
    random: () => 'tree01',
  })
  assert.deepEqual(router.backends(), { available: ['jsonl', 'tree'], default: 'tree' })
  const created = await router.create({})
  assert.equal(created.storage, 'tree')
})
