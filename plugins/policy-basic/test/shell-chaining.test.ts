import assert from 'node:assert/strict'
import test from 'node:test'

import { containsShellChaining, ruleDecision } from '../permissions.ts'

test('containsShellChaining detects shell chaining and injection operators', () => {
  assert.equal(containsShellChaining('git status'), false)
  assert.equal(containsShellChaining('git status --short'), false)
  assert.equal(containsShellChaining('git status && rm -rf /'), true)
  assert.equal(containsShellChaining('git status || echo fail'), true)
  assert.equal(containsShellChaining('git status; id'), true)
  assert.equal(containsShellChaining('git status | cat'), true)
  assert.equal(containsShellChaining('git status `whoami`'), true)
  assert.equal(containsShellChaining('git status $(whoami)'), true)
  assert.equal(containsShellChaining('git status\nwhoami'), true)
})

test('wildcard allow rule does not bypass approval with shell chaining, while deny/ask still match', () => {
  const rules = {
    allow: ['bash:git status*'],
    ask: [],
    deny: ['bash:rm*'],
  }
  assert.equal(ruleDecision(rules, 'bash', { command: 'git status' }), 'allow')
  assert.equal(ruleDecision(rules, 'bash', { command: 'git status -s' }), 'allow')
  assert.equal(ruleDecision(rules, 'bash', { command: 'git status && whoami' }), null)
  assert.equal(ruleDecision(rules, 'bash', { command: 'git status; id' }), null)
  assert.equal(ruleDecision(rules, 'bash', { command: 'git status | sh' }), null)
  assert.equal(ruleDecision(rules, 'bash', { command: 'git status $(id)' }), null)
  assert.equal(ruleDecision(rules, 'bash', { command: 'rm -rf /tmp/x && echo done' }), 'deny')
})
