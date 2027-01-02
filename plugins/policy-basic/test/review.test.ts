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

test('auto approver: 回答不明确或出错时拒绝，不再要求人工确认', async () => {
  const unclear = createReviewer(settings({ 'approver.provider': 'current' }), model('再看看'))
  assert.equal((await unclear('run', 'execute', { command: 'pwd' })).decision, 'deny')

  const confirm = createReviewer(settings({ 'approver.provider': 'current' }), model('ask'))
  assert.equal((await confirm('run', 'execute', { command: 'pwd' })).decision, 'deny')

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
  assert.equal((await failed('run', 'execute', { command: 'pwd' })).decision, 'deny')
})

test('auto approver: allow-all 直通放行，旧 ask 配置不再要求确认', async () => {
  const allow = createReviewer(settings({ 'approver.provider': 'allow-all' }), model('deny'))
  const legacyAsk = createReviewer(settings({ 'approver.provider': 'ask' }), model('allow'))
  assert.equal((await allow('run', 'execute', {})).decision, 'allow')
  assert.equal((await legacyAsk('run', 'execute', {})).decision, 'deny')
})

test('auto approver: 环境变量覆盖设置文件', async () => {
  const reviewer = createReviewer(settings({ 'approver.provider': 'current' }), model('deny'))
  const previous = process.env['XATION_AUTO_PROVIDER']

  try {
    process.env['XATION_AUTO_PROVIDER'] = 'allow-all'
    assert.equal((await reviewer('run', 'execute', {})).decision, 'allow')
    process.env['XATION_AUTO_PROVIDER'] = 'ask'
    assert.equal((await reviewer('run', 'execute', {})).decision, 'deny')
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

test('auto approver: 已保存提供商名结合 approver.model 或目录回退走 model-router', async () => {
  const seen: Array<string | undefined> = []
  const router: Client = {
    async call() {
      throw new Error('not used')
    },
    stream(_method: string, payload?: unknown) {
      seen.push((payload as { model?: string } | undefined)?.model)
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: 'text', text: 'allow：安全只读操作' }
          yield { type: 'done', reason: 'stop' }
        },
      }
    },
    close() {},
  }

  const explicit = createReviewer(
    settings({
      'approver.provider': 'Anthropic',
      'approver.model': 'claude-haiku-4-5',
      'model.providers': JSON.stringify([
        { name: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', models: ['claude-sonnet-4-5'] },
      ]),
    }),
    router,
  )
  assert.equal((await explicit('read', 'read', { path: 'README.md' })).decision, 'allow')
  assert.equal(seen[0], 'Anthropic/claude-haiku-4-5')

  const catalog = createReviewer(
    settings({
      'approver.provider': 'openai',
      'model.providers': JSON.stringify([
        { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o-mini'] },
      ]),
    }),
    router,
  )
  assert.equal((await catalog('read', 'read', { path: 'README.md' })).decision, 'allow')
  assert.equal(seen[1], 'OpenAI/gpt-4o-mini')

  const incomplete = createReviewer(
    settings({
      'approver.provider': 'EmptyProvider',
      'model.providers': JSON.stringify([
        { name: 'EmptyProvider', baseUrl: 'http://127.0.0.1:9000/v1', models: [] },
      ]),
    }),
    router,
  )
  assert.equal((await incomplete('read', 'read', { path: 'README.md' })).decision, 'deny')
})
