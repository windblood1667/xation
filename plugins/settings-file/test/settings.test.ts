import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createSettings } from '../settings.ts'

function file(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xation-settings-')), 'settings.json')
}

test('没有文件时读回空对象', () => {
  const settings = createSettings(file())
  assert.deepEqual(settings.all(), {})
})

test('写入后能读回，且保留其它键', () => {
  const target = file()
  const settings = createSettings(target)
  settings.set({ key: 'model.baseUrl', value: 'https://a' })
  settings.set({ key: 'model.model', value: 'm' })

  assert.equal(settings.get({ key: 'model.baseUrl' }), 'https://a')
  assert.deepEqual(settings.all(), { 'model.baseUrl': 'https://a', 'model.model': 'm' })
})

test('空键被拒绝', () => {
  const settings = createSettings(file())
  assert.throws(() => settings.set({ key: '  ', value: 'x' }), /不能为空/)
})

test('重复写入覆盖旧值', () => {
  const settings = createSettings(file())
  settings.set({ key: 'k', value: '旧' })
  settings.set({ key: 'k', value: '新' })
  assert.equal(settings.get({ key: 'k' }), '新')
})
