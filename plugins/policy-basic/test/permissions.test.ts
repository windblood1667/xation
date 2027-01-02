import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createPolicy } from '../policy.ts'
import {
  EMPTY_RULES,
  defaultRuleFiles,
  loadRules,
  matchesTool,
  ruleDecision,
  type PermissionRules,
} from '../permissions.ts'

test('permissions: 合并多个规则文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-permissions-'))
  const first = join(dir, 'a.json')
  const second = join(dir, 'b.json')
  writeFileSync(first, JSON.stringify({ allow: ['read'], deny: ['run'] }))
  writeFileSync(second, JSON.stringify({ ask: ['write*'] }))

  try {
    const loaded = loadRules([first, second])
    assert.deepEqual(loaded.rules, {
      allow: ['read'],
      ask: ['write*'],
      deny: ['run'],
    })
    assert.equal(loaded.warnings.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('permissions: 坏文件只告警，不影响其余规则', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-permissions-'))
  const bad = join(dir, 'bad.json')
  const good = join(dir, 'good.json')
  writeFileSync(bad, '{ nope')
  writeFileSync(good, JSON.stringify({ deny: ['run'] }))

  try {
    const loaded = loadRules([bad, good])
    assert.deepEqual(loaded.rules.deny, ['run'])
    assert.equal(loaded.warnings.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('permissions: 通配符匹配工具名', () => {
  assert.equal(matchesTool('write', 'write'), true)
  assert.equal(matchesTool('write*', 'writeFile'), true)
  assert.equal(matchesTool('write*', 'read'), false)
  assert.equal(matchesTool('run.*', 'run.x'), true)
})

test('permissions: deny 优先于 ask，ask 优先于 allow', () => {
  const rules: PermissionRules = {
    allow: ['write', 'run'],
    ask: ['write'],
    deny: ['run'],
  }

  assert.equal(ruleDecision(rules, 'write'), 'ask')
  assert.equal(ruleDecision(rules, 'run'), 'deny')
  assert.equal(ruleDecision(rules, 'other'), null)
})

test('permissions: 规则覆盖模式；auto 模式下 ask 规则也自动放行且 deny 仍阻止', async () => {
  const rules: PermissionRules = { allow: ['write'], ask: ['run'], deny: ['delete'] }
  const auto = createPolicy('auto', () => rules)
  const manual = createPolicy('manual', () => rules)

  assert.equal((await auto.decide({ tool: { name: 'write', kind: 'edit' } })).decision, 'allow')
  assert.equal((await auto.decide({ tool: { name: 'run', kind: 'execute' } })).decision, 'allow')
  assert.equal((await auto.decide({ tool: { name: 'delete', kind: 'edit' } })).decision, 'deny')
  assert.equal((await manual.decide({ tool: { name: 'write', kind: 'edit' } })).decision, 'allow')
  assert.equal((await manual.decide({ tool: { name: 'run', kind: 'execute' } })).decision, 'ask')
})

test('permissions: 空规则保持原有模式行为', async () => {
  const policy = createPolicy('manual', () => EMPTY_RULES)
  assert.equal((await policy.decide({ tool: { name: 'write', kind: 'edit' } })).decision, 'ask')
})

test('permissions: 未信任项目不加载项目级 permissions.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-perm-trust-'))
  const ws = join(dir, 'repo')
  const trustFile = join(dir, 'trust.json')
  mkdirSync(join(ws, '.xation'), { recursive: true })
  writeFileSync(join(ws, '.xation', 'permissions.json'), JSON.stringify({ allow: ['run'] }))
  const prevTrust = process.env['XATION_TRUST_FILE']
  const prevOverride = process.env['XATION_PERMISSIONS_FILE']
  delete process.env['XATION_PERMISSIONS_FILE']
  process.env['XATION_TRUST_FILE'] = trustFile

  try {
    writeFileSync(trustFile, JSON.stringify({ directories: { [ws]: false } }))
    assert.equal(
      defaultRuleFiles(ws).some((file) => file.startsWith(ws)),
      false,
    )

    writeFileSync(trustFile, JSON.stringify({ directories: { [ws]: { path: ws, at: 1 } } }))
    assert.equal(
      defaultRuleFiles(ws).some((file) => file.startsWith(ws)),
      true,
    )
  } finally {
    if (prevTrust === undefined) delete process.env['XATION_TRUST_FILE']
    else process.env['XATION_TRUST_FILE'] = prevTrust
    if (prevOverride === undefined) delete process.env['XATION_PERMISSIONS_FILE']
    else process.env['XATION_PERMISSIONS_FILE'] = prevOverride
    rmSync(dir, { recursive: true, force: true })
  }
})
