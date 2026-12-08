import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { appendHistory, loadHistory, searchHistory } from '../history.ts'

test('history: 追加后能按顺序读回', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-history-'))
  const file = join(dir, 'history.jsonl')

  try {
    appendHistory('第一条', dir, file, 1)
    appendHistory('第二条', dir, file, 2)
    assert.deepEqual(loadHistory(10, file), ['第一条', '第二条'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('history: 搜索从新到旧，空查询返回最近记录', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-history-'))
  const file = join(dir, 'history.jsonl')

  try {
    appendHistory('修复登录', dir, file, 1)
    appendHistory('写测试', dir, file, 2)
    appendHistory('登录失败排查', dir, file, 3)

    assert.deepEqual(
      searchHistory('登录', 10, file).map((entry) => entry.text),
      ['登录失败排查', '修复登录'],
    )
    assert.equal(searchHistory('', 2, file).length, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('history: 坏行不影响其余记录', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-history-'))
  const file = join(dir, 'history.jsonl')
  writeFileSync(file, '{ broken\n{"text":"好的","at":1,"cwd":""}\n')

  try {
    assert.deepEqual(loadHistory(10, file), ['好的'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
