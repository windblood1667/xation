import { serve } from '../../sdk/src/index.ts'
import { createModel } from './model.ts'
import type { ModelRequest } from '../../contracts/chat-model/types.ts'

function timeoutFromEnv(): number {
  const parsed = Number(process.env['XATION_TIMEOUT_MS'] ?? '')
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 60_000
}

const baseUrl = process.env['XATION_BASE_URL']
const parsedWindow = Number(process.env['XATION_CONTEXT_WINDOW'] ?? '')
const contextWindow =
  Number.isFinite(parsedWindow) && parsedWindow > 0 ? parsedWindow : 200_000

const model = createModel({
  ...(baseUrl === undefined || baseUrl.length === 0 ? {} : { baseUrl }),
  apiKey: process.env['XATION_API_KEY'] ?? '',
  model: process.env['XATION_MODEL'] ?? '',
  contextWindow,
  timeoutMs: timeoutFromEnv(),
})

await serve({
  name: 'model-anthropic',
  version: '0.0.1',
  provides: { 'chat-model': '1.2.0' },
  methods: {
    stream: (payload, context) => model.stream(payload as ModelRequest, { signal: context.signal }),
    describe: () => ({ model: model.describe?.().model ?? '' }),
  },
})
