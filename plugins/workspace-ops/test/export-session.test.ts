import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'

import { formatSessionExport, planExport, uniquePath } from '../export-session.ts'

test('export: 会话格式包含角色和正文', () => {
  assert.equal(
    formatSessionExport([
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '你好。' },
    ]),
    '[user]\n你好\n\n[assistant]\n你好。\n',
  )
})

test('export: 默认路径按时间戳生成且遇到同名顺延，不覆盖', () => {
  const now = new Date('2026-12-19T01:02:03.456Z')
  const taken = new Set<string>()
  const first = planExport('', {
    home: 'H:/home',
    cwd: 'H:/ws',
    now,
    exists: (path) => taken.has(path),
  })
  assert.equal(first.explicit, false)
  assert.equal(first.force, false)
  assert.match(first.target, /exports[/\\]session-2026-12-19T01-02-03-456Z\.txt$/)
  taken.add(first.target)
  const second = planExport('', {
    home: 'H:/home',
    cwd: 'H:/ws',
    now,
    exists: (path) => taken.has(path),
  })
  assert.notEqual(second.target, first.target)
  assert.match(second.target, /-1\.txt$/)
})

test('export: 显式路径报告已存在，--force 只清除覆盖保护标记', () => {
  const home = path.resolve('mock-home')
  const cwd = path.resolve('mock-ws')
  const target = path.resolve(cwd, 'out.txt')
  const existing = new Set([target])
  const plain = planExport('out.txt', {
    home,
    cwd,
    exists: (candidate) => existing.has(candidate),
  })
  assert.equal(plain.explicit, true)
  assert.equal(plain.exists, true)
  assert.equal(plain.force, false)

  const forced = planExport('--force out.txt', {
    home,
    cwd,
    exists: (candidate) => existing.has(candidate),
  })
  assert.equal(forced.target, plain.target)
  assert.equal(forced.force, true)
})

test('export: 唯一路径在当前文件系统中也可用', () => {
  const exists = (path: string): boolean => path === 'a.txt' || path === 'a-1.txt'
  assert.equal(uniquePath('a.txt', exists), 'a-2.txt')
  assert.equal(uniquePath('b.txt', exists), 'b.txt')
})
