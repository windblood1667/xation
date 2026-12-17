import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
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

const runtime = await serve({
  name: 'model-openai',
  version: '0.0.1',
  provides: { 'chat-model': '1.0.0' },
  requires: { settings: '^1.0.0' },
  methods: {
    stream: async function* (payload, context) {
      const client = await currentModel()
      yield* client.stream(payload as ModelRequest, { signal: context.signal })
    },
    describe: async () => {
      const options = await currentOptions()
      return {
        model: options.model,
        contextWindow: options.contextWindow,
        efforts: ['low', 'medium', 'high'] as const,
      }
    },
  },
})

settings = runtime.client('settings')
