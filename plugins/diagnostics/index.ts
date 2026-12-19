import { serve } from '../../sdk/src/index.ts'
import { consumeEvents } from './consumer.ts'
import { createRecorder } from './recorder.ts'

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

const events = runtime.client('events')
void consumeEvents(
  events.stream('subscribe', { topics: ['tool.*', 'rpc.lifecycle'] }),
  recorder,
)
