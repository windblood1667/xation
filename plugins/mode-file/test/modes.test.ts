import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createModeStore } from '../modes.ts'

function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

test('内置包含五种模式，chat 关闭工具和项目记忆并绑定 deny 策略', () => {
  const store = createModeStore({
    userDir: path.join(tempDir('xation-mode-user-'), 'missing'),
    workspace: tempDir('xation-mode-ws-'),
    trusted: () => false,
  })
  const names = store.list().modes.map((entry) => entry.name)
  assert.deepEqual(names, ['manual', 'acceptEdits', 'plan', 'auto', 'chat'])

  const chat = store.list().modes.find((entry) => entry.name === 'chat')
  assert.equal(chat?.tools, 'none')
  assert.equal(chat?.policy, 'deny')
  assert.equal(chat?.memory, false)

  const plan = store.list().modes.find((entry) => entry.name === 'plan')
  assert.equal(plan?.tools, 'read')
  assert.equal(plan?.isPlan, true)
})

test('切换模式会同步底层策略，并拒绝未知模式', async () => {
  const applied: string[] = []
  const store = createModeStore({
    userDir: path.join(tempDir('xation-mode-user-'), 'missing'),
    workspace: tempDir('xation-mode-ws-'),
    trusted: () => false,
    applyPolicy: async (policyMode) => {
      applied.push(policyMode)
    },
  })

  const chat = await store.set('chat')
  assert.equal(chat.name, 'chat')
  assert.equal(store.current().name, 'chat')
  assert.deepEqual(applied, ['deny'])

  await assert.rejects(() => store.set('nonexistent'), /下一步/)
})

test('用户模式目录可新增自定义模式并支持 reload 生效', async () => {
  const userDir = tempDir('xation-mode-user-')
  const store = createModeStore({
    userDir,
    workspace: tempDir('xation-mode-ws-'),
    trusted: () => false,
  })

  fs.writeFileSync(
    path.join(userDir, 'review.json'),
    JSON.stringify({
      label: 'Code Review',
      description: '只读审查代码',
      systemPrompt: '只列风险和建议，不改代码',
      tools: 'read',
      policy: 'plan',
      memory: true,
    }),
    'utf8',
  )

  const reloaded = store.reload()
  const review = reloaded.modes.find((entry) => entry.name === 'review')
  assert.ok(review !== undefined)
  assert.equal(review.source, 'user')
  assert.equal(review.tools, 'read')

  const active = await store.set('review')
  assert.equal(active.systemPrompt, '只列风险和建议，不改代码')
})

test('项目级模式目录只有工作区受信任时才加载', () => {
  const ws = tempDir('xation-mode-ws-')
  const projectModes = path.join(ws, '.xation', 'modes')
  fs.mkdirSync(projectModes, { recursive: true })
  fs.writeFileSync(
    path.join(projectModes, 'strict.json'),
    JSON.stringify({
      description: '项目自定义模式',
      tools: 'read',
      policy: 'plan',
    }),
    'utf8',
  )

  const untrusted = createModeStore({
    userDir: path.join(tempDir('xation-mode-user-'), 'missing'),
    workspace: ws,
    trusted: () => false,
  })
  assert.equal(untrusted.list().modes.some((entry) => entry.name === 'strict'), false)
  assert.ok(untrusted.list().warnings.some((line) => line.includes('尚未信任')))

  const trusted = createModeStore({
    userDir: path.join(tempDir('xation-mode-user-'), 'missing'),
    workspace: ws,
    trusted: () => true,
  })
  const strict = trusted.list().modes.find((entry) => entry.name === 'strict')
  assert.equal(strict?.source, 'project')
})

test('损坏的模式文件只告警，不影响其他模式使用', () => {
  const userDir = tempDir('xation-mode-user-')
  fs.writeFileSync(path.join(userDir, 'broken.json'), '{oops', 'utf8')
  const store = createModeStore({
    userDir,
    workspace: tempDir('xation-mode-ws-'),
    trusted: () => false,
  })
  assert.ok(store.list().warnings.length > 0)
  assert.equal(store.current().name, 'manual')
})
