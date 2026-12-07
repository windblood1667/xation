import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseManifest } from '../src/manifest.ts'

test('缺少 name 时拒绝并指出字段路径', () => {
  assert.throws(() => parseManifest({ version: '1.0.0' }), /name/)
})

test('name 含空白时拒绝', () => {
  assert.throws(() => parseManifest({ name: 'a b', version: '1.0.0' }), /name/)
})

test('版本不是合法语义化版本时拒绝', () => {
  assert.throws(() => parseManifest({ name: 'a', version: '1.0' }), /version/)
})

test('非法版本范围被拒绝并点名字段', () => {
  assert.throws(
    () => parseManifest({ name: 'a', version: '1.0.0', requires: { x: 'not a range' } }),
    /requires\.x/,
  )
})

test('提供的能力版本必须合法', () => {
  assert.throws(
    () => parseManifest({ name: 'a', version: '1.0.0', provides: { 'chat-model': 'latest' } }),
    /provides\.chat-model/,
  )
})

test('合法清单返回同样的字段', () => {
  const manifest = {
    name: 'plugin-a',
    version: '1.0.0',
    provides: { 'chat-model': '1.0.0' },
    requires: { channel: '^1.0.0' },
  }

  assert.deepEqual(parseManifest(manifest), manifest)
})
