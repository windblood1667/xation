import { serve } from '../../sdk/src/index.ts'
import { createModel } from './model.ts'
import type { ModelRequest } from './types.ts'

function timeoutFromEnv(): number {
  const parsed = Number(process.env['XATION_TIMEOUT_MS'] ?? '')
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 60_000
}

const model = createModel({
  baseUrl: process.env['XATION_BASE_URL'] ?? '',
  apiKey: process.env['XATION_API_KEY'] ?? '',
  model: process.env['XATION_MODEL'] ?? '',
  timeoutMs: timeoutFromEnv(),
})

await serve({
  name: 'model-openai',
  version: '0.0.1',
  provides: { 'chat-model': '1.0.0' },
  methods: {
    stream: (payload, context) => model.stream(payload as ModelRequest, { signal: context.signal }),
  },
})
