import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Client } from '../../../sdk/src/index.ts'
import { createMarketService } from '../service.ts'

function fakeHost(
  options: {
    dependents?: ReadonlyArray<{ plugin: string; capability: string }>
    failLoad?: boolean
    calls?: Array<{ method: string; payload: unknown }>
  } = {},
): Client {
  return {
    async call(method, payload) {
      options.calls?.push({ method, payload })
      if (method === 'dependents') return { dependents: options.dependents ?? [] }
      if (method === 'load') {
        if (options.failLoad) throw new Error('装载失败。下一步：检查清单')
        return { plugin: payload }
      }
      if (method === 'reload') return { dependents: options.dependents ?? [] }
      if (method === 'unload') return { dependents: options.dependents ?? [] }
      throw new Error(`未知方法：${method}。下一步：检查测试桩`)
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function makeSource(dir: string, name = 'demo'): string {
  const source = join(dir, `src-${name}`)
  mkdirSync(source, { recursive: true })
  writeFileSync(
    join(source, 'manifest.json'),
    JSON.stringify({ name, version: '1.0.0', main: 'index.ts', provides: { demo: '1.0.0' } }),
  )
  writeFileSync(join(source, 'index.ts'), 'export {}\n')
  return source
}

test('market service: 安装、重载、卸载及依赖拦截', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-market-svc-'))
  const root = join(dir, 'plugins')
  const trust = join(dir, 'trust.json')
  const calls: Array<{ method: string; payload: unknown }> = []

  try {
    const service = createMarketService({ host: fakeHost({ calls }), root, trust })
    const installed = await service.install({ source: makeSource(dir, 'demo'), trust: true })
    assert.equal(installed.name, 'demo')
    assert.equal(installed.loaded, true)
    assert.deepEqual(service.list(), [{ name: 'demo', version: '1.0.0' }])

    const reloaded = await service.reload('demo')
    assert.equal(reloaded.name, 'demo')
    assert.deepEqual(reloaded.dependents, [])

    const blockedService = createMarketService({
      host: fakeHost({
        dependents: [{ plugin: 'consumer', capability: 'demo' }],
        calls,
      }),
      root,
      trust,
    })
    const blocked = await blockedService.remove({ name: 'demo', trust: true })
    assert.equal(blocked.status, 'blocked')
    if (blocked.status === 'blocked') {
      assert.equal(blocked.dependents[0]?.plugin, 'consumer')
    }

    const forced = await blockedService.remove({ name: 'demo', trust: true, force: true })
    assert.equal(forced.status, 'removed')
    assert.deepEqual(service.list(), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
