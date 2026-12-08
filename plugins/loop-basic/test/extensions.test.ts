import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  appendAutoMemory,
  expandCommand,
  loadAutoMemory,
  loadCommands,
  loadMemory,
  loadSkills,
} from '../extensions.ts'

test('skills: 读取 SKILL.md 的名称、描述与正文', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-skills-'))
  const skill = join(dir, 'review')
  mkdirSync(skill)
  writeFileSync(
    join(skill, 'SKILL.md'),
    '---\nname: review\ndescription: 代码审查\n---\n\n先看测试，再看实现。\n',
  )

  try {
    const skills = loadSkills([dir])
    assert.deepEqual(skills, [
      { name: 'review', description: '代码审查', body: '先看测试，再看实现。' },
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('commands: 读取 markdown 并用参数替换占位符', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-commands-'))
  writeFileSync(
    join(dir, 'fix.md'),
    '---\ndescription: 修一个问题\n---\n\n请修复：$ARGUMENTS\n',
  )

  try {
    const commands = loadCommands([dir])
    assert.equal(commands[0]?.name, 'fix')
    assert.equal(expandCommand('/fix 登录失败', commands), '请修复：登录失败')
    assert.equal(expandCommand('/unknown 参数', commands), '/unknown 参数')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('memory: 读取项目约定文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-memory-'))
  const file = join(dir, 'XATION.md')
  writeFileSync(file, '项目约定：先写测试。\n')

  try {
    assert.equal(loadMemory(file), '项目约定：先写测试。')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('auto memory: 开启后追加并读回', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-auto-memory-'))
  const file = join(dir, 'memory.md')
  process.env['XATION_AUTO_MEMORY'] = '1'

  try {
    assert.equal(appendAutoMemory('用户：你好', file), true)
    assert.match(loadAutoMemory(file), /用户：你好/)
  } finally {
    delete process.env['XATION_AUTO_MEMORY']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('auto memory: 默认关闭时不写文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-auto-memory-'))
  const file = join(dir, 'memory.md')

  try {
    assert.equal(appendAutoMemory('用户：你好', file), false)
    assert.equal(existsSync(file), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
