import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { loadRecap, saveRecap } from '../recap.ts'

test('recap: 按会话读写，缺文件或坏文件返回 null', () => {
  const home = mkdtempSync(join(tmpdir(), 'xation-recap-'))

  try {
    assert.equal(loadRecap(home, 's-1'), null)

    const saved = saveRecap(home, 's-1', 4, '上次做到一半', 123)
    assert.deepEqual(saved, {
      sessionId: 's-1',
      at: 123,
      messages: 4,
      text: '上次做到一半',
    })
    assert.deepEqual(loadRecap(home, 's-1'), saved)

    saveRecap(home, 's/weird', 1, '仍然可读', 1)
    assert.equal(loadRecap(home, 's/weird')?.text, '仍然可读')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
