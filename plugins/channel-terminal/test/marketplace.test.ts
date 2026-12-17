import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { installLocal, listInstalled, removePlugin } from '../marketplace.ts'

function sourcePlugin(dir: string, name = 'hello'): string {
  const source = join(dir, 'source')
  mkdirSync(source, { recursive: true })
  writeFileSync(
    join(source, 'manifest.json'),
    JSON.stringify({ name, version: '1.0.0', main: 'index.ts', provides: { tool: '1.0.0' } }),
  )
  writeFileSync(join(source, 'index.ts'), 'export {}\n')
  return source
}

test('marketplace: 无信任拒绝安装', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-market-'))
  const root = join(dir, 'plugins')
  const trust = join(dir, 'trust.json')

  try {
    assert.throws(() => installLocal(sourcePlugin(dir), false, root, trust), /--trust/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('marketplace: 本地安装、列出、删除', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-market-'))
  const root = join(dir, 'plugins')
  const trust = join(dir, 'trust.json')

  try {
    const installed = installLocal(sourcePlugin(dir), true, root, trust)
    assert.equal(installed.name, 'hello')
    assert.deepEqual(listInstalled(root), [{ name: 'hello', version: '1.0.0' }])
    assert.equal(removePlugin('hello', true, root), true)
    assert.deepEqual(listInstalled(root), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
