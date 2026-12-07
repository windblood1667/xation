import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const ENTRY = resolve(import.meta.dirname, '../../apps/cli/src/main.ts')

test('未配置时点名缺失项并以 2 退出', () => {
  const result = spawnSync('node', [ENTRY], {
    input: '你好\n',
    encoding: 'utf8',
    env: {
      ...process.env,
      PLUGAGENT_API_KEY: '',
      PLUGAGENT_BASE_URL: '',
      PLUGAGENT_MODEL: '',
    },
    timeout: 20_000,
  })

  assert.equal(result.status, 2)
  assert.match(result.stderr, /PLUGAGENT_API_KEY/)
  assert.match(result.stderr, /下一步/)
})
