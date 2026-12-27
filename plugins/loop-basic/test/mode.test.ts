import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { Client } from '../../../sdk/src/index.ts'
import type { ModelRequest } from '../contracts/chat-model/types.ts'
import type { ModeProfile } from '../contracts/mode/types.ts'
import { createTurn } from '../loop.ts'

function fakeSession(): Client {
  return {
    async call(method) {
      if (method === 'append') return { ok: true }
      if (method === 'describe') return { methods: ['append', 'load'] }
      return null
    },
    async *stream() {
      // 无流式事件
    },
    close() {
      // 无需清理
    },
  }
}

function fakeEvents(): Client {
  return {
    async call() {
      return { ok: true }
    },
    async *stream() {
      // 无流式事件
    },
    close() {
      // 无需清理
    },
  }
}

function fakeTools(): Client {
  return {
    async call(method) {
      if (method === 'list') {
        return [
          { name: 'read', kind: 'read', description: '读取', parameters: { type: 'object', properties: {} } },
          { name: 'write', kind: 'edit', description: '写入', parameters: { type: 'object', properties: {} } },
        ]
      }
      throw new Error(`不应调用工具方法 ${method}。下一步：检查模式工具过滤`)
    },
    async *stream() {
      // 无流式事件
    },
    close() {
      // 无需清理
    },
  }
}

test('loop: chat 模式不暴露工具、不使用项目记忆并使用模式提示词', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-loop-mode-'))
  const previous = process.cwd()
  fs.writeFileSync(path.join(dir, 'XATION.md'), 'SECRET_PROJECT_MEMORY', 'utf8')
  process.chdir(dir)

  let seenRequest: ModelRequest | undefined
  const model: Client = {
    async call(method) {
      if (method === 'describe') return { model: 'fake-chat', contextWindow: 128_000 }
      return null
    },
    async *stream(_method, payload) {
      seenRequest = payload as ModelRequest
      yield { type: 'text', text: '嗨！' }
      yield { type: 'done', reason: 'stop' }
    },
    close() {
      // 无需清理
    },
  }

  const chatProfile: ModeProfile = {
    name: 'chat',
    label: 'Chat',
    description: '纯聊天',
    systemPrompt: '你是纯聊天模式助手（{{model}}）',
    tools: 'none',
    policy: 'deny',
    memory: false,
    isPlan: false,
    source: 'builtin',
  }

  const modeClient: Client = {
    async call(method) {
      if (method === 'current') return chatProfile
      return null
    },
    async *stream() {
      // 无流式事件
    },
    close() {
      // 无需清理
    },
  }

  const policy: Client = {
    async call() {
      return { decision: 'deny', reason: '禁止' }
    },
    async *stream() {
      // 无流式事件
    },
    close() {
      // 无需清理
    },
  }

  try {
    const loop = createTurn(model, fakeTools(), policy, fakeSession(), fakeEvents(), modeClient)
    const chunks: string[] = []
    for await (const event of loop.turn({ text: '你好' }, { signal: new AbortController().signal })) {
      const record = event as { type?: string; text?: string }
      if (record.type === 'text' && record.text !== undefined) chunks.push(record.text)
    }

    assert.equal(chunks.join(''), '嗨！')
    assert.ok(seenRequest !== undefined)
    assert.deepEqual(seenRequest.tools, [])
    const system = seenRequest.messages.find((message) => message.role === 'system')?.content ?? ''
    assert.match(system, /纯聊天模式助手（fake-chat）/)
    assert.doesNotMatch(system, /SECRET_PROJECT_MEMORY/)
  } finally {
    process.chdir(previous)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('loop: 只读模式只向模型暴露 read 类工具', async () => {
  let seenRequest: ModelRequest | undefined
  const model: Client = {
    async call(method) {
      if (method === 'describe') return { model: 'fake-plan', contextWindow: 128_000 }
      return null
    },
    async *stream(_method, payload) {
      seenRequest = payload as ModelRequest
      yield { type: 'text', text: '方案已准备好' }
      yield { type: 'done', reason: 'stop' }
    },
    close() {
      // 无需清理
    },
  }

  const readOnlyProfile: ModeProfile = {
    name: 'review',
    label: 'Review',
    description: '只读审查',
    systemPrompt: '你是审查助手',
    tools: 'read',
    policy: 'plan',
    memory: true,
    isPlan: false,
    source: 'user',
  }

  const modeClient: Client = {
    async call(method) {
      if (method === 'current') return readOnlyProfile
      return null
    },
    async *stream() {
      // 无流式事件
    },
    close() {
      // 无需清理
    },
  }

  const policy: Client = {
    async call() {
      return { decision: 'deny', reason: '只读' }
    },
    async *stream() {
      // 无流式事件
    },
    close() {
      // 无需清理
    },
  }

  const loop = createTurn(model, fakeTools(), policy, fakeSession(), fakeEvents(), modeClient)
  for await (const _event of loop.turn({ text: '审查一下' }, { signal: new AbortController().signal })) {
    // 消费全部事件
  }

  const toolNames = (seenRequest?.tools ?? []).map((tool) => tool.name)
  assert.ok(toolNames.includes('read'))
  assert.equal(toolNames.includes('write'), false)
})
