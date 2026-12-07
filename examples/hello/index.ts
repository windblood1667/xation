import { serve } from '../../sdk/src/index.ts'

await serve({
  name: 'hello',
  version: '0.0.1',
  provides: { greeting: '1.0.0' },
  methods: {
    hello: (payload) => {
      const { name } = payload as { name?: string }
      return { text: `你好，${name ?? '世界'}` }
    },
  },
})
