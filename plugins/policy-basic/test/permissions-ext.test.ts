import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  addRule,
  commandHeader,
  listRulesByScope,
  matchesTool,
  PermissionError,
  removeRule,
  ruleDecision,
} from '../permissions.ts'

test('commandHeader extracts readable command prefix for git/npm/shell calls', () => {
  assert.equal(commandHeader({ command: 'git status --short' }), 'git status')
  assert.equal(commandHeader({ command: 'npm test -- --watch' }), 'npm test')
  assert.equal(commandHeader({ command: 'ls -la /tmp' }), 'ls')
  assert.equal(commandHeader({ program: 'pnpm', args: ['typecheck'] }), 'pnpm typecheck')
  assert.equal(commandHeader({}), '')
})

test('matchesTool supports tool wildcards and command-prefix patterns with deny > ask > allow', () => {
  assert.equal(matchesTool('shell:git status*', 'shell', { command: 'git status --short' }), true)
  assert.equal(matchesTool('shell:git status*', 'shell', { command: 'git push --force' }), false)
  assert.equal(matchesTool('read', 'read'), true)
  assert.equal(matchesTool('mcp__*', 'mcp__fs__read'), true)

  const rules = {
    allow: ['shell:git *'],
    ask: ['shell:git commit*'],
    deny: ['shell:git push --force*'],
  }
  assert.equal(ruleDecision(rules, 'shell', { command: 'git status' }), 'allow')
  assert.equal(ruleDecision(rules, 'shell', { command: 'git commit -m hi' }), 'ask')
  assert.equal(ruleDecision(rules, 'shell', { command: 'git push --force' }), 'deny')
})

test('addRule and removeRule support global scope and block untrusted project scope', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-perm-'))
  const trustFile = path.join(dir, 'trust.json')
  const globalFile = path.join(dir, 'permissions.json')
  const projectDir = path.join(dir, 'repo')
  fs.mkdirSync(projectDir, { recursive: true })
  process.env['XATION_TRUST_FILE'] = trustFile
  process.env['XATION_PERMISSIONS_FILE'] = globalFile

  try {
    addRule({ scope: 'global', bucket: 'allow', pattern: 'shell:git status*', cwd: projectDir })
    addRule({ scope: 'global', bucket: 'allow', pattern: 'shell:git status*', cwd: projectDir })
    const afterAdd = listRulesByScope(projectDir)
    assert.deepEqual(afterAdd.global.rules.allow, ['shell:git status*'])

    assert.throws(
      () => addRule({ scope: 'project', bucket: 'allow', pattern: 'shell:npm test*', cwd: projectDir }),
      PermissionError,
    )

    fs.writeFileSync(
      trustFile,
      JSON.stringify({ directories: { [process.platform === 'win32' ? projectDir.toLowerCase() : projectDir]: true } }),
      'utf8',
    )
    addRule({ scope: 'project', bucket: 'allow', pattern: 'shell:npm test*', cwd: projectDir })
    assert.deepEqual(listRulesByScope(projectDir).project.rules.allow, ['shell:npm test*'])

    removeRule({ scope: 'project', bucket: 'allow', pattern: 'shell:npm test*', cwd: projectDir })
    assert.deepEqual(listRulesByScope(projectDir).project.rules.allow, [])
  } finally {
    delete process.env['XATION_TRUST_FILE']
    delete process.env['XATION_PERMISSIONS_FILE']
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
