import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

import { createTools } from '../tools.ts'
import type { Tools } from '../tools.ts'

function call(tools: Tools, input: Parameters<Tools['call']>[0]): string {
  const result = tools.call(input)
  if (typeof result !== 'string') throw new Error('测试期待同步结果')
  return result
}

// Windows 的临时目录不记录所有者，git 会拒绝操作；只影响本测试进程
process.env['GIT_CONFIG_COUNT'] = '1'
process.env['GIT_CONFIG_KEY_0'] = 'safe.directory'
process.env['GIT_CONFIG_VALUE_0'] = '*'

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-tools-'))
  fs.writeFileSync(path.join(dir, 'hello.txt'), '你好', 'utf8')
  fs.mkdirSync(path.join(dir, 'sub'))
  return dir
}

test('读取工作目录内的文件', () => {
  const tools = createTools(workspace())
  assert.equal(call(tools, { name: 'read', args: { path: 'hello.txt' } }), '你好')
})

test('写入并读回', () => {
  const root = workspace()
  const tools = createTools(root)

  call(tools, { name: 'write', args: { path: 'sub/new.txt', content: '写进来的' } })

  assert.equal(fs.readFileSync(path.join(root, 'sub/new.txt'), 'utf8'), '写进来的')
})

test('edit: 精确替换多处内容，并要求每段原文唯一', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-edit-cp-'))
  fs.writeFileSync(path.join(root, 'code.ts'), 'const a = 1\nconst b = 2\nconst a2 = 1\n', 'utf8')
  const tools = createTools(root, { directory: checkpoints })

  const result = call(tools, {
    name: 'edit',
    args: {
      path: 'code.ts',
      edits: [
        { oldText: 'const a = 1', newText: 'const a = 10' },
        { oldText: 'const b = 2', newText: 'const b = 20' },
      ],
    },
  })

  assert.match(result, /2 处/)
  assert.equal(
    fs.readFileSync(path.join(root, 'code.ts'), 'utf8'),
    'const a = 10\nconst b = 20\nconst a2 = 1\n',
  )

  assert.throws(
    () =>
      call(tools, {
        name: 'edit',
        args: { path: 'code.ts', edits: [{ oldText: 'const', newText: 'let' }] },
      }),
    /出现多次/,
  )

  call(tools, { name: 'rewind', args: { path: 'code.ts' } })
  assert.equal(
    fs.readFileSync(path.join(root, 'code.ts'), 'utf8'),
    'const a = 1\nconst b = 2\nconst a2 = 1\n',
  )
  fs.rmSync(checkpoints, { recursive: true, force: true })
})

test('glob: 按模式列出文件并跳过依赖目录', () => {
  const root = workspace()
  fs.mkdirSync(path.join(root, 'src', 'nested'), { recursive: true })
  fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src', 'one.ts'), 'export const one = 1\n')
  fs.writeFileSync(path.join(root, 'src', 'nested', 'two.ts'), 'export const two = 2\n')
  fs.writeFileSync(path.join(root, 'node_modules', 'pkg', 'index.ts'), 'export const x = 0\n')
  const tools = createTools(root)

  const result = call(tools, { name: 'glob', args: { pattern: '**/*.ts' } })
  const lines = result.split('\n')

  assert.ok(lines.includes('src/one.ts'))
  assert.ok(lines.includes('src/nested/two.ts'))
  assert.ok(!lines.some((line) => line.includes('node_modules')))
})

test('grep: 按正则返回路径、行号与上下文', () => {
  const root = workspace()
  fs.mkdirSync(path.join(root, 'src'))
  fs.writeFileSync(
    path.join(root, 'src', 'sample.ts'),
    'const first = 1\nconst target = 2\nconst last = 3\n',
    'utf8',
  )
  const tools = createTools(root)

  const result = call(tools, {
    name: 'grep',
    args: {
      pattern: 'target',
      path: 'src',
      glob: '**/*.ts',
      context: 1,
    },
  })

  assert.match(result, /src\/sample\.ts:2:const target = 2/)
  assert.match(result, /src\/sample\.ts:1-const first = 1/)
  assert.match(result, /src\/sample\.ts:3-const last = 3/)

  assert.throws(
    () => call(tools, { name: 'grep', args: { pattern: '[' } }),
    /正则|Invalid regular expression/i,
  )
})

test('列出目录时目录带斜杠', () => {
  const tools = createTools(workspace())
  const listing = call(tools, { name: 'list', args: {} })

  assert.ok(listing.includes('hello.txt'))
  assert.ok(listing.includes('sub/'))
})

test('未知工具给出可执行的下一步', () => {
  const tools = createTools(workspace())
  assert.throws(() => call(tools, { name: 'nope', args: {} }), /没有这个工具/)
})

test('写入前的旧内容可以回退', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-'))
  const tools = createTools(root, { directory: checkpoints })

  call(tools, { name: 'write', args: { path: 'hello.txt', content: '新内容' } })
  call(tools, { name: 'rewind', args: { path: 'hello.txt' } })

  assert.equal(fs.readFileSync(path.join(root, 'hello.txt'), 'utf8'), '你好')
  fs.rmSync(checkpoints, { recursive: true, force: true })
})

test('不传路径时回退最近一次写入', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-'))
  const tools = createTools(root, { directory: checkpoints })

  call(tools, { name: 'write', args: { path: 'hello.txt', content: '第一次' } })
  call(tools, { name: 'write', args: { path: 'hello.txt', content: '第二次' } })
  call(tools, { name: 'rewind', args: {} })

  assert.equal(fs.readFileSync(path.join(root, 'hello.txt'), 'utf8'), '第一次')
  fs.rmSync(checkpoints, { recursive: true, force: true })
})

test('同一毫秒内连续写入时回退顺序确定', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-'))
  const tools = createTools(root, { directory: checkpoints, now: () => 5000 })

  call(tools, { name: 'write', args: { path: 'hello.txt', content: '第一次' } })
  call(tools, { name: 'write', args: { path: 'hello.txt', content: '第二次' } })
  call(tools, { name: 'rewind', args: {} })

  assert.equal(fs.readFileSync(path.join(root, 'hello.txt'), 'utf8'), '第一次')
  fs.rmSync(checkpoints, { recursive: true, force: true })
})

test('检查点只保留最近 20 份', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-'))
  const tools = createTools(root, { directory: checkpoints })

  for (let index = 0; index < 25; index += 1) {
    call(tools, { name: 'write', args: { path: 'hello.txt', content: `版本 ${index}` } })
  }

  let total = 0
  for (const folder of fs.readdirSync(checkpoints)) {
    total += fs.readdirSync(path.join(checkpoints, folder)).length
  }
  assert.equal(total, 20)
  fs.rmSync(checkpoints, { recursive: true, force: true })
})

test('关闭检查点时不会写记录，也不能回退', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-'))
  const tools = createTools(root, { enabled: false, directory: checkpoints })

  call(tools, { name: 'write', args: { path: 'hello.txt', content: '新内容' } })

  assert.deepEqual(fs.readdirSync(checkpoints), [])
  assert.throws(() => call(tools, { name: 'rewind', args: {} }), /没有可回退/)
  fs.rmSync(checkpoints, { recursive: true, force: true })
})

function gitAvailable(): boolean {
  return spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0
}

test('worktree: 创建、列出、删除', { skip: !gitAvailable() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-git-'))
  const run = (args: string[]) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
  }

  run(['init'])
  run(['-c', 'user.name=test', '-c', 'user.email=t@example.test', 'commit', '--allow-empty', '-m', 'init'])

  try {
    const tools = createTools(root)
    const created = call(tools, {
      name: 'worktree',
      args: { action: 'create', path: '.worktrees/one', branch: 'one' },
    })
    assert.ok(created.length > 0)

    const list = call(tools, { name: 'worktree', args: { action: 'list' } })
    assert.match(list, /\.worktrees\/one|\.worktrees\\\\one/)

    call(tools, { name: 'worktree', args: { action: 'remove', path: '.worktrees/one' } })
    assert.equal(fs.existsSync(path.join(root, '.worktrees', 'one')), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('worktree: 分支名与路径受限制', { skip: !gitAvailable() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-git-'))
  spawnSync('git', ['init'], { cwd: root })
  spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=t@example.test', 'commit', '--allow-empty', '-m', 'init'], {
    cwd: root,
  })

  try {
    const tools = createTools(root)
    assert.throws(
      () =>
        call(tools, {
          name: 'worktree',
          args: { action: 'create', path: '.worktrees/bad', branch: '--force' },
        }),
      /分支名不合法/,
    )
    assert.throws(
      () => call(tools, { name: 'worktree', args: { action: 'create', path: '../escape' } }),
      /路径越界/,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('按时间点回退文件到之后第一次写入前的状态', () => {
  const root = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-time-'))
  let now = 1000
  const tools = createTools(root, { directory: checkpoints, now: () => now })

  call(tools, { name: 'write', args: { path: 'hello.txt', content: 'v1' } })
  now = 2000
  call(tools, { name: 'write', args: { path: 'hello.txt', content: 'v2' } })
  now = 3000
  call(tools, { name: 'write', args: { path: 'hello.txt', content: 'v3' } })

  const result = call(tools, { name: 'rewind', args: { at: 1500 } })
  assert.match(result, /1 个文件/)
  assert.equal(fs.readFileSync(path.join(root, 'hello.txt'), 'utf8'), 'v1')

  fs.rmSync(checkpoints, { recursive: true, force: true })
})

test('切换工作区后读写落到新目录', () => {
  const root = workspace()
  const next = workspace()
  const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-cp-switch-'))
  const tools = createTools(root, { directory: checkpoints })

  const result = tools.setWorkspace(next)
  assert.equal(result.workspace, fs.realpathSync(next))

  call(tools, { name: 'write', args: { path: 'hello.txt', content: '新目录' } })
  assert.equal(fs.readFileSync(path.join(next, 'hello.txt'), 'utf8'), '新目录')
  assert.equal(fs.readFileSync(path.join(root, 'hello.txt'), 'utf8'), '你好')

  fs.rmSync(root, { recursive: true, force: true })
  fs.rmSync(next, { recursive: true, force: true })
  fs.rmSync(checkpoints, { recursive: true, force: true })
})

test('read: lineNumbers=true 为小文件附加从 1 开始的行号', () => {
  const root = workspace()
  try {
    fs.writeFileSync(path.join(root, 'lines.txt'), 'alpha\nbeta\ngamma', 'utf8')
    const tools = createTools(root)
    assert.equal(
      call(tools, { name: 'read', args: { path: 'lines.txt', lineNumbers: true } }),
      '1: alpha\n2: beta\n3: gamma',
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('read: offset 和 limit 分页返回切片、行号与下一页提示', () => {
  const root = workspace()
  try {
    const content = Array.from({ length: 10 }, (_, index) => `row-${index + 1}`).join('\n')
    fs.writeFileSync(path.join(root, 'paged.txt'), content, 'utf8')
    const tools = createTools(root)

    const slice = call(tools, { name: 'read', args: { path: 'paged.txt', offset: 3, limit: 3 } })
    assert.equal(
      slice,
      '3: row-3\n4: row-4\n5: row-5\n[第 3-5 行 / 共 10 行；后续请用 offset=6]',
    )

    const tail = call(tools, { name: 'read', args: { path: 'paged.txt', offset: 9, limit: 5 } })
    assert.equal(tail, '9: row-9\n10: row-10')

    const noNums = call(tools, {
      name: 'read',
      args: { path: 'paged.txt', offset: 2, limit: 2, lineNumbers: false },
    })
    assert.equal(noNums, 'row-2\nrow-3\n[第 2-3 行 / 共 10 行；后续请用 offset=4]')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('read: 超过 200KB 的大文件自动分页，且支持指定页码读取', () => {
  const root = workspace()
  try {
    const lines = Array.from({ length: 500 }, (_, index) => `L${index + 1}: ${'x'.repeat(450)}`)
    fs.writeFileSync(path.join(root, 'big.txt'), lines.join('\n'), 'utf8')
    const tools = createTools(root)

    const first = call(tools, { name: 'read', args: { path: 'big.txt' } })
    assert.match(first, /^1: L1: /)
    assert.match(first, /已自动分页：第 1-\d+ 行 \/ 共 500 行；后续请用 offset=/)

    const next = call(tools, { name: 'read', args: { path: 'big.txt', offset: 250, limit: 3 } })
    assert.match(next, /^250: L250: /)
    assert.match(next, /\[第 250-252 行 \/ 共 500 行；后续请用 offset=253\]/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('read: 起始行越界给出友好提示，非法 offset/limit 报错并给出下一步', () => {
  const root = workspace()
  try {
    fs.writeFileSync(path.join(root, 'small.txt'), 'a\nb', 'utf8')
    const tools = createTools(root)

    assert.equal(
      call(tools, { name: 'read', args: { path: 'small.txt', offset: 5 } }),
      '[文件共 2 行，请求的起始行 5 超出范围]',
    )
    assert.throws(
      () => call(tools, { name: 'read', args: { path: 'small.txt', offset: 0 } }),
      /offset/,
    )
    assert.throws(
      () => call(tools, { name: 'read', args: { path: 'small.txt', limit: -1 } }),
      /limit/,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

