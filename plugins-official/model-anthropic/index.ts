import { serve } from '../../sdk/src/index.ts'
import { createModel } from './model.ts'
import { resolveAnthropicOptions } from './options.ts'
import type { ModelRequest } from './contracts/chat-model/types.ts'

let cachedKey = ''
let cachedModel: ReturnType<typeof createModel> | undefined

async function currentOptions() {
  const settings = await runtime.available('settings') ? runtime.client('settings') : undefined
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

const runtime = await serve({
  name: 'model-anthropic',
  version: '0.0.1',
  provides: { 'chat-model': '1.0.0' },
  optionalRequires: { settings: '^1.0.0' },
  methods: {
    stream: async function* (payload, context) {
      const client = await currentModel()
      yield* client.stream(payload as ModelRequest, { signal: context.signal })
    },
    describe: async () => {
      const client = await currentModel()
      return client.describe?.() ?? { model: '' }
    },
  },
})
