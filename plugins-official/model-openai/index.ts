import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { createModel } from './model.ts'
import type { ModelRequest } from '../../contracts/chat-model/types.ts'

let settings: Client | undefined

function env(name: string): string {
  return process.env[name] ?? ''
}

function timeoutFromEnv(): number {
  const parsed = Number(env('XATION_TIMEOUT_MS'))
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 60_000
}

function contextWindowFromEnv(): number {
  const parsed = Number(env('XATION_CONTEXT_WINDOW'))
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 128_000
}

async function currentOptions(): Promise<{
  baseUrl: string
  apiKey: string
  model: string
  contextWindow: number
  timeoutMs: number
}> {
  const client = settings
  if (client === undefined) {
    throw new Error('设置还没接好。下一步：确认宿主已启动')
  }

  const stored = (await client.call('all', {})) as Record<string, string>

  return {
    baseUrl: env('XATION_BASE_URL') || stored['model.baseUrl'] || '',
    apiKey: env('XATION_API_KEY') || stored['model.apiKey'] || '',
    model: env('XATION_MODEL') || stored['model.model'] || '',
    contextWindow: contextWindowFromEnv(),
    timeoutMs: timeoutFromEnv(),
  }
}

const runtime = await serve({
  name: 'model-openai',
  version: '0.0.1',
  provides: { 'chat-model': '1.3.0' },
  requires: { settings: '^1.0.0' },
  methods: {
    stream: async function* (payload, context) {
      const options = await currentOptions()
      yield* createModel(options).stream(payload as ModelRequest, { signal: context.signal })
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
