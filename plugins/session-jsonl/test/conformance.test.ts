import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { runSessionConformance } from '../../../contracts/session/testkit.ts'
import { createSessionStore } from '../session.ts'

runSessionConformance('磁盘会话', () =>
  createSessionStore(fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-'))),
)

test('磁盘会话：坏行被跳过，其余照常读回', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-session-'))
  const store = createSessionStore(dir)

  store.append({ sessionId: 'a', record: { role: 'user', content: '好', at: 1 } })
  fs.appendFileSync(path.join(dir, 'a.jsonl'), '{坏行}\n', 'utf8')
  store.append({ sessionId: 'a', record: { role: 'assistant', content: '在', at: 2 } })

  const data = store.load({ sessionId: 'a' })
  assert.deepEqual(
    data?.records.map((record) => record.content),
    ['好', '在'],
  )
})
