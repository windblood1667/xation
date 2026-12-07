import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'

let model: Client

const runtime = await serve({
  name: 'loop-basic',
  version: '0.0.1',
  provides: { 'chat-loop': '1.0.0' },
  requires: { 'chat-model': '^1.0.0' },
  methods: {
    async *turn(payload, context) {
      const { text } = payload as { text: string }
      const request = { messages: [{ role: 'user', content: text }] }

      for await (const chunk of model.stream('stream', request, { signal: context.signal })) {
        if (context.signal.aborted) return
        yield chunk
      }
    },
  },
})

model = runtime.client('chat-model')
