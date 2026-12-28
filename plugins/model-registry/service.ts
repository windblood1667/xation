import type { Client } from '../../sdk/src/index.ts'
import type { EffortLevel } from './contracts/chat-model/types.ts'
import { testConnection } from './connectivity.ts'
import { parseRegistryLanguage, registryCopy } from './copy.ts'
import type { RegistryLanguage } from './copy.ts'
import { effortChoices, parseEffort } from './effort-levels.ts'
import {
  clearModelOverrideSettings,
  modelOverridePresent,
  modelOverrideSettings,
  parseSessionModelCommand,
} from './model-override.ts'
import {
  DEFAULT_MODEL_PROTOCOL,
  MODEL_PROFILES_KEY,
  activeModelProfile,
  createModelProfile,
  mergeActiveProfile,
  modelProfileSettings,
  normalizeModelProtocol,
  parseModelProfiles,
  profileLabel,
  resolveModelQuery,
  serializeModelProfiles,
  upsertModelProfile,
} from './model-profiles.ts'
import type { ModelProfile, ModelQueryResolution, ProviderGroup } from './model-profiles.ts'
import {
  PROVIDERS_KEY,
  deleteModelRevision,
  deleteProviderRevision,
  discoverModels,
  persistDeletion,
  persistRevision,
  providerGroups,
  readProviders,
  reviseProvider,
  saveProvider,
} from './providers.ts'
import type { Provider } from './providers.ts'

const MODEL_ENV_KEYS = [
  'XATION_BASE_URL',
  'XATION_API_KEY',
  'XATION_MODEL',
  'XATION_MODEL_PROTOCOL',
] as const

const EMPTY_PROFILE: ModelProfile = {
  provider: '',
  baseUrl: '',
  apiKey: '',
  model: '',
  protocol: DEFAULT_MODEL_PROTOCOL,
  verified: false,
}

const DEFAULT_PROTOCOLS: readonly string[] = ['auto', 'chat-completions', 'responses']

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

export interface ModelRegistryOptions {
  readonly settings: Client
  readonly model: Client
  readonly env?: NodeJS.ProcessEnv
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createModelRegistry(options: ModelRegistryOptions) {
  const env = options.env ?? process.env
  let providers: Provider[] = []
  let profiles: ModelProfile[] = []
  let activeProfile: ModelProfile = EMPTY_PROFILE
  let baseProfile: ModelProfile = EMPTY_PROFILE
  let sessionOverride: ModelProfile | null = null
  let effort: EffortLevel | null = null
  let effortLevels: EffortLevel[] = effortChoices(undefined)
  let availableProtocols: string[] = [...DEFAULT_PROTOCOLS]
  let initialized = false

  function isPinned(): boolean {
    return MODEL_ENV_KEYS.some((key) => (env[key] ?? '').length > 0)
  }

  function knownGroups(): ProviderGroup[] {
    const merged =
      activeProfile.baseUrl.length > 0 && activeProfile.model.length > 0
        ? mergeActiveProfile(profiles, activeProfile)
        : [...profiles]
    return providerGroups(merged, providers)
  }

  function knownProfiles(): ModelProfile[] {
    return knownGroups().flatMap((group) => group.profiles)
  }

  function snapshot(): ModelRegistryState {
    return {
      providers,
      profiles,
      groups: knownGroups(),
      active: activeProfile,
      base: baseProfile,
      sessionOverride,
      pinned: isPinned(),
      effort,
      effortLevels,
      availableProtocols: [...availableProtocols],
    }
  }

  async function writeSettings(items: ReadonlyArray<{ key: string; value: string }>): Promise<void> {
    for (const item of items) {
      await options.settings.call('set', { key: item.key, value: item.value })
    }
  }

  async function refreshBackends(): Promise<readonly string[]> {
    try {
      const info = (await options.model.call('backends', {})) as { protocols?: unknown } | null
      if (info !== null && typeof info === 'object' && Array.isArray(info.protocols)) {
        const next = info.protocols
          .map((item) => normalizeModelProtocol(item))
          .filter((item): item is string => item !== null)
        const unique = [...new Set(next)]
        availableProtocols = unique.length > 0 ? unique : [...DEFAULT_PROTOCOLS]
      } else {
        availableProtocols = [...DEFAULT_PROTOCOLS]
      }
    } catch {
      // 旧模型插件没有 backends；回退到默认协议清单
      availableProtocols = [...DEFAULT_PROTOCOLS]
    }
    return availableProtocols
  }

  async function refreshEfforts(): Promise<EffortLevel[]> {
    try {
      const info = (await options.model.call('describe', {})) as { efforts?: unknown } | null
      effortLevels = effortChoices(info?.efforts)
    } catch {
      // 旧模型插件没有 describe；使用默认档位回退
      effortLevels = effortChoices(undefined)
    }
    if (effort !== null && !effortLevels.includes(effort)) effort = null
    return effortLevels
  }

  async function ensureLoaded(): Promise<void> {
    if (initialized) return
    const stored = (await options.settings.call('all', {})) as Record<string, string>
    if (modelOverridePresent(stored)) {
      await writeSettings(clearModelOverrideSettings())
    }
    effort = parseEffort(env['XATION_EFFORT'] ?? stored['model.effort'])
    profiles = parseModelProfiles(stored[MODEL_PROFILES_KEY])
    providers = readProviders(stored[PROVIDERS_KEY])
    activeProfile = activeModelProfile(stored, env, profiles)
    baseProfile = activeProfile
    sessionOverride = null
    await refreshBackends()
    await refreshEfforts()
    initialized = true
  }

  async function persistProfile(profile: ModelProfile): Promise<void> {
    const next = upsertModelProfile(profiles, profile)
    await options.settings.call('set', {
      key: MODEL_PROFILES_KEY,
      value: serializeModelProfiles(next),
    })
    profiles = next
  }

  async function activateProfile(profile: ModelProfile, language: RegistryLanguage): Promise<ModelRegistryState> {
    await ensureLoaded()
    const copy = registryCopy(language)
    const previous = baseProfile
    const previousOverride = sessionOverride
    const sameIdentity =
      previous.provider === profile.provider &&
      previous.baseUrl === profile.baseUrl &&
      previous.model === profile.model
    const previousSaved = profiles.some(
      (saved) =>
        saved.provider === previous.provider &&
        saved.baseUrl === previous.baseUrl &&
        saved.model === previous.model,
    )
    if (
      !sameIdentity &&
      previous.provider.length > 0 &&
      previous.baseUrl.length > 0 &&
      previous.model.length > 0 &&
      !previousSaved
    ) {
      await persistProfile(previous)
    }
    try {
      await writeSettings(modelProfileSettings(profile))
      if (previousOverride !== null) await writeSettings(clearModelOverrideSettings())
    } catch (error) {
      const failures: string[] = []
      for (const item of modelProfileSettings(previous)) {
        try {
          await options.settings.call('set', { key: item.key, value: item.value })
        } catch (restoreError) {
          failures.push(`${item.key}: ${errorText(restoreError)}`)
        }
      }
      if (previousOverride !== null) {
        try {
          await writeSettings(modelOverrideSettings(previousOverride))
        } catch (overrideError) {
          failures.push(errorText(overrideError))
        }
      }
      if (failures.length > 0) {
        throw new Error(
          `${copy.modelRollbackFailed(errorText(error), failures.join('; '))}。下一步：检查设置文件后重试`,
        )
      }
      throw error
    }
    sessionOverride = null
    baseProfile = profile
    activeProfile = profile
    await refreshEfforts()
    return snapshot()
  }

  async function clearSessionOverride(): Promise<ModelRegistryState> {
    await ensureLoaded()
    if (sessionOverride === null) return snapshot()
    await writeSettings(clearModelOverrideSettings())
    sessionOverride = null
    activeProfile = baseProfile
    await refreshEfforts()
    return snapshot()
  }

  async function applySessionProfile(profile: ModelProfile): Promise<ModelRegistryState> {
    await writeSettings(modelOverrideSettings(profile))
    sessionOverride = profile
    activeProfile = profile
    await refreshEfforts()
    return snapshot()
  }

  async function syncFromDeletion(
    revision: ReturnType<typeof deleteProviderRevision>,
    signal: AbortSignal,
  ): Promise<ModelRegistryState> {
    await persistDeletion(options.settings, revision, signal)
    providers = revision.providers
    profiles = revision.profiles
    activeProfile = revision.active
    baseProfile = revision.base
    if (revision.clearOverride || revision.deactivated) sessionOverride = null
    await refreshEfforts()
    return snapshot()
  }

  return {
    async state(): Promise<ModelRegistryState> {
      await ensureLoaded()
      await refreshBackends()
      return snapshot()
    },

    async refreshEfforts(): Promise<{ effort: EffortLevel | null; effortLevels: readonly EffortLevel[] }> {
      await ensureLoaded()
      await refreshEfforts()
      return { effort, effortLevels }
    },

    async saveProvider(provider: Provider): Promise<ModelRegistryState> {
      await ensureLoaded()
      const next = saveProvider(providers, provider)
      await options.settings.call('set', { key: PROVIDERS_KEY, value: JSON.stringify(next) })
      providers = next
      return snapshot()
    },

    async reviseProvider(
      input: {
        original: Pick<Provider, 'name' | 'baseUrl'>
        updated: Provider
        language?: RegistryLanguage
      },
      signal: AbortSignal,
    ): Promise<ModelRegistryState> {
      await ensureLoaded()
      const copy = registryCopy(parseRegistryLanguage(input.language))
      const revision = reviseProvider(providers, profiles, activeProfile, input.original, input.updated)
      if (revision === null) {
        throw new Error(`${copy.providerConflict}。下一步：更换名称或端点地址`)
      }
      await persistRevision(options.settings, revision, activeProfile, signal)
      providers = revision.providers
      profiles = revision.profiles
      activeProfile = revision.active
      if (sessionOverride === null) baseProfile = revision.active
      await refreshEfforts()
      return snapshot()
    },

    async deleteProvider(
      target: Pick<Provider, 'name' | 'baseUrl'>,
      signal: AbortSignal,
    ): Promise<{ state: ModelRegistryState; deactivated: boolean }> {
      await ensureLoaded()
      const revision = deleteProviderRevision(
        { providers, profiles, active: activeProfile, base: baseProfile, sessionOverride },
        target,
      )
      const state = await syncFromDeletion(revision, signal)
      return { state, deactivated: revision.deactivated }
    },

    async deleteModel(
      target: Pick<ModelProfile, 'provider' | 'baseUrl' | 'model'>,
      signal: AbortSignal,
    ): Promise<{ state: ModelRegistryState; deactivated: boolean }> {
      await ensureLoaded()
      const revision = deleteModelRevision(
        { providers, profiles, active: activeProfile, base: baseProfile, sessionOverride },
        target,
      )
      const state = await syncFromDeletion(revision, signal)
      return { state, deactivated: revision.deactivated }
    },

    async discover(
      input: { baseUrl: string; apiKey: string; protocol?: string },
      signal: AbortSignal,
    ): Promise<string[]> {
      try {
        const result = (await options.model.call(
          'discover',
          {
            baseUrl: input.baseUrl,
            apiKey: input.apiKey,
            ...(input.protocol ? { protocol: input.protocol } : {}),
          },
          { signal },
        )) as { supported?: unknown; models?: unknown } | null
        if (
          result !== null &&
          typeof result === 'object' &&
          result.supported === true &&
          Array.isArray(result.models)
        ) {
          return result.models.filter((item): item is string => typeof item === 'string')
        }
      } catch {
        // 旧模型插件或不支持 discover 的后端；回退到通用 /models 拉取
        signal.throwIfAborted()
      }
      return discoverModels(input.baseUrl, input.apiKey, signal)
    },

    async testConnection(input: { timeoutMs?: number; language?: RegistryLanguage }): Promise<string> {
      return testConnection(
        options.model,
        input.timeoutMs ?? 15_000,
        parseRegistryLanguage(input.language),
      )
    },

    activate: activateProfile,

    async saveAndActivate(profile: ModelProfile, language: RegistryLanguage): Promise<ModelRegistryState> {
      await ensureLoaded()
      const validated = createModelProfile(profile)
      if (validated === null) {
        const copy = registryCopy(language)
        throw new Error(`${copy.modelSessionInvalid(profile.model)}。下一步：检查提供商地址与模型名`)
      }
      await persistProfile(validated)
      return activateProfile(validated, language)
    },

    async setProtocol(value: string): Promise<{ ok: boolean; protocol?: string; state: ModelRegistryState }> {
      await ensureLoaded()
      await refreshBackends()
      const protocol = normalizeModelProtocol(value)
      if (protocol === null || !availableProtocols.includes(protocol)) {
        return { ok: false, state: snapshot() }
      }
      if (activeProfile.baseUrl.length === 0 || activeProfile.model.length === 0) {
        return { ok: false, state: snapshot() }
      }
      const next = createModelProfile({ ...activeProfile, protocol, verified: false })
      if (next === null) return { ok: false, state: snapshot() }
      await persistProfile(next)
      const state = await activateProfile(next, 'en')
      return { ok: true, protocol, state }
    },

    async sessionCommand(input: {
      rest: string
      language?: RegistryLanguage
    }): Promise<{ handled: boolean; output: string; state: ModelRegistryState }> {
      await ensureLoaded()
      const copy = registryCopy(parseRegistryLanguage(input.language))
      const command = parseSessionModelCommand(input.rest)
      if (command.kind === 'not-session') {
        return { handled: false, output: '', state: snapshot() }
      }
      if (command.kind === 'status') {
        const output =
          sessionOverride === null
            ? copy.currentModel(profileLabel(activeProfile) || '')
            : copy.modelSessionStatus(profileLabel(sessionOverride))
        return { handled: true, output, state: snapshot() }
      }
      if (command.kind === 'clear') {
        if (sessionOverride === null) {
          return { handled: true, output: copy.modelSessionNone, state: snapshot() }
        }
        const state = await clearSessionOverride()
        return { handled: true, output: copy.modelSessionCleared, state }
      }
      if (isPinned()) {
        throw new Error(`${copy.modelPinned}。下一步：取消环境变量后再试`)
      }
      const resolution = resolveModelQuery(knownProfiles(), command.query)
      if (resolution.kind === 'profile') {
        const state = await applySessionProfile(resolution.profile)
        return { handled: true, output: copy.modelSessionSet(profileLabel(resolution.profile)), state }
      }
      if (resolution.kind === 'provider') {
        throw new Error(
          `${copy.modelSessionAmbiguous(resolution.group.profiles.map(profileLabel).join(', '))}。下一步：输入完整提供商/模型名`,
        )
      }
      if (resolution.kind === 'ambiguous') {
        throw new Error(
          `${copy.modelSessionAmbiguous(resolution.profiles.map(profileLabel).join(', '))}。下一步：输入完整提供商/模型名`,
        )
      }
      const template = activeProfile
      if (template.baseUrl.length === 0 || template.provider.length === 0) {
        throw new Error(`${copy.modelNotConfigured}。下一步：先运行 /connect`)
      }
      const next = createModelProfile({
        provider: template.provider,
        baseUrl: template.baseUrl,
        apiKey: template.apiKey,
        model: command.query,
        protocol: template.protocol,
        verified: false,
      })
      if (next === null) {
        throw new Error(`${copy.modelSessionInvalid(command.query)}。下一步：检查模型名`)
      }
      const state = await applySessionProfile(next)
      return { handled: true, output: copy.modelSessionSet(profileLabel(next)), state }
    },

    clearSessionOverride,

    async resolveQuery(query: string): Promise<ModelQueryResolution> {
      await ensureLoaded()
      return resolveModelQuery(knownProfiles(), query)
    },
  }
}
