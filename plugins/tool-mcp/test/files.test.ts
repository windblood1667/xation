import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { resolveConfigFiles } from '../files.ts'

function workspace(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'xation-mcp-files-'))
}

function restore(key: string, previous: string | undefined): void {
  if (previous === undefined) delete process.env[key]
  else process.env[key] = previous
}

function clearOverrides(): () => void {
  const file = process.env['XATION_MCP_FILE']
  const files = process.env['XATION_MCP_FILES']
  delete process.env['XATION_MCP_FILE']
  delete process.env['XATION_MCP_FILES']
  return () => {
    restore('XATION_MCP_FILE', file)
    restore('XATION_MCP_FILES', files)
  }
}

test('MCP 配置检测：默认全局 + 项目根 + 项目 .xation', () => {
  const restoreOverrides = clearOverrides()
  const home = workspace()
  const project = workspace()
  const previousHome = process.env['XATION_HOME']
  process.env['XATION_HOME'] = home

  try {
    const files = resolveConfigFiles({ workspace: project, value: '' })
    assert.deepEqual(
      files.map((file) => file.path),
      [
        path.join(home, 'mcp.json'),
        path.join(project, 'mcp.json'),
        path.join(project, '.xation', 'mcp.json'),
      ],
    )
    assert.deepEqual(
      files.map((file) => file.project),
      [false, true, true],
    )
  } finally {
    restore('XATION_HOME', previousHome)
    restoreOverrides()
    fs.rmSync(home, { recursive: true, force: true })
    fs.rmSync(project, { recursive: true, force: true })
  }
})

test('MCP 配置检测：工作区是 home 时全局配置仍不要求信任', () => {
  const restoreOverrides = clearOverrides()
  const home = workspace()
  const previousHome = process.env['XATION_HOME']
  process.env['XATION_HOME'] = home

  try {
    const files = resolveConfigFiles({ workspace: home, value: '' })
    assert.equal(files[0]?.project, false)
  } finally {
    restore('XATION_HOME', previousHome)
    restoreOverrides()
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('MCP 配置检测：用户可以自定义文件列表', () => {
  const restoreOverrides = clearOverrides()
  const project = workspace()
  const previousHome = process.env['XATION_HOME']
  process.env['XATION_HOME'] = workspace()

  try {
    const files = resolveConfigFiles({
      workspace: project,
      value: 'config/mcp.json, ~/shared/mcp.json',
    })
    assert.deepEqual(
      files.map((file) => file.path),
      [path.join(project, 'config', 'mcp.json'), path.join(os.homedir(), 'shared', 'mcp.json')],
    )
    assert.deepEqual(
      files.map((file) => file.project),
      [true, false],
    )
  } finally {
    restore('XATION_HOME', previousHome)
    restoreOverrides()
    fs.rmSync(project, { recursive: true, force: true })
  }
})

test('MCP 配置检测：单文件覆盖优先于列表', () => {
  const project = workspace()
  const custom = path.join(project, 'custom.json')
  const previousFile = process.env['XATION_MCP_FILE']

  process.env['XATION_MCP_FILE'] = custom
  try {
    assert.deepEqual(resolveConfigFiles({ workspace: project, value: 'ignored.json' }), [
      { path: custom, project: false },
    ])
  } finally {
    restore('XATION_MCP_FILE', previousFile)
    fs.rmSync(project, { recursive: true, force: true })
  }
})

test('MCP 配置检测：环境变量列表覆盖设置值', () => {
  const project = workspace()
  const previous = process.env['XATION_MCP_FILES']

  process.env['XATION_MCP_FILES'] = 'a.json'
  try {
    assert.deepEqual(resolveConfigFiles({ workspace: project, value: 'ignored.json' }), [
      { path: path.join(project, 'a.json'), project: true },
    ])
  } finally {
    restore('XATION_MCP_FILES', previous)
    fs.rmSync(project, { recursive: true, force: true })
  }
})
