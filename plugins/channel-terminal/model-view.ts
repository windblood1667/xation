import type { EffortLevel } from './contracts/chat-model/types.ts'

export type ModelProtocol = 'auto' | 'chat-completions' | 'responses'

export const DEFAULT_MODEL_PROTOCOL: ModelProtocol = 'auto'

export interface ModelProfile {
  readonly provider: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly protocol: ModelProtocol
  readonly verified: boolean
  readonly contextWindow?: number
}

export interface Provider {
  readonly name: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly protocol: ModelProtocol
  readonly models: readonly string[]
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

export function normalizeModelProtocol(value: string | undefined): ModelProtocol | null {
  const normalized = (value ?? '').trim().toLowerCase()
  if (normalized === 'auto') return 'auto'
  if (normalized === 'chat-completions' || normalized === 'chat' || normalized === 'completions') {
    return 'chat-completions'
  }
  if (normalized === 'responses' || normalized === 'response') return 'responses'
  return null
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
