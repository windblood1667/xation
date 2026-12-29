import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createMemoryTools } from '../memory.ts'

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-tool-memory-'))
  const userHome = path.join(root, 'home')
  let workspace = path.join(root, 'project-a')
  fs.mkdirSync(userHome, { recursive: true })
  fs.mkdirSync(workspace, { recursive: true })

  const tools = createMemoryTools({
    userHome: () => userHome,
    workspace: () => workspace,
  })

  return {
    tools,
    userHome,
    setWorkspace(next: string) {
      fs.mkdirSync(next, { recursive: true })
      workspace = next
    },
    root,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
}

test('memory_read returns empty placeholders for both layers initially', () => {
  const env = setup()
  try {
    const out = String(env.tools.call({ name: 'memory_read', args: {} }))
    assert.match(out, /个人记忆 \(USER\.md\)/)
    assert.match(out, /项目记忆 \(PROJECT\.md\)/)
    assert.match(out, /暂无记录/)
  } finally {
    env.cleanup()
  }
})

test('memory_edit appends user and project memories with provenance and strength', () => {
  const env = setup()
  try {
    const userRes = String(
      env.tools.call({
        name: 'memory_edit',
        args: {
          scope: 'user',
          action: 'append',
          content: '工程实现前优先确认是否遵循 SOLID 等原则',
          source: 'WriteX, Xation',
          strength: 'default',
          reason: '我把这条工程偏好记下来，新项目实现前再问你一次，可以吗？',
        },
      }),
    )
    assert.match(userRes, /个人记忆 \(USER\.md\)/)
    assert.match(userRes, /\[default · source: WriteX, Xation\]/)

    const projRes = String(
      env.tools.call({
        name: 'memory_edit',
        args: {
          scope: 'project',
          action: 'append',
          content: '本项目暂不启用 SOLID（快速原型）',
          strength: 'override',
          reason: '记下本项目的决定，避免下次重复问你。',
        },
      }),
    )
    assert.match(projRes, /项目记忆 \(PROJECT\.md\)/)
    assert.match(projRes, /\[override\]/)

    // Switching workspace isolates project memory while preserving user memory.
    env.setWorkspace(path.join(env.root, 'project-b'))
    const readB = String(env.tools.call({ name: 'memory_read', args: { scope: 'both' } }))
    assert.match(readB, /WriteX, Xation/)
    assert.doesNotMatch(readB, /快速原型/)
  } finally {
    env.cleanup()
  }
})

test('memory_edit creates checkpoints and rollback restores prior content', () => {
  const env = setup()
  try {
    env.tools.call({
      name: 'memory_edit',
      args: {
        scope: 'user',
        action: 'append',
        content: '第一条偏好',
        reason: '记录第一条',
      },
    })
    env.tools.call({
      name: 'memory_edit',
      args: {
        scope: 'user',
        action: 'append',
        content: '第二条偏好',
        reason: '记录第二条',
      },
    })

    const beforeRollback = String(env.tools.call({ name: 'memory_read', args: { scope: 'user' } }))
    assert.match(beforeRollback, /第一条偏好/)
    assert.match(beforeRollback, /第二条偏好/)
    assert.match(beforeRollback, /检查点：1/)

    const rolledBack = String(
      env.tools.call({
        name: 'memory_edit',
        args: {
          scope: 'user',
          action: 'rollback',
          reason: '撤销刚才误加的第二条',
        },
      }),
    )
    assert.match(rolledBack, /已回滚/)

    const afterRollback = String(env.tools.call({ name: 'memory_read', args: { scope: 'user' } }))
    assert.match(afterRollback, /第一条偏好/)
    assert.doesNotMatch(afterRollback, /第二条偏好/)
    assert.match(afterRollback, /检查点：0/)
  } finally {
    env.cleanup()
  }
})

test('memory_edit supports replace and delete and reports actionable errors', () => {
  const env = setup()
  try {
    env.tools.call({
      name: 'memory_edit',
      args: {
        scope: 'project',
        action: 'append',
        content: '旧规则：暂不写测试',
        reason: '初始记录',
      },
    })

    env.tools.call({
      name: 'memory_edit',
      args: {
        scope: 'project',
        action: 'replace',
        target: '暂不写测试',
        content: '必须写单测',
        reason: '更新测试要求',
      },
    })
    assert.match(
      String(env.tools.call({ name: 'memory_read', args: { scope: 'project' } })),
      /旧规则：必须写单测/,
    )

    env.tools.call({
      name: 'memory_edit',
      args: {
        scope: 'project',
        action: 'delete',
        target: '- 旧规则：必须写单测',
        reason: '清理过期条目',
      },
    })
    assert.match(
      String(env.tools.call({ name: 'memory_read', args: { scope: 'project' } })),
      /暂无记录/,
    )

    assert.throws(
      () =>
        env.tools.call({
          name: 'memory_edit',
          args: {
            scope: 'user',
            action: 'append',
            content: '缺原因',
          },
        }),
      /下一步/,
    )

    assert.throws(
      () =>
        env.tools.call({
          name: 'memory_edit',
          args: {
            scope: 'user',
            action: 'rollback',
            reason: '没有检查点',
          },
        }),
      /检查点/,
    )
  } finally {
    env.cleanup()
  }
})
