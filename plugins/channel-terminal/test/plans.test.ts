import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { deletePlan, listPlans, readPlan, savePlan } from '../plans.ts'

test('plans: 保存、列出、读取、删除', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-plans-'))

  try {
    savePlan('release', '第一步：跑体检', dir)
    assert.deepEqual(listPlans(dir).map((plan) => plan.name), ['release'])
    assert.equal(readPlan('release', dir), '第一步：跑体检\n')
    assert.equal(deletePlan('release', dir), true)
    assert.equal(readPlan('release', dir), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('plans: 非法名字被拒绝', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-plans-'))

  try {
    assert.throws(() => savePlan('../escape', 'x', dir, 'zh-CN'), /计划名不合法/)
    assert.throws(() => savePlan('../escape', 'x', dir, 'en'), /Invalid plan name/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
