import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Client } from '../../../sdk/src/index.ts'
import { createWorkspaceSwitch } from '../workspace.ts'

function fakeClient(
  calls: string[],
  label: string,
  options: { failOn?: string; warnings?: readonly string[] } = {},
): Client {
  return {
    async call(method, payload) {
      const target = String((payload as { path?: unknown } | null)?.path ?? '')
      calls.push(`${label}:${method}:${target}`)
      if (options.failOn !== undefined && target === options.failOn) {
        throw new Error(`${label} failed。下一步：重试`)
      }
      return {
        workspace: target,
        ...(options.warnings === undefined ? {} : { warnings: options.warnings }),
      }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

test('workspace-ops: 切换成功同步全部提供者，任一失败自动回滚', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'xation-ws-ops-')))
  const sub = join(dir, 'sub')
  mkdirSync(sub)
  const prevCwd = process.cwd()
  const prevWs = process.env['XATION_WORKSPACE']
  const prevTrust = process.env['XATION_TRUST_FILE']
  process.env['XATION_WORKSPACE'] = dir
  process.env['XATION_TRUST_FILE'] = join(dir, 'trust.json')

  try {
    const calls: string[] = []
    const okSwitch = createWorkspaceSwitch(
      fakeClient(calls, 'loop'),
      fakeClient(calls, 'tool', { warnings: ['note'] }),
      fakeClient(calls, 'policy'),
      fakeClient(calls, 'jobs'),
      fakeClient(calls, 'mode'),
    )
    const ok = await okSwitch(sub, 'en')
    assert.equal(ok.ok, true)
    assert.equal(ok.workspace, sub)
    assert.deepEqual(ok.warnings, ['note'])
    assert.equal(process.env['XATION_WORKSPACE'], sub)

    const failCalls: string[] = []
    const failSwitch = createWorkspaceSwitch(
      fakeClient(failCalls, 'loop'),
      fakeClient(failCalls, 'tool'),
      fakeClient(failCalls, 'policy', { failOn: dir }),
    )
    const failed = await failSwitch(dir, 'en')
    assert.equal(failed.ok, false)
    assert.ok(failCalls.some((item) => item === `loop:setWorkspace:${sub}`))
  } finally {
    process.chdir(prevCwd)
    if (prevWs === undefined) delete process.env['XATION_WORKSPACE']
    else process.env['XATION_WORKSPACE'] = prevWs
    if (prevTrust === undefined) delete process.env['XATION_TRUST_FILE']
    else process.env['XATION_TRUST_FILE'] = prevTrust
    rmSync(dir, { recursive: true, force: true })
  }
})
