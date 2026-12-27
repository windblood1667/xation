import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  loadExtensionState,
  saveExtensionState,
  setExtensionEnabled,
} from '../extension-state.ts'
import { filterHooks, hookEntries, hookId, loadHooks, runHooks } from '../hooks.ts'
import type { HookRunner } from '../hooks.ts'

test('extension state: 缺失与损坏文件按全部启用处理', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-ext-state-'))
  try {
    const missing = join(dir, 'missing.json')
    assert.deepEqual(loadExtensionState(missing), { skills: {}, hooks: {} })
    const broken = join(dir, 'broken.json')
    writeFileSync(broken, '{ bad')
    assert.deepEqual(loadExtensionState(broken), { skills: {}, hooks: {} })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('extension state: 启用状态可保存和读回', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-ext-state-'))
  try {
    const file = join(dir, 'state.json')
    let state = loadExtensionState(file)
    state = setExtensionEnabled(state, 'skills', 'review', false)
    state = setExtensionEnabled(state, 'hooks', 'abc', false)
    saveExtensionState(state, file)
    const loaded = loadExtensionState(file)
    assert.equal(loaded.skills['review'], false)
    assert.equal(loaded.hooks['abc'], false)
    state = setExtensionEnabled(loaded, 'skills', 'review', true)
    saveExtensionState(state, file)
    assert.equal(loadExtensionState(file).skills['review'], true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('hooks: id 稳定、可区分，过滤后不执行被禁用的规则', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-hooks-'))
  const file = join(dir, 'hooks.json')
  writeFileSync(
    file,
    JSON.stringify({
      PreToolUse: [
        { matcher: 'write', command: 'block' },
        { command: 'always' },
      ],
    }),
  )
  try {
    const loaded = loadHooks([file])
    const entries = hookEntries(loaded)
    assert.equal(entries.length, 2)
    assert.equal(entries[0]?.event, 'PreToolUse')
    assert.equal(entries[0]?.id, hookId('PreToolUse', { matcher: 'write', command: 'block' }))
    assert.notEqual(entries[0]?.id, entries[1]?.id)

    const seen: string[] = []
    const runner: HookRunner = (command) => {
      seen.push(command)
      return { status: 0, stdout: '', stderr: '' }
    }
    const filtered = filterHooks(loaded, new Set([entries[0]?.id ?? '']))
    assert.equal(filtered.config['PreToolUse']?.length, 1)
    const result = runHooks(filtered, { event: 'PreToolUse', tool: 'write', cwd: dir }, runner)
    assert.equal(result.blocked, false)
    assert.deepEqual(seen, ['always'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
