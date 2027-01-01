import { attachToHub, serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { discoverOpenAiModels } from './discover.ts'
import { createModel } from './model.ts'
import { resolveOpenAiModelOptions } from './options.ts'
import type { ModelRequest } from './contracts/chat-model/types.ts'

let settings: Client | undefined
let cachedKey = ''
let cachedModel: ReturnType<typeof createModel> | undefined

async function currentOptions() {
  const stored = settings === undefined ? {} : ((await settings.call('all', {})) as Record<string, string>)
  return resolveOpenAiModelOptions(stored, process.env)
}

async function currentModel(): Promise<ReturnType<typeof createModel>> {
  const options = await currentOptions()
  const key = JSON.stringify([
    options.baseUrl,
    options.apiKey,
    options.model,
    options.protocol,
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
  name: 'model-openai',
  version: '0.0.1',
  optionalRequires: { 'settings-file': '^0.0.1', 'model-router': '^0.1.0' },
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
              ...(request.connection.protocol !== undefined && request.connection.protocol.length > 0
                ? { protocol: request.connection.protocol }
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
      return discoverOpenAiModels(
        String(input.baseUrl ?? ''),
        String(input.apiKey ?? ''),
        context.signal,
      )
    },
  },
  async onReady(runtime) {
    settings = runtime.has('settings-file') ? runtime.client('settings-file') : undefined
    if (!runtime.has('model-router')) return
    await attachToHub(
      runtime.client('model-router'),
      {
        name: 'openai',
        owner: 'model-openai',
        protocols: ['auto', 'chat-completions', 'responses'],
        binding: runtime.binding(),
      },
      'model-openai',
    )
  },
})
