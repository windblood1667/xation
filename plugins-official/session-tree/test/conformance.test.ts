import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { runSessionConformance } from '../../../contracts/session/testkit.ts'
import { createSessionStore } from '../store.ts'

runSessionConformance('树形会话', () =>
  createSessionStore(fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-tree-'))),
)
