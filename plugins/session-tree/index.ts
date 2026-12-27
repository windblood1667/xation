import path from 'node:path'

import { attachToHub, serve, xationHome } from '../../sdk/src/index.ts'
import type { SessionRecord } from './contracts/session/types.ts'
import { createSessionStore } from './store.ts'

const directory =
  process.env['XATION_SESSION_TREE_DIR'] ?? path.join(xationHome(), 'sessions-tree')
const store = createSessionStore(directory)

await serve({
  name: 'session-tree',
  version: '0.1.0',
  provides: { 'session-tree': '1.0.0' },
  optionalRequires: { session: '^1.0.0' },
  methods: {
    append: (payload) => {
      const input = (payload ?? {}) as { sessionId?: unknown; record?: SessionRecord }
      return store.append({
        sessionId: String(input.sessionId ?? ''),
        record: input.record as SessionRecord,
      })
    },
    load: (payload) => {
      const input = (payload ?? {}) as { sessionId?: unknown }
      return store.load({ sessionId: String(input.sessionId ?? '') })
    },
    latest: () => store.latest(),
    list: () => store.list(),
    tree: (payload) => {
      const input = (payload ?? {}) as { sessionId?: unknown }
      return store.tree({ sessionId: String(input.sessionId ?? '') })
    },
    checkout: (payload) => {
      const input = (payload ?? {}) as { sessionId?: unknown; nodeId?: unknown }
      return store.checkout({
        sessionId: String(input.sessionId ?? ''),
        nodeId: String(input.nodeId ?? ''),
      })
    },
    appendAt: (payload) => {
      const input = (payload ?? {}) as {
        sessionId?: unknown
        parentId?: unknown
        record?: SessionRecord
      }
      return store.appendAt({
        sessionId: String(input.sessionId ?? ''),
        parentId:
          input.parentId === undefined || input.parentId === null
            ? null
            : String(input.parentId),
        record: input.record as SessionRecord,
      })
    },
    describe: () => store.describe(),
    remove: (payload) => {
      const input = (payload ?? {}) as { sessionId?: unknown }
      return store.remove({ sessionId: String(input.sessionId ?? '') })
    },
  },
  async onReady(runtime) {
    if (!runtime.has('session')) return
    await attachToHub(
      runtime.client('session'),
      { name: 'tree', owner: 'session-tree', binding: runtime.binding() },
      'session-tree',
    )
  },
})
