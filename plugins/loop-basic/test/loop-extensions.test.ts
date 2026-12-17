import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Client } from '../../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from '../../../contracts/chat-model/types.ts'
import { createTurn } from '../loop.ts'

function fakeModel(script: (request: ModelRequest) => ModelChunk[], seen: ModelRequest[] = []): Client {
  return {
    async call() {
      throw new Error('not used')
    },
    stream(_method: string, payload?: unknown) {
      const request = payload as ModelRequest
      seen.push(request)
      const chunks = script(request)
      return {
        async *[Symbol.asyncIterator]() {
          for (const chunk of chunks) yield chunk
        },
      }
    },
    close() {},
  }
}

function fakeEvents(): Client {
  return {
    async call() {
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function fakeSession(): Client {
  return {
    async call(method: string) {
      if (method === 'latest' || method === 'load') return null
      return { seq: 0 }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function fakePolicy(): Client {
  return {
    async call() {
      return { decision: 'allow', reason: 'ok' }
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function fakeTools(): Client {
  return {
    async call(method: string) {
      if (method === 'list') return []
      return ''
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

async function collect(iterator: AsyncIterable<unknown>): Promise<unknown[]> {
  const events: unknown[] = []
  for await (const event of iterator) events.push(event)
  return events
}

function turnWith(model: Client) {
  return createTurn(model, fakeTools(), fakePolicy(), fakeSession(), fakeEvents()).turn
}

test('子代理使用独立上下文，结果回到主循环', async () => {
  const seen: ModelRequest[] = []
  const model = fakeModel((request) => {
    if ((request.tools?.length ?? 0) === 0) {
      return [{ type: 'text', text: '子答案' }, { type: 'done', reason: 'stop' }]
    }
    if (request.messages.some((message) => message.role === 'tool')) {
      return [{ type: 'text', text: '主循环收到子代理结果' }, { type: 'done', reason: 'stop' }]
    }
    return [
      {
        type: 'tool_call',
        call: { id: 'a1', name: 'agent', args: { task: '查一件事' } },
      },
      { type: 'done', reason: 'tool_calls' },
    ]
  }, seen)

  const events = await collect(
    turnWith(model)({ text: '委托' }, { signal: new AbortController().signal }),
  )

  const subRequest = seen.find((request) => (request.tools?.length ?? 0) === 0)
  assert.deepEqual(subRequest?.tools, [])
  assert.equal(subRequest?.messages.at(-1)?.content, '查一件事')

  const tool = events.find((event) => (event as { type?: string }).type === 'tool') as {
    output?: string
  }
  assert.equal(tool.output, '子答案')
  assert.ok(
    events.some((event) => (event as { text?: string }).text === '主循环收到子代理结果'),
  )
})

test('技能工具把 SKILL.md 正文交给模型', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-skill-'))
  const folder = join(dir, 'review')
  mkdirSync(folder)
  writeFileSync(join(folder, 'SKILL.md'), '---\nname: review\ndescription: 审查\n---\n\n审查步骤正文\n')
  process.env['XATION_SKILL_DIRS'] = dir

  try {
    const seen: ModelRequest[] = []
    const model = fakeModel((request) => {
      if (request.messages.some((message) => message.role === 'tool')) {
        return [{ type: 'text', text: '按技能完成' }, { type: 'done', reason: 'stop' }]
      }
      return [
        { type: 'tool_call', call: { id: 's1', name: 'skill', args: { name: 'review' } } },
        { type: 'done', reason: 'tool_calls' },
      ]
    }, seen)

    const events = await collect(
      turnWith(model)({ text: '审查代码' }, { signal: new AbortController().signal }),
    )

    assert.ok(seen[0]?.tools?.some((tool) => tool.name === 'skill'))
    const tool = events.find((event) => (event as { type?: string }).type === 'tool') as {
      output?: string
    }
    assert.equal(tool.output, '审查步骤正文')
  } finally {
    delete process.env['XATION_SKILL_DIRS']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('自定义命令在进入模型前展开参数', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-command-'))
  writeFileSync(join(dir, 'fix.md'), '---\ndescription: 修复\n---\n\n请修复：$ARGUMENTS\n')
  process.env['XATION_COMMAND_DIRS'] = dir

  try {
    const seen: ModelRequest[] = []
    const model = fakeModel(() => [{ type: 'done', reason: 'stop' }], seen)

    await collect(
      turnWith(model)({ text: '/fix 登录失败' }, { signal: new AbortController().signal }),
    )

    assert.equal(seen[0]?.messages.at(-1)?.content, '请修复：登录失败')
  } finally {
    delete process.env['XATION_COMMAND_DIRS']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('项目约定以 system 消息进入模型请求，但不算对话记录', async () => {  const dir = mkdtempSync(join(tmpdir(), 'xation-memory-'))
  const file = join(dir, 'XATION.md')
  writeFileSync(file, '项目约定：先写测试。\n')
  process.env['XATION_MEMORY_FILE'] = file

  try {
    const seen: ModelRequest[] = []
    const model = fakeModel(() => [{ type: 'done', reason: 'stop' }], seen)

    await collect(
      turnWith(model)(
        { text: '你好', language: 'zh-CN' },
        { signal: new AbortController().signal },
      ),
    )

    assert.equal(seen[0]?.messages[0]?.role, 'system')
    assert.match(String(seen[0]?.messages[0]?.content), /项目约定：先写测试/)
    assert.equal(seen[0]?.messages.at(-1)?.content, '你好')
  } finally {
    delete process.env['XATION_MEMORY_FILE']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('自动记忆：旧记忆进入上下文，本轮摘要写回文件', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-auto-memory-'))
  const file = join(dir, 'memory.md')
  writeFileSync(file, '旧记忆：项目用 TypeScript。\n')
  process.env['XATION_MEMORY_FILE'] = file
  process.env['XATION_AUTO_MEMORY'] = '1'
  process.env['XATION_AUTO_MEMORY_FILE'] = file

  try {
    const seen: ModelRequest[] = []
    const model = fakeModel(
      () => [{ type: 'text', text: '记住了' }, { type: 'done', reason: 'stop' }],
      seen,
    )

    await collect(turnWith(model)({ text: '记住这个' }, { signal: new AbortController().signal }))

    assert.match(String(seen[0]?.messages[0]?.content), /旧记忆/)
    const saved = readFileSync(file, 'utf8')
    assert.match(saved, /用户：记住这个/)
  } finally {
    delete process.env['XATION_MEMORY_FILE']
    delete process.env['XATION_AUTO_MEMORY']
    delete process.env['XATION_AUTO_MEMORY_FILE']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('系统提示使用工作目录、模型名与可用工具', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-workspace-'))
  process.env['XATION_WORKSPACE'] = dir

  try {
    const seen: ModelRequest[] = []
    const model = fakeModel(() => [{ type: 'done', reason: 'stop' }], seen)

    await collect(
      turnWith(model)(
        { text: '你好', language: 'zh-CN' },
        { signal: new AbortController().signal },
      ),
    )

    const system = String(seen[0]?.messages[0]?.content)
    assert.equal(seen[0]?.messages[0]?.role, 'system')
    assert.ok(system.includes(dir))
    assert.match(system, /Xation/)
    assert.match(system, /未知模型/)
    assert.match(system, /- agent：/)
  } finally {
    delete process.env['XATION_WORKSPACE']
    rmSync(dir, { recursive: true, force: true })
  }
})
