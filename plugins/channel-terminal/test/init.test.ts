import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { initProjectMemory } from '../init.ts'

test('init: 生成 XATION.md，带目录和 package script', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-init-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }))
  writeFileSync(join(dir, 'go.mod'), 'module demo\n')

  try {
    const message = initProjectMemory(dir, 'zh-CN')
    assert.match(message, /已生成/)
    const target = join(dir, 'XATION.md')
    assert.equal(existsSync(target), true)
    const content = readFileSync(target, 'utf8')
    assert.match(content, /Node \/ TypeScript/)
    assert.match(content, /Go/)
    assert.match(content, /node --test/)
    assert.match(content, /package\.json/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('init: 已有 XATION.md 时不覆盖', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-init-existing-'))
  writeFileSync(join(dir, 'XATION.md'), '用户内容\n')

  try {
    const message = initProjectMemory(dir, 'zh-CN')
    assert.match(message, /已存在/)
    assert.equal(readFileSync(join(dir, 'XATION.md'), 'utf8'), '用户内容\n')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('init: 英文界面生成英文 XATION.md', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-init-en-'))
  try {
    const message = initProjectMemory(dir, 'en')
    assert.match(message, /Generated/)
    const content = readFileSync(join(dir, 'XATION.md'), 'utf8')
    assert.match(content, /# Project conventions/)
    assert.doesNotMatch(content, /\p{Script=Han}/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
