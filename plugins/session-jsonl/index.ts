import path from 'node:path'

import { attachToHub, serve, xationHome } from '../../sdk/src/index.ts'
import { createSessionStore } from './session.ts'

const directory = process.env['XATION_SESSION_DIR'] ?? path.join(xationHome(), 'sessions')
const store = createSessionStore(directory)

await serve({
  name: 'session-jsonl',
  version: '0.0.1',
  provides: { 'session-jsonl': '1.0.0' },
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
      { name: 'jsonl', owner: 'session-jsonl', binding: runtime.binding() },
      'session-jsonl',
    )
  },
})
