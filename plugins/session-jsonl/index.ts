import os from 'node:os'
import path from 'node:path'

import { serve } from '../../sdk/src/index.ts'
import { createSessionStore } from './session.ts'
import { xationHome } from '../../sdk/src/index.ts'

const directory = process.env['XATION_SESSION_DIR'] ?? path.join(xationHome(), 'sessions')
const store = createSessionStore(directory)

await serve({
  name: 'session-jsonl',
  version: '0.0.1',
  provides: { 'session-jsonl': '1.0.0' },
  methods: {
    append: (payload) => store.append(payload as Parameters<typeof store.append>[0]),
    load: (payload) => store.load(payload as Parameters<typeof store.load>[0]),
    latest: () => store.latest(),
    list: () => store.list(),
    remove: (payload) => store.remove(payload as Parameters<typeof store.remove>[0]),
    describe: () => store.describe(),
  },
})
