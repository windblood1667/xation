import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  deleteAgentDefinition,
  listManagedAgents,
  saveAgentDefinition,
} from '../agent-registry.ts'

test('agent registry creates, lists, updates, and deletes named subagent identities', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-agent-reg-'))
  const home = path.join(root, 'home')
  const cwd = path.join(root, 'repo')
  fs.mkdirSync(cwd, { recursive: true })

  try {
    const created = saveAgentDefinition(
      {
        name: 'the-smartest-executor',
        description:
          'The smartest executor but also most expensive, so do not use it at daily work.',
        scope: 'user',
        model: 'opus',
        tools: ['read', 'edit'],
        maxSteps: 12,
      },
      { home, cwd, trusted: () => false, mode: 'create' },
    )
    assert.equal(created.name, 'the-smartest-executor')
    assert.equal(created.scope, 'user')
    assert.equal(created.model, 'opus')

    const list = listManagedAgents({ home, cwd, trusted: () => false })
    const found = list.find((a) => a.name === 'the-smartest-executor')
    assert.ok(found !== undefined)
    assert.equal(found.description, 'The smartest executor but also most expensive, so do not use it at daily work.')
    assert.deepEqual(found.tools, ['read', 'edit'])
    assert.equal(found.maxSteps, 12)

    saveAgentDefinition(
      {
        name: 'the-smartest-executor',
        description: 'Updated description',
        scope: 'user',
        model: 'sonnet',
      },
      { home, cwd, trusted: () => false, mode: 'update' },
    )
    const updated = listManagedAgents({ home, cwd, trusted: () => false }).find(
      (a) => a.name === 'the-smartest-executor',
    )
    assert.equal(updated?.model, 'sonnet')

    assert.throws(() =>
      saveAgentDefinition(
        { name: 'general', description: 'override builtin' },
        { home, cwd, trusted: () => true },
      ),
    )
    assert.throws(() =>
      saveAgentDefinition(
        { name: 'proj-only', description: 'untrusted', scope: 'project' },
        { home, cwd, trusted: () => false },
      ),
    )
    assert.throws(() =>
      saveAgentDefinition(
        { name: '../escape', description: 'traversal' },
        { home, cwd, trusted: () => true },
      ),
    )

    const deleted = deleteAgentDefinition('the-smartest-executor', 'user', { home, cwd })
    assert.equal(deleted.deleted, 'the-smartest-executor')
    assert.equal(
      listManagedAgents({ home, cwd, trusted: () => false }).some(
        (a) => a.name === 'the-smartest-executor',
      ),
      false,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
