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
  const client = settings
  if (client === undefined) {
    throw new Error('设置还没接好。下一步：确认宿主已启动')
  }

  const stored = (await client.call('all', {})) as Record<string, string>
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
  provides: { 'model-openai': '1.0.0' },
  requires: { settings: '^1.0.0' },
  optionalRequires: { 'chat-model': '^1.0.0' },
  methods: {
    stream: async function* (payload, context) {
      const client = await currentModel()
      yield* client.stream(payload as ModelRequest, { signal: context.signal })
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
    settings = runtime.client('settings')
    if (!runtime.has('chat-model')) return
    await attachToHub(
      runtime.client('chat-model'),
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
