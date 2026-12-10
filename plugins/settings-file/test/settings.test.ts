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

test('插件注册配置项并持久化 schema', () => {
  const target = file()
  const settings = createSettings(target)
  settings.register({
    plugin: 'tool-mcp',
    items: [
      { key: 'mcp.files', label: 'MCP 配置检测', kind: 'text', default: 'mcp.json' },
      {
        key: 'mcp.mode',
        label: 'MCP 模式',
        kind: 'choice',
        values: ['auto', 'manual'],
        default: 'auto',
      },
    ],
  })

  const readBack = createSettings(target)
  assert.deepEqual(readBack.schema(), [
    {
      plugin: 'tool-mcp',
      items: [
        { key: 'mcp.files', label: 'MCP 配置检测', kind: 'text', default: 'mcp.json' },
        {
          key: 'mcp.mode',
          label: 'MCP 模式',
          kind: 'choice',
          values: ['auto', 'manual'],
          default: 'auto',
        },
      ],
    },
  ])
})

test('同一插件重复注册会替换旧配置', () => {
  const settings = createSettings(file())
  settings.register({
    plugin: 'demo',
    items: [{ key: 'demo.a', label: 'A', kind: 'text' }],
  })
  settings.register({
    plugin: 'demo',
    items: [{ key: 'demo.b', label: 'B', kind: 'boolean' }],
  })

  assert.deepEqual(settings.schema(), [
    { plugin: 'demo', items: [{ key: 'demo.b', label: 'B', kind: 'boolean' }] },
  ])
})

test('不合法或重复的配置项被拒绝', () => {
  const settings = createSettings(file())
  assert.throws(
    () => settings.register({ plugin: 'bad key', items: [] }),
    /插件名/,
  )
  assert.throws(
    () =>
      settings.register({
        plugin: 'demo',
        items: [{ key: 'bad key', label: 'A', kind: 'text' }],
      }),
    /配置项不合法/,
  )
  assert.throws(
    () =>
      settings.register({
        plugin: 'demo',
        items: [{ key: 'demo.choice', label: 'C', kind: 'choice' }],
      }),
    /配置项不合法/,
  )
  assert.throws(
    () =>
      settings.register({
        plugin: 'demo',
        items: [
          { key: 'demo.a', label: 'A', kind: 'text' },
          { key: 'demo.a', label: 'B', kind: 'text' },
        ],
      }),
    /配置键重复/,
  )
})
