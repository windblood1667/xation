import { createModelProfile, DEFAULT_MODEL_PROTOCOL, groupModelProviders, normalizeModelProtocol, MODEL_PROFILES_KEY, modelProfileSettings, serializeModelProfiles } from './model-profiles.ts'
import type { Client } from '../../sdk/src/index.ts'
import type { ModelProfile, ModelProtocol, ProviderGroup } from './model-profiles.ts'
import { clearModelOverrideSettings } from './model-override.ts'

export const PROVIDERS_KEY = 'model.providers'

export type Provider = {
  readonly name: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly protocol?: ModelProtocol
  readonly models: readonly string[]
  readonly hidden?: boolean
}

export function catalogIds(value: unknown): string[] {
  if (!value || typeof value !== 'object') return []
  const list: unknown = Array.isArray(value) ? value : 'data' in value ? value.data : 'models' in value ? value.models : null
  if (!Array.isArray(list)) return []
  const names = new Set<string>()
  for (const item of list) {
    const raw: unknown = typeof item === 'string' ? item : item?.id ?? item?.name
    if (typeof raw !== 'string' || /\p{Cc}/u.test(raw)) continue
    const name = raw.trim()
    if (name && name.length <= 256) names.add(name)
  }
  return [...names]
}

export function validEndpoint(value: string): boolean {
  if (!URL.canParse(value) || /\p{Cc}/u.test(value)) return false
  const url = new URL(value)
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.hash && !url.search
}

export async function discoverModels(baseUrl: string, apiKey: string, signal: AbortSignal): Promise<string[]> {
  signal.throwIfAborted()
  if (!validEndpoint(baseUrl)) return []
  const headers = new Headers({ Accept: 'application/json' })
  try {
    if (apiKey) headers.set('Authorization', `Bearer ${apiKey}`)
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/models`, {
      headers, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return []
    }
    const names = catalogIds(await response.json())
    signal.throwIfAborted()
    return names.filter(name => !apiKey || name !== apiKey)
  } catch {
    signal.throwIfAborted()
    return []
  }
}

export function readProviders(raw: string | undefined): Provider[] {
  if (!raw) return []
  let entries: unknown
  try {
    entries = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(entries)) return []
  const result: Provider[] = []
  for (const entry of entries) {
    if (!entry || typeof entry.name !== 'string' || !entry.name.trim() || /\p{Cc}/u.test(entry.name) ||
      typeof entry.baseUrl !== 'string' || !validEndpoint(entry.baseUrl) || typeof entry.apiKey !== 'string') continue
    const protocol = normalizeModelProtocol(entry.protocol)
    result.push({ name: entry.name, baseUrl: entry.baseUrl, apiKey: entry.apiKey,
      models: catalogIds(entry.models), ...(protocol ? { protocol } : {}),
      ...(entry.hidden === true ? { hidden: true } : {}) })
  }
  return result
}

export function sameProvider(left: Pick<Provider, 'name' | 'baseUrl'>, right: Pick<Provider, 'name' | 'baseUrl'>): boolean {
  return left.baseUrl === right.baseUrl && left.name.toLowerCase() === right.name.toLowerCase()
}

export interface DeletionContext {
  readonly providers: readonly Provider[]
  readonly profiles: readonly ModelProfile[]
  readonly active: ModelProfile
  readonly base: ModelProfile
  readonly sessionOverride: ModelProfile | null
}

export interface DeletionRevision {
  providers: Provider[]
  profiles: ModelProfile[]
  active: ModelProfile
  base: ModelProfile
  baseChanged: boolean
  clearOverride: boolean
  deactivated: boolean
}

const EMPTY_PROFILE: ModelProfile = {
  provider: '',
  baseUrl: '',
  apiKey: '',
  model: '',
  protocol: DEFAULT_MODEL_PROTOCOL,
  verified: false,
}

type ModelIdentity = Pick<ModelProfile, 'provider' | 'baseUrl' | 'model'>

export function sameModelProfile(left: ModelIdentity, right: ModelIdentity): boolean {
  return left.baseUrl === right.baseUrl && left.model === right.model &&
    left.provider.toLowerCase() === right.provider.toLowerCase()
}

function configured(profile: ModelProfile): boolean {
  return profile.baseUrl.length > 0 && profile.model.length > 0
}

function buildDeletionRevision(
  context: DeletionContext,
  providers: Provider[],
  profiles: ModelProfile[],
  matches: (profile: ModelProfile) => boolean,
): DeletionRevision {
  const activeDeleted = configured(context.active) && matches(context.active)
  const baseDeleted = configured(context.base) && matches(context.base)
  return {
    providers,
    profiles,
    active: activeDeleted ? EMPTY_PROFILE : context.active,
    base: activeDeleted || baseDeleted ? EMPTY_PROFILE : context.base,
    baseChanged: activeDeleted || baseDeleted,
    clearOverride: activeDeleted && context.sessionOverride !== null,
    deactivated: activeDeleted,
  }
}

export function deleteProviderRevision(
  context: DeletionContext,
  target: Pick<Provider, 'name' | 'baseUrl'>,
): DeletionRevision {
  const matches = (profile: ModelProfile) =>
    sameProvider({ name: profile.provider, baseUrl: profile.baseUrl }, target)
  return buildDeletionRevision(
    context,
    context.providers.filter(item => !sameProvider(item, target)),
    context.profiles.filter(profile => !matches(profile)),
    matches,
  )
}

export function deleteModelRevision(
  context: DeletionContext,
  target: ModelIdentity,
): DeletionRevision {
  const matches = (profile: ModelProfile) => sameModelProfile(profile, target)
  const providers = context.providers.map(item =>
    sameProvider(item, { name: target.provider, baseUrl: target.baseUrl })
      ? { ...item, models: item.models.filter(model => model !== target.model) }
      : item,
  )
  return buildDeletionRevision(
    context,
    providers,
    context.profiles.filter(profile => !matches(profile)),
    matches,
  )
}

export function saveProvider(saved: readonly Provider[], provider: Provider): Provider[] {
  return [provider, ...saved.filter(item => !sameProvider(item, provider))]
}

export function reviseProvider(
  saved: readonly Provider[], profiles: readonly ModelProfile[], active: ModelProfile,
  original: Pick<Provider, 'name' | 'baseUrl'>, updated: Provider,
) {
  const matches = (profile: ModelProfile, target: Provider) =>
    sameProvider({ name: profile.provider, baseUrl: profile.baseUrl }, target)
  if (!sameProvider(original, updated) && (saved.some(item => sameProvider(item, updated)) ||
    profiles.some(item => matches(item, updated)) || matches(active, updated))) return null

  const migrate = (profile: ModelProfile): ModelProfile => {
    if (!sameProvider({ name: profile.provider, baseUrl: profile.baseUrl }, original)) return profile
    const protocol = updated.protocol ?? profile.protocol
    return {
      ...profile,
      provider: updated.name,
      baseUrl: updated.baseUrl,
      apiKey: updated.apiKey,
      protocol,
      verified:
        profile.verified &&
        profile.baseUrl === updated.baseUrl &&
        profile.apiKey === updated.apiKey &&
        profile.protocol === protocol,
    }
  }
  const previous = saved.find(item => sameProvider(item, original))
  const next = { ...updated, models: updated.models.length ? updated.models : previous?.models ?? [] }
  return {
    providers: previous ? saved.map(item => item === previous ? next : item) : [...saved, next],
    profiles: profiles.map(migrate), active: migrate(active),
  }
}

async function persistChanges(
  settings: Pick<Client, 'call'>,
  changes: ReadonlyArray<{ key: string; value: string }>,
  signal: AbortSignal,
): Promise<void> {
  const previous = await settings.call('all', {}, { signal })
  if (!previous || typeof previous !== 'object') throw new TypeError('Cannot read settings. Check the settings plugin.')
  const undo: Array<{ key: string; value: string }> = []
  try {
    for (const change of changes) {
      const value: unknown = Reflect.get(previous, change.key)
      if (value === change.value) continue
      await settings.call('set', change, { signal })
      undo.push({ key: change.key, value: typeof value === 'string' ? value : '' })
    }
  } catch (cause) {
    const failures: unknown[] = []
    for (const prior of undo.reverse()) {
      try {
        await settings.call('set', prior, { timeoutMs: 3000 })
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length) throw new AggregateError(failures, 'Provider rollback failed. Check settings before switching.', { cause })
    throw cause
  }
}

export async function persistRevision(
  settings: Pick<Client, 'call'>, revision: NonNullable<ReturnType<typeof reviseProvider>>,
  active: ModelProfile, signal: AbortSignal,
): Promise<void> {
  await persistChanges(settings, [
    { key: PROVIDERS_KEY, value: JSON.stringify(revision.providers) },
    { key: MODEL_PROFILES_KEY, value: serializeModelProfiles(revision.profiles) },
    ...(active !== revision.active ? modelProfileSettings(revision.active) : []),
  ], signal)
}

export async function persistDeletion(
  settings: Pick<Client, 'call'>,
  revision: DeletionRevision,
  signal: AbortSignal,
): Promise<void> {
  await persistChanges(settings, [
    { key: PROVIDERS_KEY, value: JSON.stringify(revision.providers) },
    { key: MODEL_PROFILES_KEY, value: serializeModelProfiles(revision.profiles) },
    ...(revision.baseChanged ? modelProfileSettings(revision.base) : []),
    ...(revision.clearOverride ? clearModelOverrideSettings() : []),
  ], signal)
}

export function providerGroups(profiles: readonly ModelProfile[], saved: readonly Provider[]): ProviderGroup[] {
  const groups = groupModelProviders(profiles)
  for (const provider of saved) {
    const index = groups.findIndex(group => sameProvider(group, provider))
    const existing = groups[index]?.profiles ?? []
    const models = existing.map(profile => ({ ...profile, apiKey: provider.apiKey,
      verified: profile.verified && profile.apiKey === provider.apiKey }))
    const known = new Set(models.map(profile => profile.model))
    for (const model of provider.models) {
      if (known.has(model)) continue
      const profile = createModelProfile({ ...provider, provider: provider.name, model })
      if (profile) models.push(profile)
    }
    groups[index < 0 ? groups.length : index] = { name: provider.name, baseUrl: provider.baseUrl, apiKey: provider.apiKey, profiles: models }
  }
  return groups
}
