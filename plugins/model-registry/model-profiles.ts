export const MODEL_PROFILES_KEY = 'model.profiles'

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

export interface ModelProfileInput {
  readonly provider?: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly protocol?: string
  readonly verified?: boolean
  readonly contextWindow?: number
  readonly hidden?: boolean
}

export interface ProviderGroup {
  readonly name: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly profiles: readonly ModelProfile[]
}

export interface ModelSetting {
  readonly key: string
  readonly value: string
}

export type ModelQueryResolution =
  | { readonly kind: 'profile'; readonly profile: ModelProfile }
  | { readonly kind: 'provider'; readonly group: ProviderGroup }
  | { readonly kind: 'ambiguous'; readonly profiles: readonly ModelProfile[] }
  | { readonly kind: 'new' }

const CONTROL = /[\u0000-\u001f\u007f]/g

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.replace(CONTROL, '').trim() : ''
}

function normalizeBaseUrl(value: unknown): string {
  return cleanText(value).replace(/\/+$/, '')
}

function positiveInteger(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
  }
  if (typeof value !== 'string' || value.trim().length === 0) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined
}

const PROTOCOL_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/

export function normalizeModelProtocol(value: unknown): ModelProtocol | null {
  const normalized = cleanText(value).toLowerCase()
  if (normalized === 'auto') return 'auto'
  if (
    normalized === 'chat' ||
    normalized === 'chat-completions' ||
    normalized === 'chat_completions' ||
    normalized === 'completions'
  ) {
    return 'chat-completions'
  }
  if (normalized === 'response' || normalized === 'responses') return 'responses'
  return PROTOCOL_ID.test(normalized) ? normalized : null
}

function identity(profile: ModelProfile): string {
  return `${profile.provider.toLowerCase()}\u0000${profile.baseUrl}\u0000${profile.model}`
}

function dedupe(profiles: readonly ModelProfile[]): ModelProfile[] {
  const seen = new Set<string>()
  const result: ModelProfile[] = []
  for (const profile of profiles) {
    const key = identity(profile)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(profile)
  }
  return result
}

export function deriveProviderName(baseUrl: string): string {
  const trimmed = normalizeBaseUrl(baseUrl)
  if (trimmed.length === 0) return ''
  try {
    const url = new URL(trimmed)
    return url.port.length > 0 ? `${url.hostname}:${url.port}` : url.hostname
  } catch {
    return trimmed
  }
}

export function createModelProfile(input: ModelProfileInput): ModelProfile | null {
  const baseUrl = normalizeBaseUrl(input.baseUrl)
  const model = cleanText(input.model)
  if (baseUrl.length === 0 || model.length === 0) return null

  const provider = cleanText(input.provider) || deriveProviderName(baseUrl)
  const protocol = normalizeModelProtocol(input.protocol) ?? DEFAULT_MODEL_PROTOCOL
  const contextWindow = positiveInteger(input.contextWindow)
  return {
    provider,
    baseUrl,
    apiKey: cleanText(input.apiKey),
    model,
    protocol,
    verified: input.verified === true,
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(input.hidden === true ? { hidden: true } : {}),
  }
}

export function parseModelProfiles(raw: string | null | undefined): ModelProfile[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const profiles: ModelProfile[] = []
    for (const entry of parsed) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
      const record = entry as Record<string, unknown>
      const contextWindow = positiveInteger(record['contextWindow'])
      const profile = createModelProfile({
        ...(typeof record['provider'] === 'string' ? { provider: record['provider'] } : {}),
        baseUrl: typeof record['baseUrl'] === 'string' ? record['baseUrl'] : '',
        apiKey: typeof record['apiKey'] === 'string' ? record['apiKey'] : '',
        model: typeof record['model'] === 'string' ? record['model'] : '',
        ...(typeof record['protocol'] === 'string' ? { protocol: record['protocol'] } : {}),
        verified: record['verified'] === true,
        ...(contextWindow === undefined ? {} : { contextWindow }),
        ...(record['hidden'] === true ? { hidden: true } : {}),
      })
      if (profile !== null) profiles.push(profile)
    }
    return dedupe(profiles)
  } catch {
    // 配置损坏时按“尚无保存连接”处理；仍可读取旧的单连接设置并重新保存
    return []
  }
}

export function serializeModelProfiles(profiles: readonly ModelProfile[]): string {
  const normalized = profiles
    .map((profile) =>
      createModelProfile({
        provider: profile.provider,
        baseUrl: profile.baseUrl,
        apiKey: profile.apiKey,
        model: profile.model,
        protocol: profile.protocol,
        verified: profile.verified,
        ...(profile.contextWindow === undefined
          ? {}
          : { contextWindow: profile.contextWindow }),
        ...(profile.hidden === true ? { hidden: true } : {}),
      }),
    )
    .filter((profile): profile is ModelProfile => profile !== null)
  return JSON.stringify(dedupe(normalized))
}

export function upsertModelProfile(
  profiles: readonly ModelProfile[],
  input: ModelProfileInput,
): ModelProfile[] {
  const profile = createModelProfile(input)
  if (profile === null) return dedupe(profiles)

  const key = identity(profile)
  const next = [...profiles]
  const index = next.findIndex((entry) => identity(entry) === key)
  if (index === -1) next.push(profile)
  else next[index] = profile
  return dedupe(
    next.map((entry) => {
      if (
        entry === profile ||
        entry.provider !== profile.provider ||
        entry.baseUrl !== profile.baseUrl ||
        entry.apiKey === profile.apiKey
      ) {
        return entry
      }
      // 同一提供商的多个模型共用凭据；换密钥时同步到同组模型，避免切换后仍用旧密钥
      return { ...entry, apiKey: profile.apiKey, verified: false }
    }),
  )
}

export function mergeActiveProfile(
  profiles: readonly ModelProfile[],
  active: ModelProfile,
): ModelProfile[] {
  if (active.baseUrl.length === 0 || active.model.length === 0) return dedupe(profiles)
  return upsertModelProfile(profiles, active)
}

export function groupModelProviders(profiles: readonly ModelProfile[]): ProviderGroup[] {
  const groups = new Map<string, { name: string; baseUrl: string; apiKey: string; profiles: ModelProfile[] }>()
  for (const profile of dedupe(profiles)) {
    const key = `${profile.provider.toLowerCase()}\u0000${profile.baseUrl}`
    const existing = groups.get(key)
    if (existing === undefined) {
      groups.set(key, {
        name: profile.provider,
        baseUrl: profile.baseUrl,
        apiKey: profile.apiKey,
        profiles: [profile],
      })
      continue
    }
    existing.profiles.push(profile)
    if (existing.apiKey.length === 0 && profile.apiKey.length > 0) existing.apiKey = profile.apiKey
  }

  return [...groups.values()].sort(
    (left, right) =>
      left.name.localeCompare(right.name) || left.baseUrl.localeCompare(right.baseUrl),
  )
}

export function filterModelProfiles(
  profiles: readonly ModelProfile[],
  query: string,
  provider?: string,
): ModelProfile[] {
  const scoped =
    provider === undefined
      ? dedupe(profiles)
      : dedupe(profiles).filter(
          (profile) => profile.provider.toLowerCase() === provider.toLowerCase(),
        )
  const normalized = query.trim().toLowerCase()
  if (normalized.length === 0) return scoped

  const tokens = normalized.split(/\s+/).filter((token) => token.length > 0)
  return scoped.filter((profile) => {
    const haystack = [
      profile.provider,
      profile.model,
      profile.baseUrl,
      `${profile.provider}/${profile.model}`,
      `${profile.provider} / ${profile.model}`,
    ]
      .join(' ')
      .toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

export function findModelProfile(
  profiles: readonly ModelProfile[],
  query: string,
): ModelProfile | null {
  const normalized = query.trim().toLowerCase()
  if (normalized.length === 0) return null
  const all = dedupe(profiles)

  const composed = all.filter(
    (profile) =>
      `${profile.provider}/${profile.model}`.toLowerCase() === normalized ||
      `${profile.provider} / ${profile.model}`.toLowerCase() === normalized,
  )
  if (composed.length === 1) return composed[0] ?? null

  const byModel = all.filter((profile) => profile.model.toLowerCase() === normalized)
  if (byModel.length === 1) return byModel[0] ?? null

  const byBaseUrl = all.filter(
    (profile) => profile.baseUrl.toLowerCase() === normalizeBaseUrl(normalized).toLowerCase(),
  )
  if (byBaseUrl.length === 1) return byBaseUrl[0] ?? null
  return null
}

export function findProviderGroup(
  groups: readonly ProviderGroup[],
  query: string,
): ProviderGroup | null {
  const normalized = query.trim().toLowerCase()
  if (normalized.length === 0) return null
  return (
    groups.find(
      (group) =>
        group.name.toLowerCase() === normalized ||
        group.baseUrl.toLowerCase() === normalizeBaseUrl(normalized).toLowerCase(),
    ) ?? null
  )
}

export function resolveModelQuery(
  profiles: readonly ModelProfile[],
  query: string,
): ModelQueryResolution {
  const all = dedupe(profiles)
  const group = findProviderGroup(groupModelProviders(all), query)
  if (group !== null) {
    const only = group.profiles.length === 1 ? group.profiles[0] : undefined
    return only === undefined
      ? { kind: 'provider', group }
      : { kind: 'profile', profile: only }
  }

  const exact = findModelProfile(all, query)
  if (exact !== null) return { kind: 'profile', profile: exact }

  const normalized = query.trim().toLowerCase()
  const sameModel = all.filter((profile) => profile.model.toLowerCase() === normalized)
  if (sameModel.length > 1) return { kind: 'ambiguous', profiles: sameModel }
  return { kind: 'new' }
}

export function activeModelProfile(
  stored: Record<string, string>,
  environment: Record<string, string | undefined>,
  profiles: readonly ModelProfile[] = [],
): ModelProfile {
  const baseUrl = normalizeBaseUrl(
    environment['XATION_BASE_URL'] || stored['model.baseUrl'] || '',
  )
  const model = cleanText(environment['XATION_MODEL'] || stored['model.model'] || '')
  const apiKey = cleanText(environment['XATION_API_KEY'] || stored['model.apiKey'] || '')
  const pinned = Boolean(
    environment['XATION_BASE_URL'] ||
      environment['XATION_API_KEY'] ||
      environment['XATION_MODEL'],
  )
  const storedProvider = pinned ? '' : cleanText(stored['model.provider'])
  const matchingSaved =
    dedupe(profiles).find(
      (profile) =>
        profile.baseUrl === baseUrl &&
        profile.model === model &&
        (storedProvider.length === 0 || profile.provider === storedProvider),
    ) ??
    dedupe(profiles).find(
      (profile) => profile.baseUrl === baseUrl && profile.model === model,
    )
  const provider =
    storedProvider ||
    matchingSaved?.provider ||
    (baseUrl.length > 0 ? deriveProviderName(baseUrl) : '')
  const contextWindow =
    positiveInteger(environment['XATION_CONTEXT_WINDOW']) ??
    positiveInteger(stored['model.contextWindow'])
  const protocol =
    normalizeModelProtocol(environment['XATION_MODEL_PROTOCOL']) ??
    normalizeModelProtocol(stored['model.protocol']) ??
    DEFAULT_MODEL_PROTOCOL

  return {
    provider,
    baseUrl,
    apiKey,
    model,
    protocol,
    verified: !pinned && stored['model.verified'] === 'true',
    ...(contextWindow === undefined ? {} : { contextWindow }),
  }
}

export function modelProfileSettings(profile: ModelProfile): readonly ModelSetting[] {
  return [
    { key: 'model.provider', value: profile.provider },
    { key: 'model.baseUrl', value: profile.baseUrl },
    { key: 'model.apiKey', value: profile.apiKey },
    { key: 'model.model', value: profile.model },
    { key: 'model.protocol', value: profile.protocol },
    { key: 'model.verified', value: profile.verified ? 'true' : 'false' },
    {
      key: 'model.contextWindow',
      value: profile.contextWindow === undefined ? '' : String(profile.contextWindow),
    },
  ]
}

export function profileLabel(profile: ModelProfile): string {
  return profile.provider.length > 0
    ? `${profile.provider} / ${profile.model}`
    : profile.model
}

export function protocolBadge(profile: ModelProfile): string {
  return profile.protocol === DEFAULT_MODEL_PROTOCOL ? '' : profile.protocol
}
