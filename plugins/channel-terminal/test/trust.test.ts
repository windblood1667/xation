import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { isTrusted, trustDirectory } from '../trust.ts'

test('trust: 默认未信任，确认后记住目录', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-trust-'))
  const file = join(dir, 'trust.json')
  const workspace = join(dir, 'project')

  try {
    assert.equal(isTrusted(workspace, file), false)
    trustDirectory(workspace, file)
    assert.equal(isTrusted(workspace, file), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('trust: 不同目录互不影响', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-trust-'))
  const file = join(dir, 'trust.json')

  try {
    trustDirectory(join(dir, 'one'), file)
    assert.equal(isTrusted(join(dir, 'two'), file), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('trust: 坏文件按未信任处理', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-trust-'))
  const file = join(dir, 'trust.json')
  writeFileSync(file, '{ broken')

  try {
    assert.equal(isTrusted(dir, file), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
