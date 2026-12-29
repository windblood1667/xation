import { attachToHub, serve } from '../../sdk/src/index.ts'
import type { Runtime } from '../../sdk/src/index.ts'
import { discoverAnthropicModels } from './discover.ts'
import { createModel } from './model.ts'
import { resolveAnthropicOptions } from './options.ts'
import type { ModelRequest } from './contracts/chat-model/types.ts'

let activeRuntime: Runtime | undefined
let cachedKey = ''
let cachedModel: ReturnType<typeof createModel> | undefined

async function currentOptions() {
  const rt = activeRuntime
  if (rt === undefined) {
    throw new Error('模型还没装配完成。下一步：确认宿主已启动')
  }
  const settings = await rt.available('settings') ? rt.client('settings') : undefined
  const stored =
    settings === undefined
      ? {}
      : ((await settings.call('all', {})) as Record<string, string>)
  return resolveAnthropicOptions(stored, process.env)
}

async function currentModel(): Promise<ReturnType<typeof createModel>> {
  const options = await currentOptions()
  const key = JSON.stringify([
    options.baseUrl,
    options.apiKey,
    options.model,
    options.contextWindow,
    options.timeoutMs,
  ])
  if (cachedModel === undefined || cachedKey !== key) {
    cachedModel = createModel(options)
    cachedKey = key
  }
  return cachedModel
}

await serve({
  name: 'model-anthropic',
  version: '0.0.1',
  provides: { 'model-anthropic': '1.0.0' },
  optionalRequires: { settings: '^1.0.0', 'chat-model': '^1.0.0' },
  methods: {
    stream: async function* (payload, context) {
      const request = payload as ModelRequest
      const client =
        request.connection === undefined
          ? await currentModel()
          : createModel({
              ...(await currentOptions()),
              ...(request.connection.baseUrl !== undefined && request.connection.baseUrl.length > 0
                ? { baseUrl: request.connection.baseUrl }
                : {}),
              ...(request.connection.apiKey !== undefined && request.connection.apiKey.length > 0
                ? { apiKey: request.connection.apiKey }
                : {}),
              ...(request.connection.contextWindow !== undefined && request.connection.contextWindow > 0
                ? { contextWindow: request.connection.contextWindow }
                : {}),
            })
      yield* client.stream(request, { signal: context.signal })
    },
    describe: async () => {
      const client = await currentModel()
      return client.describe?.() ?? { model: '' }
    },
    discover: (payload, context) => {
      const input = (payload ?? {}) as { baseUrl?: unknown; apiKey?: unknown }
      return discoverAnthropicModels(
        String(input.baseUrl ?? ''),
        String(input.apiKey ?? ''),
        context.signal,
      )
    },
  },
  async onReady(runtime) {
    activeRuntime = runtime
    if (!runtime.has('chat-model')) return
    await attachToHub(
      runtime.client('chat-model'),
      {
        name: 'anthropic',
        owner: 'model-anthropic',
        protocols: ['anthropic'],
        binding: runtime.binding(),
      },
      'model-anthropic',
    )
  },
})
