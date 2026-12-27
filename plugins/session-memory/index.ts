import { attachToHub, serve } from '../../sdk/src/index.ts'
import { createSessionStore } from './session.ts'

const store = createSessionStore()

await serve({
  name: 'session-memory',
  version: '0.0.1',
  provides: { 'session-memory': '1.0.0' },
  optionalRequires: { session: '^1.0.0' },
  methods: {
    append: (payload) => store.append(payload as Parameters<typeof store.append>[0]),
    load: (payload) => store.load(payload as Parameters<typeof store.load>[0]),
    latest: () => store.latest(),
    list: () => store.list(),
    remove: (payload) => store.remove(payload as Parameters<typeof store.remove>[0]),
    describe: () => store.describe(),
  },
  async onReady(runtime) {
    if (!runtime.has('session')) return
    await attachToHub(
      runtime.client('session'),
      { name: 'memory', owner: 'session-memory', binding: runtime.binding() },
      'session-memory',
    )
  },
})
