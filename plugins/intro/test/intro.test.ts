import { test } from 'node:test'
import assert from 'node:assert/strict'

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

test('缺配置时需要引导，验证通过后才算完成', async () => {
  const settings = memorySettings()
  const intro = createIntro(settings)
  assert.equal(await intro.needsSetup(), true)

  await intro.submit({ 'model.baseUrl': 'https://a', 'model.apiKey': 'k', 'model.model': 'm' })
  assert.equal(await intro.needsSetup(), true)

  await settings.call('set', { key: 'model.verified', value: 'true' })
  assert.equal(await intro.needsSetup(), false)
  assert.deepEqual(await intro.status(), { configured: true })
})

test('预设覆盖常见提供商，自定义保持空白', () => {
  const intro = createIntro(memorySettings())
  const presets = intro.presets()
  assert.ok(presets.some((preset) => preset.id === 'deepseek'))
  const custom = presets.find((preset) => preset.id === 'custom')
  assert.equal(custom?.baseUrl, '')
})

test('少填一项会被拒绝，并点名是哪一项', async () => {
  const intro = createIntro(memorySettings())
  await assert.rejects(
    () => intro.submit({ 'model.baseUrl': 'https://a', 'model.apiKey': '', 'model.model': 'm' }),
    /API 密钥/,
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
