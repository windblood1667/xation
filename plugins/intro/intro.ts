import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'
import { introCopy } from './copy.ts'
import type { IntroLanguage } from './copy.ts'

class IntroError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IntroError'
  }
}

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
  readonly protocol?: string
}

const CUSTOM: Preset = { id: 'custom', label: '', baseUrl: '', model: '' }

const PROTOCOL_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/

function presetProtocol(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toLowerCase()
  if (normalized === 'chat' || normalized === 'chat-completions' || normalized === 'chat_completions') {
    return 'chat-completions'
  }
  if (normalized === 'response' || normalized === 'responses') return 'responses'
  return PROTOCOL_ID.test(normalized) ? normalized : undefined
}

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
      const protocol = presetProtocol(record['protocol'])
      presets.push({
        id: record['id'],
        label: record['label'],
        baseUrl: typeof record['baseUrl'] === 'string' ? record['baseUrl'] : '',
        model: typeof record['model'] === 'string' ? record['model'] : '',
        ...(protocol === undefined ? {} : { protocol }),
      })
    }

    if (!presets.some((preset) => preset.id === 'custom')) presets.push(CUSTOM)
    return presets
  } catch {
    // 没有配置文件或格式错误：只提供自定义输入
    return [CUSTOM]
  }
}

export interface IntroPreferences {
  readonly language: IntroLanguage
  readonly updateCheck: boolean
  readonly sessionStorage: 'jsonl' | 'tree'
  readonly jobsOnClose: 'stop' | 'keep'
  readonly completed: boolean
}

export const SETTING_UI_LANGUAGE = 'ui.language'
export const SETTING_UPDATE_CHECK = 'update.check'
export const SETTING_DEFAULT_STORAGE = 'session.defaultStorage'
export const SETTING_JOBS_ON_CLOSE = 'jobs.onClose'
export const SETTING_INTRO_COMPLETED = 'intro.preferencesCompleted'

export interface SettingsClient {
  call(method: string, payload?: unknown): Promise<unknown>
}

const FIELD_DEFS: readonly {
  readonly key: 'model.baseUrl' | 'model.apiKey' | 'model.model'
  readonly labelKey: 'apiAddress' | 'apiKey' | 'model'
  readonly example: string
  readonly secret?: boolean
}[] = [
  {
    key: 'model.baseUrl',
    labelKey: 'apiAddress',
    example: 'https://your-endpoint/v1',
  },
  { key: 'model.apiKey', labelKey: 'apiKey', example: 'sk-...', secret: true },
  { key: 'model.model', labelKey: 'model', example: 'your-model' },
]

export function parsePreferences(values: Record<string, string>): IntroPreferences {
  const language: IntroLanguage = values[SETTING_UI_LANGUAGE] === 'zh-CN' ? 'zh-CN' : 'en'
  const rawUpdate = (values[SETTING_UPDATE_CHECK] ?? '').trim().toLowerCase()
  const updateCheck = rawUpdate !== 'false' && rawUpdate !== 'off' && rawUpdate !== '0'
  const sessionStorage: 'jsonl' | 'tree' =
    values[SETTING_DEFAULT_STORAGE] === 'tree' ? 'tree' : 'jsonl'
  const jobsOnClose: 'stop' | 'keep' = values[SETTING_JOBS_ON_CLOSE] === 'keep' ? 'keep' : 'stop'
  const completed = values[SETTING_INTRO_COMPLETED] === 'true'
  return { language, updateCheck, sessionStorage, jobsOnClose, completed }
}

export function createIntro(settings: SettingsClient) {
  async function stored(): Promise<Record<string, string>> {
    return (await settings.call('all', {})) as Record<string, string>
  }

  async function needsSetup(): Promise<boolean> {
    const values = await stored()
    if (values['model.verified'] === 'false') return true
    return FIELD_DEFS.some((field) => (values[field.key] ?? '').trim().length === 0)
  }

  async function preferences(): Promise<IntroPreferences> {
    return parsePreferences(await stored())
  }

  async function savePreferences(
    input: Partial<Omit<IntroPreferences, 'completed'>> = {},
  ): Promise<IntroPreferences> {
    const current = await preferences()
    const next: IntroPreferences = {
      language:
        input.language === 'zh-CN' || input.language === 'en' ? input.language : current.language,
      updateCheck:
        typeof input.updateCheck === 'boolean' ? input.updateCheck : current.updateCheck,
      sessionStorage:
        input.sessionStorage === 'tree' || input.sessionStorage === 'jsonl'
          ? input.sessionStorage
          : current.sessionStorage,
      jobsOnClose:
        input.jobsOnClose === 'keep' || input.jobsOnClose === 'stop'
          ? input.jobsOnClose
          : current.jobsOnClose,
      completed: true,
    }

    await settings.call('set', { key: SETTING_UI_LANGUAGE, value: next.language })
    await settings.call('set', {
      key: SETTING_UPDATE_CHECK,
      value: next.updateCheck ? 'true' : 'false',
    })
    await settings.call('set', { key: SETTING_DEFAULT_STORAGE, value: next.sessionStorage })
    await settings.call('set', { key: SETTING_JOBS_ON_CLOSE, value: next.jobsOnClose })
    await settings.call('set', { key: SETTING_INTRO_COMPLETED, value: 'true' })
    return next
  }

  return {
    fields: (language: IntroLanguage = 'en'): Field[] => {
      const copy = introCopy(language)
      return FIELD_DEFS.map((field) => ({
        key: field.key,
        label: copy[field.labelKey],
        example: field.example,
        ...(field.secret === undefined ? {} : { secret: field.secret }),
      }))
    },

    presets: (language: IntroLanguage = 'en'): Preset[] => {
      const customLabel = introCopy(language).custom
      return loadPresets().map((preset) =>
        preset.id === 'custom' ? { ...preset, label: customLabel } : preset,
      )
    },

    needsSetup,
    preferences,
    savePreferences,

    async submit(
      values: Record<string, unknown>,
      language: IntroLanguage = 'en',
    ): Promise<{ saved: boolean }> {
      const copy = introCopy(language)
      for (const field of FIELD_DEFS) {
        const value = String(values[field.key] ?? '').trim()
        if (value.length === 0) {
          throw new IntroError(copy.missing(copy[field.labelKey], field.key))
        }
      }

      for (const field of FIELD_DEFS) {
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
