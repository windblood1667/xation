import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createCommandTool } from '../tool.ts'
import type { ToolChunk, Tools } from '../contracts/tool/types.ts'

async function call(tools: Tools, input: Parameters<Tools['call']>[0]): Promise<string> {
  return await tools.call(input)
}

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cmd-'))
  return fs.realpathSync(dir)
}

test('shell 字符串命令能执行', async () => {
  const tool = createCommandTool(workspace())
  const output = await call(tool, { name: 'run', args: { command: 'echo hello from shell' } })
  assert.match(output, /hello from shell/)
})

test('结构化命令能执行并返回输出', async () => {
  const tool = createCommandTool(workspace())
  const output = await call(tool, {
    name: 'run',
    args: {
      command: process.execPath,
      args: ['-e', 'process.stdout.write("结构化输出")'],
    },
  })
  assert.equal(output, '结构化输出')
})

test('命令可以写入工作区', async () => {
  const root = workspace()
  const tool = createCommandTool(root)

  const output = await call(tool, {
    name: 'run',
    args: {
      command: process.execPath,
      args: ['-e', 'require("node:fs").writeFileSync("created.txt","ok")'],
    },
  })

  assert.equal(output, '命令执行成功（无输出）')
  assert.equal(fs.readFileSync(path.join(root, 'created.txt'), 'utf8'), 'ok')
})

test('非零退出码带回输出和退出码', async () => {
  const tool = createCommandTool(workspace())
  const output = await call(tool, {
    name: 'run',
    args: {
      command: process.execPath,
      args: ['-e', 'process.stderr.write("失败原因"); process.exit(3)'],
    },
  })

  assert.match(output, /失败原因/)
  assert.match(output, /退出码 3/)
})

test('超时会失败并说明下一步', async () => {
  const tool = createCommandTool(workspace(), { timeoutMs: 120 })
  await assert.rejects(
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

test('输出超过 maxBuffer 会终止并说明下一步', async () => {
  const tool = createCommandTool(workspace(), { maxBuffer: 256 })
  await assert.rejects(
    () =>
      call(tool, {
        name: 'run',
        args: {
          command: process.execPath,
          args: ['-e', 'process.stdout.write("x".repeat(2048))'],
        },
      }),
    /命令输出超过上限.*下一步/,
  )
})

test('stream 在命令结束前实时吐出 output 块并在末尾返回 result', async () => {
  const tool = createCommandTool(workspace())
  const chunks: ToolChunk[] = []
  for await (const chunk of tool.stream({
    name: 'run',
    args: {
      command: process.execPath,
      args: [
        '-e',
        'process.stdout.write("line-1\\n"); setTimeout(() => { process.stdout.write("line-2\\n") }, 40)',
      ],
    },
  })) {
    chunks.push(chunk)
  }

  const outputs = chunks.filter((chunk) => chunk.type === 'output').map((chunk) => chunk.text)
  assert.ok(outputs.length >= 2)
  assert.equal(outputs.join(''), 'line-1\nline-2\n')
  assert.deepEqual(chunks.at(-1), { type: 'result', output: 'line-1\nline-2' })
})

test('AbortSignal 可在中途迅速取消长时间命令并终止子进程', async () => {
  const tool = createCommandTool(workspace(), { timeoutMs: 10_000 })
  const controller = new AbortController()
  const started = Date.now()
  let sawFirstChunk = false

  await assert.rejects(
    async () => {
      for await (const chunk of tool.stream(
        {
          name: 'run',
          args: {
            command: process.execPath,
            args: [
              '-e',
              'process.stdout.write("ready\\n"); setTimeout(() => {}, 10000)',
            ],
          },
        },
        { signal: controller.signal },
      )) {
        if (chunk.type === 'output' && chunk.text.includes('ready')) {
          sawFirstChunk = true
          controller.abort()
        }
      }
    },
    (error: unknown) => error instanceof Error && error.name === 'AbortError',
  )

  assert.equal(sawFirstChunk, true)
  assert.ok(Date.now() - started < 1500)
})

test('command 为空或 args 不是字符串数组时拒绝', async () => {
  const tool = createCommandTool(workspace())
  await assert.rejects(
    () => call(tool, { name: 'run', args: { command: '   ' } }),
    /command.*下一步/,
  )
  await assert.rejects(
    () => call(tool, { name: 'run', args: { command: 'echo', args: [1] } }),
    /字符串数组.*下一步/,
  )
})

test('切换工作区后命令工具使用新目录', async () => {
  const root = workspace()
  const next = workspace()
  const tool = createCommandTool(root)

  assert.deepEqual(tool.setWorkspace(next), { workspace: next })
  assert.equal(tool.currentWorkspace(), next)

  const actual = await call(tool, {
    name: 'run',
    args: {
      command: process.execPath,
      args: ['-e', 'process.stdout.write(process.cwd())'],
    },
  })
  assert.equal(fs.realpathSync(actual), next)
})
