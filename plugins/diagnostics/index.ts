import { serve } from '../../sdk/src/index.ts'
import { createRecorder } from './recorder.ts'
import type { Event } from '../events/bus.ts'

const recorder = createRecorder()

const runtime = await serve({
  name: 'diagnostics',
  version: '0.0.1',
  provides: { diagnostics: '1.0.0' },
  requires: { events: '^1.0.0', host: '^1.0.0' },
  methods: {
    recent: (payload) => recorder.recent(Number((payload as { limit?: unknown })?.limit ?? 20)),
    count: () => recorder.count(),
    summary: async () => {
      const plugins = await runtime.client('host').call('status', {})
      return { events: recorder.count(), plugins }
    },
  },
})

void (async () => {
  const events = runtime.client('events')
  for await (const event of events.stream('subscribe', { topics: ['tool.*', 'rpc.lifecycle'] })) {
    recorder.record(event as Event)
  }
})()
