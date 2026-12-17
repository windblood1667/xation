import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createCommandTool } from '../tool.ts'
import type { Tools } from '../../../contracts/tool/types.ts'

function call(tools: Tools, input: Parameters<Tools['call']>[0]): string {
  const result = tools.call(input)
  if (typeof result !== 'string') throw new Error('测试期待同步结果')
  return result
}

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cmd-'))
  return fs.realpathSync(dir)
}

test('shell 字符串命令能执行', () => {
  const tool = createCommandTool(workspace())
  const output = call(tool, { name: 'run', args: { command: 'echo hello from shell' } })
  assert.match(output, /hello from shell/)
})

test('结构化命令能执行并返回输出', () => {
  const tool = createCommandTool(workspace())
  const output = call(tool, {
    name: 'run',
    args: {
      command: process.execPath,
      args: ['-e', 'process.stdout.write("结构化输出")'],
    },
  })
  assert.equal(output, '结构化输出')
})

test('命令可以写入工作区', () => {
  const root = workspace()
  const tool = createCommandTool(root)

  const output = call(tool, {
    name: 'run',
    args: {
      command: process.execPath,
      args: ['-e', 'require("node:fs").writeFileSync("created.txt","ok")'],
    },
  })

  assert.equal(output, '命令执行成功（无输出）')
  assert.equal(fs.readFileSync(path.join(root, 'created.txt'), 'utf8'), 'ok')
})

test('非零退出码带回输出和退出码', () => {
  const tool = createCommandTool(workspace())
  const output = call(tool, {
    name: 'run',
    args: {
      command: process.execPath,
      args: [
        '-e',
        'process.stderr.write("失败原因"); process.exit(3)',
      ],
    },
  })

  assert.match(output, /失败原因/)
  assert.match(output, /退出码 3/)
})

test('超时会失败并说明下一步', () => {
  const tool = createCommandTool(workspace(), { timeoutMs: 100 })
  assert.throws(
    () =>
      call(tool, {
        name: 'run',
        args: {
          command: process.execPath,
          args: ['-e', 'setTimeout(() => {}, 5000)'],
        },
      }),
    /命令超时.*下一步/,
  )
})

test('command 为空或 args 不是字符串数组时拒绝', () => {
  const tool = createCommandTool(workspace())
  assert.throws(
    () => call(tool, { name: 'run', args: { command: '   ' } }),
    /command.*下一步/,
  )
  assert.throws(
    () => call(tool, { name: 'run', args: { command: 'echo', args: [1] } }),
    /字符串数组.*下一步/,
  )
})

test('切换工作区后命令工具使用新目录', () => {
  const root = workspace()
  const next = workspace()
  const tool = createCommandTool(root)

  assert.deepEqual(tool.setWorkspace(next), { workspace: next })
  assert.equal(tool.currentWorkspace(), next)

  const actual = call(tool, {
    name: 'run',
    args: {
      command: process.execPath,
      args: ['-e', 'process.stdout.write(process.cwd())'],
    },
  })
  assert.equal(fs.realpathSync(actual), next)
})
