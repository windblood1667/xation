import { serve } from '../../sdk/src/index.ts'
import { parseRegistryLanguage } from './copy.ts'
import type { ModelProfile } from './model-profiles.ts'
import type { Provider } from './providers.ts'
import { createModelRegistry } from './service.ts'

let registry: ReturnType<typeof createModelRegistry> | undefined

function current(): ReturnType<typeof createModelRegistry> {
  if (registry === undefined) {
    throw new Error('模型档案插件还没装配完成。下一步：确认宿主已启动')
  }
  return registry
}

await serve({
  name: 'model-registry',
  version: '0.1.0',
  provides: { 'model-profiles': '1.0.0' },
  requires: { settings: '^1.0.0', 'chat-model': '^1.0.0' },
  methods: {
    state: () => current().state(),
    refreshEfforts: () => current().refreshEfforts(),
    saveProvider: (payload) => current().saveProvider(payload as Provider),
    reviseProvider: (payload, context) => {
      const input = (payload ?? {}) as {
        original: Pick<Provider, 'name' | 'baseUrl'>
        updated: Provider
        language?: unknown
      }
      return current().reviseProvider(
        {
          original: input.original,
          updated: input.updated,
          language: parseRegistryLanguage(input.language),
        },
        context.signal,
      )
    },
    deleteProvider: (payload, context) =>
      current().deleteProvider(payload as Pick<Provider, 'name' | 'baseUrl'>, context.signal),
    deleteModel: (payload, context) =>
      current().deleteModel(
        payload as Pick<ModelProfile, 'provider' | 'baseUrl' | 'model'>,
        context.signal,
      ),
    discover: (payload, context) => {
      const input = (payload ?? {}) as { baseUrl?: unknown; apiKey?: unknown; protocol?: unknown }
      return current().discover(
        {
          baseUrl: String(input.baseUrl ?? ''),
          apiKey: String(input.apiKey ?? ''),
          ...(typeof input.protocol === 'string' && input.protocol.trim().length > 0
            ? { protocol: input.protocol.trim() }
            : {}),
        },
        context.signal,
      )
    },
    testConnection: (payload) => {
      const input = (payload ?? {}) as { timeoutMs?: unknown; language?: unknown }
      return current().testConnection({
        ...(typeof input.timeoutMs === 'number' ? { timeoutMs: input.timeoutMs } : {}),
        language: parseRegistryLanguage(input.language),
      })
    },
    activate: (payload) => {
      const input = (payload ?? {}) as { profile: ModelProfile; language?: unknown }
      return current().activate(input.profile, parseRegistryLanguage(input.language))
    },
    saveAndActivate: (payload) => {
      const input = (payload ?? {}) as { profile: ModelProfile; language?: unknown }
      return current().saveAndActivate(input.profile, parseRegistryLanguage(input.language))
    },
    setProtocol: (payload) => {
      const input = (payload ?? {}) as { protocol?: unknown }
      return current().setProtocol(String(input.protocol ?? ''))
    },
    sessionCommand: (payload) => {
      const input = (payload ?? {}) as { rest?: unknown; language?: unknown }
      return current().sessionCommand({
        rest: String(input.rest ?? ''),
        language: parseRegistryLanguage(input.language),
      })
    },
    clearSessionOverride: () => current().clearSessionOverride(),
    resolveQuery: (payload) => {
      const input = (payload ?? {}) as { query?: unknown }
      return current().resolveQuery(String(input.query ?? ''))
    },
  },
  onReady(runtime) {
    registry = createModelRegistry({
      settings: runtime.client('settings'),
      model: runtime.client('chat-model'),
    })
  },
})
