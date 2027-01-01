import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Client } from '../../../sdk/src/index.ts'
import { createReviewer } from '../review.ts'

function settings(values: Record<string, string>): Client {
  return {
    async call(method: string, payload?: unknown) {
      if (method === 'all') return values
      if (method === 'get') return values[String((payload as { key?: unknown }).key ?? '')] ?? null
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function model(answer: string): Client {
  return {
    async call() {
      throw new Error('not used')
    },
    stream() {
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: 'text', text: answer }
          yield { type: 'done', reason: 'stop' }
        },
      }
    },
    close() {},
  }
}

test('auto approver: current 使用当前模型并解析结论', async () => {
  const reviewer = createReviewer(settings({ 'approver.provider': 'current' }), model('deny'))
  assert.equal((await reviewer('write', 'edit', {})).decision, 'deny')
})

test('auto approver: current 收到命令、用户上下文并保留审查理由', async () => {
  let prompt = ''
  const current: Client = {
    async call() {
      throw new Error('not used')
    },
    stream(_method: string, payload?: unknown) {
      const request = payload as { messages?: Array<{ content?: string }> }
      prompt = request.messages?.[0]?.content ?? ''
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: 'text', text: 'allow：仅修改当前工作区' }
          yield { type: 'done', reason: 'stop' }
        },
      }
    },
    close() {},
  }

  const reviewer = createReviewer(settings({ 'approver.provider': 'current' }), current)
  const verdict = await reviewer(
    'run',
    'execute',
    { command: 'npm', args: ['test'] },
    '用户要求运行测试',
  )

  assert.equal(verdict.decision, 'allow')
  assert.equal(verdict.reason, '仅修改当前工作区')
  assert.match(prompt, /npm/)
  assert.match(prompt, /用户要求运行测试/)
})

test('auto approver: 回答不明确或出错时转人工确认', async () => {
  const unclear = createReviewer(settings({ 'approver.provider': 'current' }), model('再看看'))
  assert.equal((await unclear('run', 'execute', { command: 'pwd' })).decision, 'ask')

  const broken: Client = {
    async call() {
      throw new Error('not used')
    },
    stream() {
      return {
        async *[Symbol.asyncIterator]() {
          throw new Error('provider offline')
        },
      }
    },
    close() {},
  }
  const failed = createReviewer(settings({ 'approver.provider': 'current' }), broken)
  assert.equal((await failed('run', 'execute', { command: 'pwd' })).decision, 'ask')
})

test('auto approver: allow-all 与 ask 两种直通配置', async () => {
  const allow = createReviewer(settings({ 'approver.provider': 'allow-all' }), model('deny'))
  const ask = createReviewer(settings({ 'approver.provider': 'ask' }), model('allow'))
  assert.equal((await allow('run', 'execute', {})).decision, 'allow')
  assert.equal((await ask('run', 'execute', {})).decision, 'ask')
})

test('auto approver: 环境变量覆盖设置文件', async () => {
  const reviewer = createReviewer(settings({ 'approver.provider': 'current' }), model('deny'))
  const previous = process.env['XATION_AUTO_PROVIDER']

  try {
    process.env['XATION_AUTO_PROVIDER'] = 'allow-all'
    assert.equal((await reviewer('run', 'execute', {})).decision, 'allow')
    process.env['XATION_AUTO_PROVIDER'] = 'ask'
    assert.equal((await reviewer('run', 'execute', {})).decision, 'ask')
  } finally {
    if (previous === undefined) delete process.env['XATION_AUTO_PROVIDER']
    else process.env['XATION_AUTO_PROVIDER'] = previous
  }
})

test('auto approver: endpoint 用 OpenAI 兼容接口', async () => {
  const reviewer = createReviewer(
    settings({
      'approver.provider': 'endpoint',
      'approver.baseUrl': 'http://example.test/v1',
      'approver.model': 'm',
    }),
    model('ask'),
    async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'allow' } }] }),
        { status: 200 },
      ),
  )

  assert.equal((await reviewer('write', 'edit', {})).decision, 'allow')
})

test('auto approver: 已保存的 provider/model 走 model-router', async () => {
  let seenModel: string | undefined
  const router: Client = {
    async call() {
      throw new Error('not used')
    },
    stream(_method: string, payload?: unknown) {
      seenModel = (payload as { model?: string } | undefined)?.model
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: 'text', text: 'allow：安全只读操作' }
          yield { type: 'done', reason: 'stop' }
        },
      }
    },
    close() {},
  }
  const reviewer = createReviewer(
    settings({ 'approver.provider': 'anthropic/claude-haiku-4-5' }),
    router,
  )
  const verdict = await reviewer('read', 'read', { path: 'README.md' })
  assert.equal(verdict.decision, 'allow')
  assert.equal(seenModel, 'anthropic/claude-haiku-4-5')
})
