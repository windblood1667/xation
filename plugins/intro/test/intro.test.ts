import { test } from 'node:test'
import assert from 'node:assert/strict'

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createIntro } from '../intro.ts'
import type { SettingsClient } from '../intro.ts'

function memorySettings(initial: Record<string, string> = {}): SettingsClient {
  const data = { ...initial }
  return {
    async call(method: string, payload?: unknown) {
      if (method === 'all') return { ...data }
      if (method === 'set') {
        const input = payload as { key: string; value: string }
        data[input.key] = input.value
        return true
      }
      return null
    },
  }
}

test('缺连接字段时需要引导，字段齐全后不再反复触发', async () => {
  const settings = memorySettings()
  const intro = createIntro(settings)
  assert.equal(await intro.needsSetup(), true)

  await intro.submit({ 'model.baseUrl': 'https://a', 'model.apiKey': 'k', 'model.model': 'm' })
  assert.equal(await intro.needsSetup(), false)
  assert.deepEqual(await intro.status(), { configured: true })

  await settings.call('set', { key: 'model.verified', value: 'false' })
  assert.equal(await intro.needsSetup(), false)
})

test('预设只来自用户 providers.json，自定义始终存在', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-providers-'))
  const file = join(dir, 'providers.json')
  writeFileSync(
    file,
    JSON.stringify({
      providers: [
        {
          id: 'mine',
          label: '我的端点',
          baseUrl: 'https://example.test/v1',
          model: 'm',
          protocol: 'responses',
        },
      ],
    }),
  )
  process.env['XATION_PROVIDERS_FILE'] = file

  try {
    const presets = createIntro(memorySettings()).presets()
    assert.equal(presets.find((preset) => preset.id === 'mine')?.protocol, 'responses')
    assert.equal(presets.find((preset) => preset.id === 'custom')?.baseUrl, '')
  } finally {
    delete process.env['XATION_PROVIDERS_FILE']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('没有 providers.json 时只有自定义，不内置任何提供商', () => {
  process.env['XATION_PROVIDERS_FILE'] = join(tmpdir(), 'xation-no-providers.json')
  try {
    assert.deepEqual(
      createIntro(memorySettings()).presets().map((preset) => preset.id),
      ['custom'],
    )
  } finally {
    delete process.env['XATION_PROVIDERS_FILE']
  }
})

test('少填一项会被拒绝，并点名是哪一项', async () => {
  const intro = createIntro(memorySettings())
  await assert.rejects(
    () =>
      intro.submit(
        { 'model.baseUrl': 'https://a', 'model.apiKey': '', 'model.model': 'm' },
        'zh-CN',
      ),
    /API 密钥/,
  )
  await assert.rejects(
    () => intro.submit({ 'model.baseUrl': 'https://a', 'model.apiKey': '', 'model.model': 'm' }),
    /Missing API key/,
  )
})

test('字段顺序固定，密钥标为敏感', () => {
  const intro = createIntro(memorySettings())
  const fields = intro.fields()
  assert.deepEqual(
    fields.map((field) => field.key),
    ['model.baseUrl', 'model.apiKey', 'model.model'],
  )
  assert.equal(fields[1]?.secret, true)
})

test('字段与自定义预设按界面语言切换', () => {
  const intro = createIntro(memorySettings())
  const english = intro.fields('en')
  assert.deepEqual(
    english.map((field) => field.label),
    ['API endpoint', 'API key', 'Model'],
  )
  assert.equal(intro.presets('en').find((preset) => preset.id === 'custom')?.label, 'Custom')
  assert.equal(intro.presets('zh-CN').find((preset) => preset.id === 'custom')?.label, '自定义')
})

test('偏好默认值保险：默认英文、开启更新、线性存储、关终端停止后台任务', async () => {
  const intro = createIntro(memorySettings())
  assert.deepEqual(await intro.preferences(), {
    language: 'en',
    updateCheck: true,
    sessionStorage: 'jsonl',
    jobsOnClose: 'stop',
    completed: false,
  })
})

test('保存偏好会写入语言、更新开关、存储偏好和关终端后台策略并标记完成', async () => {
  const settings = memorySettings()
  const intro = createIntro(settings)
  const saved = await intro.savePreferences({
    language: 'zh-CN',
    updateCheck: false,
    sessionStorage: 'tree',
    jobsOnClose: 'keep',
  })
  assert.deepEqual(saved, {
    language: 'zh-CN',
    updateCheck: false,
    sessionStorage: 'tree',
    jobsOnClose: 'keep',
    completed: true,
  })
  assert.deepEqual(await intro.preferences(), saved)
})
