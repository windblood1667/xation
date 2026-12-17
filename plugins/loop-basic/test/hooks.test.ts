import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Client } from '../../../sdk/src/index.ts'
import type { ModelChunk, ModelRequest } from '../../../contracts/chat-model/types.ts'
import { createTurn } from '../loop.ts'
import { loadHooks, runHooks } from '../hooks.ts'
import type { HookRunner } from '../hooks.ts'

test('hooks: matcher 命中时退出码 2 阻止工具', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-hooks-'))
  const file = join(dir, 'hooks.json')
  writeFileSync(
    file,
    JSON.stringify({
      PreToolUse: [
        { matcher: 'write|edit', command: 'block' },
        { command: 'always' },
      ],
    }),
  )

  try {
    const loaded = loadHooks([file])
    const seen: string[] = []
    const runner: HookRunner = (command) => {
      seen.push(command)
      return command === 'block'
        ? { status: 2, stdout: '', stderr: '禁止写入' }
        : { status: 0, stdout: '提醒', stderr: '' }
    }

    const blocked = runHooks(
      loaded,
      { event: 'PreToolUse', tool: 'write', cwd: dir },
      runner,
    )
    assert.equal(blocked.blocked, true)
    assert.equal(blocked.output, '禁止写入')
    assert.deepEqual(seen, ['block'])

    const read = runHooks(loaded, { event: 'PreToolUse', tool: 'read', cwd: dir }, runner)
    assert.equal(read.blocked, false)
    assert.equal(read.output, '提醒')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('hooks: 坏配置给出告警而不是崩溃', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-hooks-'))
  const file = join(dir, 'hooks.json')
  writeFileSync(file, '{ not json')

  try {
    const loaded = loadHooks([file])
    assert.equal(Object.keys(loaded.config).length, 0)
    assert.equal(loaded.warnings.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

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

function fakeTools(executions: unknown[]): Client {
  return {
    async call(method: string, payload?: unknown) {
      if (method === 'list') {
        return [{ name: 'write', kind: 'edit', description: '写', parameters: {} }]
      }
      executions.push(payload)
      return 'written'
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

async function collect(iterator: AsyncIterable<unknown>): Promise<unknown[]> {
  const events: unknown[] = []
  for await (const event of iterator) events.push(event)
  return events
}

test('hooks: PreToolUse 退出码 2 时工具不执行', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-hooks-'))
  const file = join(dir, 'hooks.json')
  writeFileSync(
    file,
    JSON.stringify({
      PreToolUse: [{ matcher: 'write', command: 'node -e "process.exit(2)"' }],
    }),
  )
  process.env['XATION_HOOKS_FILE'] = file

  try {
    const executions: unknown[] = []
    const model = fakeModel((request) => {
      if (request.messages.some((message) => message.role === 'tool')) {
        return [{ type: 'text', text: '收到拒绝' }, { type: 'done', reason: 'stop' }]
      }
      return [
        {
          type: 'tool_call',
          call: { id: 'w1', name: 'write', args: { path: 'a.txt', content: 'hi' } },
        },
        { type: 'done', reason: 'tool_calls' },
      ]
    })

    const turn = createTurn(
      model,
      fakeTools(executions),
      fakePolicy(),
      fakeSession(),
      fakeEvents(),
    ).turn
    const events = await collect(
      turn(
        { text: '写文件', language: 'zh-CN' },
        { signal: new AbortController().signal },
      ),
    )

    assert.deepEqual(executions, [])
    const tool = events.find((event) => (event as { type?: string }).type === 'tool') as {
      output?: string
    }
    assert.match(String(tool.output), /hook 阻止了 write/)
  } finally {
    delete process.env['XATION_HOOKS_FILE']
    rmSync(dir, { recursive: true, force: true })
  }
})

test('hooks: UserPromptSubmit 退出码 2 时不调用模型', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-hooks-'))
  const file = join(dir, 'hooks.json')
  writeFileSync(
    file,
    JSON.stringify({
      UserPromptSubmit: [{ command: 'node -e "process.exit(2)"' }],
    }),
  )
  process.env['XATION_HOOKS_FILE'] = file

  try {
    const seen: ModelRequest[] = []
    const turn = createTurn(
      fakeModel(() => [{ type: 'done', reason: 'stop' }], seen),
      fakeTools([]),
      fakePolicy(),
      fakeSession(),
      fakeEvents(),
    ).turn
    const events = await collect(
      turn(
        { text: '你好', language: 'zh-CN' },
        { signal: new AbortController().signal },
      ),
    )

    assert.equal(seen.length, 0)
    assert.ok(
      events.some((event) =>
        String((event as { text?: string }).text).includes('hook 阻止了这次提交'),
      ),
    )
  } finally {
    delete process.env['XATION_HOOKS_FILE']
    rmSync(dir, { recursive: true, force: true })
  }
})
