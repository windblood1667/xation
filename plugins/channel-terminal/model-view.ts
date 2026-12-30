import type { EffortLevel } from './contracts/chat-model/types.ts'

export type ModelProtocol = string

export const DEFAULT_MODEL_PROTOCOL: ModelProtocol = 'auto'

export interface ModelProfile {
  readonly provider: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly protocol: ModelProtocol
  readonly verified: boolean
  readonly contextWindow?: number
  readonly hidden?: boolean
}

export interface Provider {
  readonly name: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly protocol: ModelProtocol
  readonly models: readonly string[]
  readonly hidden?: boolean
}

export interface ProviderGroup {
  readonly name: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly profiles: readonly ModelProfile[]
}

export interface ModelRegistryState {
  readonly providers: readonly Provider[]
  readonly profiles: readonly ModelProfile[]
  readonly groups: readonly ProviderGroup[]
  readonly active: ModelProfile
  readonly base: ModelProfile
  readonly sessionOverride: ModelProfile | null
  readonly pinned: boolean
  readonly effort: EffortLevel | null
  readonly effortLevels: readonly EffortLevel[]
  readonly availableProtocols: readonly string[]
}

export type ModelQueryResolution =
  | { readonly kind: 'profile'; readonly profile: ModelProfile }
  | { readonly kind: 'provider'; readonly group: ProviderGroup }
  | { readonly kind: 'ambiguous'; readonly profiles: readonly ModelProfile[] }
  | { readonly kind: 'none' }

export const EMPTY_MODEL_PROFILE: ModelProfile = {
  provider: '',
  baseUrl: '',
  apiKey: '',
  model: '',
  protocol: DEFAULT_MODEL_PROTOCOL,
  verified: false,
}

const PROTOCOL_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/

export function normalizeModelProtocol(value: string | undefined): ModelProtocol | null {
  const normalized = (value ?? '').trim().toLowerCase()
  if (normalized === 'auto') return 'auto'
  if (normalized === 'chat-completions' || normalized === 'chat' || normalized === 'completions') {
    return 'chat-completions'
  }
  if (normalized === 'responses' || normalized === 'response') return 'responses'
  return PROTOCOL_ID.test(normalized) ? normalized : null
}

export function profileLabel(profile: ModelProfile): string {
  return profile.provider.length > 0 ? `${profile.provider} / ${profile.model}` : profile.model
}

export function protocolBadge(profile: ModelProfile): string {
  return profile.protocol === DEFAULT_MODEL_PROTOCOL ? '' : profile.protocol
}

export function filterModelProfiles(
  profiles: readonly ModelProfile[],
  query: string,
): ModelProfile[] {
  const normalized = query.trim().toLowerCase()
  if (normalized.length === 0) return [...profiles]
  return profiles.filter((profile) => {
    const label = `${profile.provider}/${profile.model}`.toLowerCase()
    return (
      profile.model.toLowerCase().includes(normalized) ||
      profile.provider.toLowerCase().includes(normalized) ||
      label.includes(normalized) ||
      profile.baseUrl.toLowerCase().includes(normalized)
    )
  })
}

export function isProfileHidden(
  profile: ModelProfile,
  providers: readonly Provider[],
): boolean {
  if (profile.hidden === true) return true
  return providers.some(
    (provider) =>
      provider.hidden === true &&
      provider.baseUrl === profile.baseUrl &&
      provider.name.toLowerCase() === profile.provider.toLowerCase(),
  )
}

export function filterVisibleModelProfiles(
  profiles: readonly ModelProfile[],
  providers: readonly Provider[],
  mode: 'strict' | 'tabs',
  showHidden: boolean,
): ModelProfile[] {
  if (mode === 'tabs' && showHidden) return [...profiles]
  return profiles.filter((profile) => !isProfileHidden(profile, providers))
}

export function findProviderGroup(
  groups: readonly ProviderGroup[],
  query: string,
): ProviderGroup | null {
  const normalized = query.trim().toLowerCase()
  if (normalized.length === 0) return null
  return groups.find((group) => group.name.toLowerCase() === normalized) ?? null
}

export function sameProvider(
  a: Pick<Provider, 'name' | 'baseUrl'>,
  b: Pick<Provider, 'name' | 'baseUrl'>,
): boolean {
  return (
    a.name.trim().toLowerCase() === b.name.trim().toLowerCase() &&
    a.baseUrl.trim().replace(/\/+$/, '').toLowerCase() ===
      b.baseUrl.trim().replace(/\/+$/, '').toLowerCase()
  )
}

export function sameModelProfile(
  a: Pick<ModelProfile, 'provider' | 'baseUrl' | 'model'>,
  b: Pick<ModelProfile, 'provider' | 'baseUrl' | 'model'>,
): boolean {
  return (
    a.provider.trim().toLowerCase() === b.provider.trim().toLowerCase() &&
    a.baseUrl.trim().replace(/\/+$/, '').toLowerCase() ===
      b.baseUrl.trim().replace(/\/+$/, '').toLowerCase() &&
    a.model === b.model
  )
}

export function validEndpoint(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0
  } catch {
    return false
  }
}

function positiveContextWindow(value: unknown): number | undefined {
  const num = Number(value)
  return Number.isInteger(num) && num > 0 ? num : undefined
}

function hostLabel(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname
  } catch {
    return ''
  }
}

export function initialModelSnapshot(
  stored: Record<string, string>,
  env: Record<string, string | undefined>,
): ModelRegistryState {
  const baseUrl = (env['XATION_BASE_URL'] || stored['model.baseUrl'] || '').trim().replace(/\/+$/, '')
  const model = (env['XATION_MODEL'] || stored['model.model'] || '').trim()
  const apiKey = (env['XATION_API_KEY'] || stored['model.apiKey'] || '').trim()
  const pinned = Boolean(
    env['XATION_BASE_URL'] ||
      env['XATION_API_KEY'] ||
      env['XATION_MODEL'] ||
      env['XATION_MODEL_PROTOCOL'],
  )
  const provider = (pinned ? '' : (stored['model.provider'] ?? '').trim()) || (baseUrl.length > 0 ? hostLabel(baseUrl) : '')
  const protocol =
    normalizeModelProtocol(env['XATION_MODEL_PROTOCOL']) ??
    normalizeModelProtocol(stored['model.protocol']) ??
    DEFAULT_MODEL_PROTOCOL
  const contextWindow =
    positiveContextWindow(env['XATION_CONTEXT_WINDOW']) ??
    positiveContextWindow(stored['model.contextWindow'])
  const active: ModelProfile = {
    provider,
    baseUrl,
    apiKey,
    model,
    protocol,
    verified: !pinned && stored['model.verified'] === 'true',
    ...(contextWindow === undefined ? {} : { contextWindow }),
  }
  const effortRaw = env['XATION_EFFORT'] ?? stored['model.effort']
  const effort =
    effortRaw === 'auto' ||
    effortRaw === 'low' ||
    effortRaw === 'medium' ||
    effortRaw === 'high' ||
    effortRaw === 'xhigh' ||
    effortRaw === 'max'
      ? effortRaw
      : null
  return {
    providers: [],
    profiles: [],
    groups: [],
    active,
    base: active,
    sessionOverride: null,
    pinned,
    effort,
    effortLevels: ['auto', 'low', 'medium', 'high'],
    availableProtocols: [],
  }
}

export function needsInitialSetup(
  stored: Record<string, string>,
  env: Record<string, string | undefined>,
): boolean {
  const pinned = Boolean(
    env['XATION_BASE_URL'] ||
      env['XATION_API_KEY'] ||
      env['XATION_MODEL'] ||
      env['XATION_MODEL_PROTOCOL'],
  )
  if (pinned) return false
  if (stored['model.verified'] === 'false') return true
  return (
    (stored['model.baseUrl'] ?? '').trim().length === 0 ||
    (stored['model.apiKey'] ?? '').trim().length === 0 ||
    (stored['model.model'] ?? '').trim().length === 0
  )
}
