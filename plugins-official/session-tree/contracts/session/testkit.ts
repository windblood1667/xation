import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { SessionStore } from './types.ts'

export function runSessionConformance(name: string, create: () => SessionStore): void {
  test(`${name}：追加后按顺序读回`, () => {
    const store = create()
    store.append({ sessionId: 'a', record: { role: 'user', content: '一', at: 1 } })
    store.append({ sessionId: 'a', record: { role: 'assistant', content: '二', at: 2 } })

    const data = store.load({ sessionId: 'a' })
    assert.ok(data !== null)
    assert.deepEqual(
      data.records.map((record) => record.content),
      ['一', '二'],
    )
  })

  test(`${name}：真实用量与 Worked 收尾信息原样往返`, () => {
    const store = create()
    const record = {
      role: 'assistant' as const,
      content: '完成',
      at: 3,
      usage: { inputTokens: 120, outputTokens: 30, contextWindow: 8192 },
      worked: { durationMs: 1500, tokens: 30 },
    }
    store.append({ sessionId: 'a', record })

    assert.deepEqual(store.load({ sessionId: 'a' })?.records[0], record)
  })

  test(`${name}：图片附件原样往返`, () => {
    const store = create()
    const record = {
      role: 'user' as const,
      content: '看这张图',
      at: 4,
      images: [
        {
          mimeType: 'image/png' as const,
          data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=',
          name: 'screen.png',
        },
      ],
    }
    store.append({ sessionId: 'a', record })

    assert.deepEqual(store.load({ sessionId: 'a' })?.records[0], record)
  })

  test(`${name}：不存在的会话返回 null`, () => {
    const store = create()
    assert.equal(store.load({ sessionId: 'missing' }), null)
  })

  test(`${name}：latest 指向最后写入的会话`, () => {
    const store = create()
    store.append({ sessionId: 'old', record: { role: 'user', content: '旧', at: 10 } })
    store.append({ sessionId: 'new', record: { role: 'user', content: '新', at: 20 } })

    assert.equal(store.latest()?.id, 'new')
  })

  test(`${name}：非法会话 id 被拒绝`, () => {
    const store = create()
    assert.throws(
      () => store.append({ sessionId: '../escape', record: { role: 'user', content: 'x', at: 1 } }),
      /不合法/,
    )
  })

  test(`${name}：list 包含写过的会话`, () => {
    const store = create()
    store.append({ sessionId: 'a', record: { role: 'user', content: 'x', at: 1 } })
    store.append({ sessionId: 'b', record: { role: 'user', content: 'y', at: 2 } })

    const ids = store.list().map((ref) => ref.id).sort()
    assert.deepEqual(ids, ['a', 'b'])
  })
}
