import { serve } from '../../sdk/src/index.ts'

interface ModelRequest {
  readonly messages: readonly { readonly role: string; readonly content: string }[]
}

await serve({
  name: 'model-echo',
  version: '0.0.1',
  provides: { 'chat-model': '1.0.0' },
  methods: {
    async *stream(payload) {
      const request = payload as ModelRequest
      const last = request.messages.at(-1)?.content ?? ''

      for (const piece of ['你说的是：', last, '。']) {
        yield { type: 'text', text: piece }
      }

      yield { type: 'done', reason: 'stop' }
    },
  },
})
