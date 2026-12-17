import { serve } from '../../sdk/src/index.ts'
import { createBus } from './bus.ts'

const bus = createBus()

await serve({
  name: 'events',
  version: '0.0.1',
  provides: { events: '1.0.0' },
  methods: {
    publish: (payload) => bus.publish(payload as { topic: string; payload?: unknown }),
    subscribe: (payload, context) => bus.subscribe(payload as { topics?: readonly string[] }, context.signal),
  },
})
