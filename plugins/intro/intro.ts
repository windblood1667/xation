import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'

export interface Field {
  readonly key: string
  readonly label: string
  readonly example: string
  readonly secret?: boolean
}

export interface Preset {
  readonly id: string
  readonly label: string
  readonly baseUrl: string
  readonly model: string
}

const CUSTOM: Preset = { id: 'custom', label: '自定义', baseUrl: '', model: '' }

function providersFile(): string {
  return process.env['XATION_PROVIDERS_FILE'] ?? path.join(xationHome(), 'providers.json')
}

export function loadPresets(file: string = providersFile()): Preset[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    const raw = Array.isArray(parsed)
      ? parsed
      : parsed !== null && typeof parsed === 'object' && Array.isArray((parsed as { providers?: unknown }).providers)
        ? (parsed as { providers: unknown[] }).providers
        : []

    const presets: Preset[] = []
    for (const entry of raw) {
      if (entry === null || typeof entry !== 'object') continue
      const record = entry as Record<string, unknown>
      if (typeof record['id'] !== 'string' || record['id'].length === 0) continue
      if (typeof record['label'] !== 'string' || record['label'].length === 0) continue
      presets.push({
        id: record['id'],
        label: record['label'],
        baseUrl: typeof record['baseUrl'] === 'string' ? record['baseUrl'] : '',
        model: typeof record['model'] === 'string' ? record['model'] : '',
      })
    }

    if (!presets.some((preset) => preset.id === 'custom')) presets.push(CUSTOM)
    return presets
  } catch {
    // 没有配置文件或格式错误：只提供自定义输入
    return [CUSTOM]
  }
}

export interface SettingsClient {
  call(method: string, payload?: unknown): Promise<unknown>
}

const FIELDS: readonly Field[] = [
  {
    key: 'model.baseUrl',
    label: 'API 地址',
    example: 'https://your-endpoint/v1',
  },
  { key: 'model.apiKey', label: 'API 密钥', example: 'sk-...', secret: true },
  { key: 'model.model', label: '模型名', example: 'your-model' },
]

export function createIntro(settings: SettingsClient) {
  async function stored(): Promise<Record<string, string>> {
    return (await settings.call('all', {})) as Record<string, string>
  }

  async function needsSetup(): Promise<boolean> {
    const values = await stored()
    if (values['model.verified'] === 'false') return true
    return FIELDS.some((field) => (values[field.key] ?? '').trim().length === 0)
  }

  return {
    fields: () => FIELDS.map((field) => ({ ...field })),

    presets: () => loadPresets(),

    needsSetup,

    async submit(values: Record<string, unknown>): Promise<{ saved: boolean }> {
      for (const field of FIELDS) {
        const value = String(values[field.key] ?? '').trim()
        if (value.length === 0) {
          throw new Error(`缺少 ${field.label}。下一步：重新填写 ${field.key}`)
        }
      }

      for (const field of FIELDS) {
        await settings.call('set', {
          key: field.key,
          value: String(values[field.key] ?? '').trim(),
        })
      }

      await settings.call('set', { key: 'model.verified', value: 'false' })

      return { saved: true }
    },

    async status(): Promise<{ configured: boolean }> {
      return { configured: !(await needsSetup()) }
    },
  }
}
