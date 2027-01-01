import { attachToHub, serve } from '../../sdk/src/index.ts'
import { consumeEvents } from './consumer.ts'
import { createRecorder } from './recorder.ts'

const recorder = createRecorder()

export function formatEventsCommand(
  recent: ReadonlyArray<{ readonly topic: string; readonly at: number }>,
  language: unknown,
): { readonly handled: true; readonly output: string } {
  const isZh = language === 'zh-CN'
  if (recent.length === 0) {
    return {
      handled: true,
      output: isZh ? '还没有生命周期事件' : 'No lifecycle events recorded yet',
    }
  }
  return {
    handled: true,
    output: recent.map((event) => `${new Date(event.at).toISOString()}  ${event.topic}`).join('\n'),
  }
}

const runtime = await serve({
  name: 'diagnostics',
  version: '0.0.1',
  requires: { events: '^0.0.1', host: '^1.0.0' },
  optionalRequires: { 'command-hub': '^0.1.0' },
  methods: {
    recent: (payload) => recorder.recent(Number((payload as { limit?: unknown })?.limit ?? 20)),
    count: () => recorder.count(),
    summary: async () => {
      const plugins = await runtime.client('host').call('status', {})
      return { events: recorder.count(), plugins }
    },
    executeCommand: (payload) => {
      const input = (payload ?? {}) as { readonly language?: unknown }
      return formatEventsCommand(recorder.recent(50), input.language)
    },
  },
  async onReady(readyRuntime) {
    if (!readyRuntime.has('command-hub')) return
    await attachToHub(
      readyRuntime.client('command-hub'),
      { owner: 'diagnostics', commands: ['/events'], binding: readyRuntime.binding() },
      'diagnostics',
    )
  },
})

const events = runtime.client('events')
void consumeEvents(
  events.stream('subscribe', { topics: ['tool.*', 'rpc.lifecycle'] }),
  recorder,
)
