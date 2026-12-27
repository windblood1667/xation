import type { ModelProfile, ModelSetting } from './model-profiles.ts'

export const MODEL_OVERRIDE_KEYS = [
  'model.override.provider',
  'model.override.baseUrl',
  'model.override.apiKey',
  'model.override.model',
  'model.override.protocol',
  'model.override.contextWindow',
] as const

export function modelOverrideSettings(profile: ModelProfile): readonly ModelSetting[] {
  return [
    { key: 'model.override.provider', value: profile.provider },
    { key: 'model.override.baseUrl', value: profile.baseUrl },
    { key: 'model.override.apiKey', value: profile.apiKey },
    { key: 'model.override.model', value: profile.model },
    { key: 'model.override.protocol', value: profile.protocol },
    {
      key: 'model.override.contextWindow',
      value: profile.contextWindow === undefined ? '' : String(profile.contextWindow),
    },
  ]
}

export function clearModelOverrideSettings(): readonly ModelSetting[] {
  return MODEL_OVERRIDE_KEYS.map((key) => ({ key, value: '' }))
}

export function modelOverridePresent(stored: Record<string, string>): boolean {
  return MODEL_OVERRIDE_KEYS.some((key) => (stored[key] ?? '').length > 0)
}

export type SessionModelCommand =
  | { readonly kind: 'not-session' }
  | { readonly kind: 'status' }
  | { readonly kind: 'clear' }
  | { readonly kind: 'switch'; readonly query: string }

export function parseSessionModelCommand(rest: string): SessionModelCommand {
  let value: string | null = null
  if (rest === '--session' || rest.startsWith('--session ')) {
    value = rest.slice('--session'.length).trim()
  } else if (rest === 'session' || rest.startsWith('session ')) {
    value = rest.slice('session'.length).trim()
  }
  if (value === null) return { kind: 'not-session' }
  if (value.length === 0) return { kind: 'status' }
  if (value === 'off' || value === 'clear') return { kind: 'clear' }
  return { kind: 'switch', query: value }
}
