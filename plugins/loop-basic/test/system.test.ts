import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildSystemPrompt, systemFile } from '../system.ts'

test('默认系统提示包含身份、工作目录、模型与工具', () => {
  const prompt = buildSystemPrompt(
    {
      cwd: '/work/demo',
      model: 'demo-model',
      tools: [
        { name: 'read', description: '读取文件' },
        { name: 'run', description: '执行命令' },
      ],
    },
    null,
  )

  assert.match(prompt, /Xation/)
  assert.match(prompt, /\/work\/demo/)
  assert.match(prompt, /demo-model/)
  assert.match(prompt, /- read：读取文件/)
  assert.match(prompt, /- run：执行命令/)
})

test('用户模板覆盖默认内容并替换占位符', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-system-'))
  const file = join(dir, 'system.md')
  writeFileSync(file, '身份：Xation\n目录：{{cwd}}\n模型：{{model}}\n工具：\n{{tools}}\n')

  try {
    const prompt = buildSystemPrompt(
      { cwd: '/tmp/ws', model: 'm1', tools: [{ name: 'write', description: '写文件' }] },
      file,
    )
    assert.match(prompt, /目录：\/tmp\/ws/)
    assert.match(prompt, /模型：m1/)
    assert.match(prompt, /- write：写文件/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('模板里的 $ 字符不会被当作替换模式', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-system-dollar-'))
  const file = join(dir, 'system.md')
  writeFileSync(file, '价格 $& 与 $1\n{{cwd}}\n')

  try {
    const prompt = buildSystemPrompt({ cwd: '/tmp/a$b', model: 'm', tools: [] }, file)
    assert.match(prompt, /价格 \$& 与 \$1/)
    assert.match(prompt, /\/tmp\/a\$b/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('没有工具时明确写无可用工具', () => {
  const prompt = buildSystemPrompt({ cwd: '/w', model: 'm', tools: [] }, null)
  assert.match(prompt, /可用工具：\n（无）/)
})

test('指定的模板文件缺失时回退默认提示', () => {
  const prompt = buildSystemPrompt(
    { cwd: '/w', model: 'm', tools: [] },
    join(tmpdir(), 'xation-missing-system.md'),
  )
  assert.match(prompt, /Xation/)
})

test('JSON 模板从 prompt 字段读取，仍支持占位符', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-system-json-'))
  const file = join(dir, 'system.json')
  writeFileSync(file, JSON.stringify({ prompt: 'JSON 身份：Xation\n模型 {{model}}\n工具：\n{{tools}}' }))

  try {
    const prompt = buildSystemPrompt(
      { cwd: '/w', model: 'm-json', tools: [{ name: 'read', description: '读' }] },
      file,
    )
    assert.match(prompt, /JSON 身份：Xation/)
    assert.match(prompt, /m-json/)
    assert.match(prompt, /- read：读/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('坏 JSON 回退默认模板而不是让对话失败', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-system-bad-json-'))
  const file = join(dir, 'system.json')
  writeFileSync(file, '{ 不是 JSON')

  try {
    const prompt = buildSystemPrompt({ cwd: '/w', model: 'm', tools: [] }, file)
    assert.match(prompt, /Xation/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('项目内 .xation/system.md 优先于家目录', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-system-project-'))
  const file = join(dir, '.xation', 'system.md')
  mkdirSync(join(dir, '.xation'))
  writeFileSync(file, '项目模板')

  const previousWorkspace = process.env['XATION_WORKSPACE']
  const previousFile = process.env['XATION_SYSTEM_FILE']
  process.env['XATION_WORKSPACE'] = dir
  delete process.env['XATION_SYSTEM_FILE']

  try {
    assert.equal(systemFile(), file)
  } finally {
    if (previousWorkspace === undefined) delete process.env['XATION_WORKSPACE']
    else process.env['XATION_WORKSPACE'] = previousWorkspace
    if (previousFile === undefined) delete process.env['XATION_SYSTEM_FILE']
    else process.env['XATION_SYSTEM_FILE'] = previousFile
    rmSync(dir, { recursive: true, force: true })
  }
})

test('XATION_SYSTEM_FILE 可以指向任意文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-system-env-'))
  const file = join(dir, 'custom.md')
  writeFileSync(file, '自定义')

  const previousFile = process.env['XATION_SYSTEM_FILE']
  process.env['XATION_SYSTEM_FILE'] = file

  try {
    assert.equal(systemFile(), file)
    assert.match(buildSystemPrompt({ cwd: '/w', model: 'm', tools: [] }), /自定义/)
  } finally {
    if (previousFile === undefined) delete process.env['XATION_SYSTEM_FILE']
    else process.env['XATION_SYSTEM_FILE'] = previousFile
    rmSync(dir, { recursive: true, force: true })
  }
})
