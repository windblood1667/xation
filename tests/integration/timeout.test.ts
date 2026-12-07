import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const FIXTURE = resolve(import.meta.dirname, '../fixtures/hang-boot.ts')

test('只有激活卡住时，超时也能真正触发而不是进程提前退出', () => {
  const result = spawnSync(process.execPath, [FIXTURE], {
    encoding: 'utf8',
    timeout: 10_000,
  })

  assert.equal(result.status, 0, `子进程退出码 ${String(result.status)}，stderr: ${result.stderr}`)
  assert.match(result.stdout, /TIMEOUT/)
})
