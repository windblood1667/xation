import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { Client } from '../../../sdk/src/index.ts'
import { executeMarketCommand } from '../commands.ts'
import { createMarketService } from '../service.ts'

function fakeHost(
  calls: string[],
  options: {
    dependents?: ReadonlyArray<{ plugin: string; optional?: boolean }>
    failLoad?: boolean
  } = {},
): Client {
  return {
    async call(method, payload) {
      calls.push(`${method}:${JSON.stringify(payload ?? {})}`)
      if (method === 'dependents') return { dependents: options.dependents ?? [] }
      if (method === 'load') {
        if (options.failLoad) throw new Error('装载失败')
        return { plugin: { name: 'demo', state: 'active' } }
      }
      if (method === 'reload') return { dependents: options.dependents ?? [] }
      if (method === 'unload') return { dependents: options.dependents ?? [] }
      throw new Error(`未知方法：${method}`)
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function writePlugin(dir: string, name: string): string {
  const target = path.join(dir, name)
  fs.mkdirSync(target, { recursive: true })
  fs.writeFileSync(
    path.join(target, 'manifest.json'),
    JSON.stringify({ name, version: '1.0.0', main: 'index.ts' }),
  )
  return target
}

test('market-local: 安装、列举、重载与带依赖卸载阻断/强制', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-market-svc-'))
  try {
    const root = path.join(temp, 'plugins')
    const sourceRoot = path.join(temp, 'src')
    const trust = path.join(temp, 'trust.json')
    const source = writePlugin(sourceRoot, 'demo')
    const calls: string[] = []
    const service = createMarketService({
      host: fakeHost(calls, {
        dependents: [{ plugin: 'consumer' }],
      }),
      root,
      trust,
    })

    const installed = await service.install({ source, trust: true, language: 'en' })
    assert.equal(installed.name, 'demo')
    assert.equal(installed.loaded, true)
    assert.equal(service.list().length, 1)

    const listed = await executeMarketCommand(service, { text: '/market list', language: 'en' })
    assert.equal(listed.output, 'demo@1.0.0')

    const reloaded = await service.reload('demo')
    assert.equal(reloaded.dependents.length, 1)

    const blockedCmd = await executeMarketCommand(service, {
      text: '/market remove demo --trust',
      language: 'en',
    })
    assert.ok(blockedCmd.marketBlocked !== undefined)
    assert.match(blockedCmd.output, /consumer/)

    const blocked = await service.remove({ name: 'demo', trust: true, force: false, language: 'en' })
    assert.equal(blocked.status, 'blocked')

    const removed = await service.remove({ name: 'demo', trust: true, force: true, language: 'en' })
    assert.equal(removed.status, 'removed')
    assert.equal(service.list().length, 0)
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
})
