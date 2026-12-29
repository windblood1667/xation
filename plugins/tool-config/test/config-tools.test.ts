import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createConfigTools } from '../config-tools.ts'
import { runToolConformance } from '../contracts/tool/testkit.ts'

function tempHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'xation-tool-config-'))
}

runToolConformance('tool-config', () => createConfigTools({ home: tempHome() }))

test('statusline 配置写入、预览读取、事件通知与回滚', async () => {
  const home = tempHome()
  const events: Array<{ method: string; payload: unknown }> = []
  try {
    const tools = createConfigTools({
      home,
      events: {
        call: async (method, payload) => {
          events.push({ method, payload })
          return true
        },
      },
    })

    const initial = JSON.parse(await tools.call({ name: 'config_read', args: { target: 'statusline' } }))
    assert.deepEqual(initial.items, ['cwd', 'context', 'effort', 'tokens', 'model'])

    const result = await tools.call({
      name: 'config_configure',
      args: {
        target: 'statusline',
        reason: 'Simplify the status line',
        changes: { items: ['model', 'context'], separator: ' | ', showMode: false },
      },
    })
    assert.match(result, /已更新状态栏配置/)
    assert.equal(events.length, 1)
    assert.equal((events[0]?.payload as { topic?: string }).topic, 'config.changed')

    const updated = JSON.parse(await tools.call({ name: 'config_read', args: { target: 'statusline' } }))
    assert.deepEqual(updated, { items: ['model', 'context'], separator: ' | ', showMode: false })

    await tools.call({ name: 'config_rollback', args: { reason: 'Undo test' } })
    assert.equal(fs.existsSync(path.join(home, 'tui.json')), false)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('拒绝修改密钥、信任、权限与非法主题/状态栏项', async () => {
  const home = tempHome()
  try {
    const tools = createConfigTools({ home })

    await assert.rejects(
      async () =>
        tools.call({
          name: 'config_configure',
          args: { target: 'settings', reason: 'test', changes: { 'model.apiKey': 'sk-bad' } },
        }),
      /禁止修改敏感/,
    )
    await assert.rejects(
      async () =>
        tools.call({
          name: 'config_configure',
          args: { target: 'settings', reason: 'test', changes: { 'trust.enabled': 'false' } },
        }),
      /禁止修改敏感/,
    )
    await assert.rejects(
      async () =>
        tools.call({
          name: 'config_configure',
          args: { target: 'statusline', reason: 'test', changes: { items: ['bad-key'] } },
        }),
      /statusLine\.items/,
    )
    await assert.rejects(
      async () =>
        tools.call({
          name: 'config_configure',
          args: { target: 'theme', reason: 'test', changes: { name: '../escape', colors: { accent: '#ffffff' } } },
        }),
      /主题名/,
    )
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('主题创建激活与 settings 读取脱敏', async () => {
  const home = tempHome()
  try {
    const settingsStore: Record<string, string> = {
      'model.apiKey': 'sk-secret-value',
      'model.providers': JSON.stringify([
        { name: 'Test', baseUrl: 'https://example.test', apiKey: 'sk-nested-provider-key' },
      ]),
      'recap.enabled': 'true',
    }
    const tools = createConfigTools({
      home,
      settings: {
        call: async (method, payload) => {
          if (method === 'all') return { ...settingsStore }
          if (method === 'set') {
            const p = payload as { key: string; value: string }
            settingsStore[p.key] = p.value
            return true
          }
          return null
        },
      },
    })

    const readSettings = await tools.call({ name: 'config_read', args: { target: 'settings' } })
    assert.ok(!readSettings.includes('sk-secret-value'))
    assert.ok(!readSettings.includes('sk-nested-provider-key'))
    assert.match(readSettings, /REDACTED/)

    const themes = JSON.parse(await tools.call({ name: 'config_read', args: { target: 'themes' } }))
    assert.ok(Array.isArray(themes.bundledThemes))
    assert.ok(themes.bundledThemes.includes('claude-code'))

    await tools.call({
      name: 'config_configure',
      args: {
        target: 'theme',
        reason: 'Soften accent',
        changes: { name: 'soft-night', colors: { accent: '#99aaff' }, activate: true },
      },
    })
    assert.ok(fs.existsSync(path.join(home, 'themes', 'soft-night.json')))
    const tui = JSON.parse(await tools.call({ name: 'config_read', args: { target: 'tui' } }))
    assert.equal(tui.theme, 'soft-night')
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('plugin_manage 调用 market 安装与热重载', async () => {
  const home = tempHome()
  const calls: Array<{ method: string; payload: unknown }> = []
  try {
    const tools = createConfigTools({
      home,
      market: {
        call: async (method, payload) => {
          calls.push({ method, payload })
          return { ok: true, method }
        },
      },
    })

    await tools.call({
      name: 'plugin_manage',
      args: { action: 'install', source: '/tmp/demo-plugin', reason: 'Install helper plugin' },
    })
    await tools.call({
      name: 'plugin_manage',
      args: { action: 'reload', name: 'demo-plugin', reason: 'Hot reload plugin' },
    })
    assert.deepEqual(calls, [
      { method: 'install', payload: { source: '/tmp/demo-plugin', trust: true } },
      { method: 'reload', payload: { name: 'demo-plugin' } },
    ])
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
