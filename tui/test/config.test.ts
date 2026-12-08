import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { readMode, writeMode } from '../src/config.ts'

test('没有配置时默认普通视图', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xation-config-')), 'config.json')
  assert.equal(readMode(file), 'inline')
})

test('写入后能读回，且保留其它字段', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xation-config-')), 'config.json')
  fs.writeFileSync(file, '{"other":1}', 'utf8')

  writeMode('fullscreen', file)
  assert.equal(readMode(file), 'fullscreen')

  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { other?: number; tui?: string }
  assert.equal(parsed.other, 1)
  assert.equal(parsed.tui, 'fullscreen')

  writeMode('inline', file)
  assert.equal(readMode(file), 'inline')
  const classic = JSON.parse(fs.readFileSync(file, 'utf8')) as { other?: number; tui?: string }
  assert.equal(classic.other, 1)
  assert.equal(classic.tui, 'classic')
})
