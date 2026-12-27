import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { Client } from '../../../sdk/src/index.ts'
import { createTurn } from '../loop.ts'

type Call = { readonly method: string; readonly payload: unknown }

function model(): Client {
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

function tools(): Client {
  return {
    async call(method) {
      return method === 'list' ? [] : null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function policy(): Client {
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

function events(): Client {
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

function session(): Client & { readonly calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    async call(method, payload) {
      calls.push({ method, payload })
      if (method === 'describe') {
        return {
          methods: [
            'append',
            'load',
            'latest',
            'list',
            'create',
            'backends',
            'storageOf',
            'convert',
          ],
        }
      }
      if (method === 'create') return { id: 's-tree-1', storage: 'tree' }
      if (method === 'backends') return { available: ['jsonl', 'tree'], default: 'jsonl' }
      if (method === 'storageOf') return { storage: 'tree' }
      if (method === 'convert') {
        return {
          sessionId: 's-tree-1',
          from: 'jsonl',
          to: 'tree',
          records: 2,
          converted: true,
        }
      }
      if (method === 'list') return [{ id: 'a', storage: 'tree' }]
      if (method === 'load') {
        return { id: 'a', records: [{ role: 'user', content: '一', at: 1 }] }
      }
      if (method === 'append') return { seq: 0 }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
}

function loopOf(sessionClient: Client) {
  return createTurn(model(), tools(), policy(), sessionClient, events())
}

test('clear：传入存储时转给会话路由', async () => {
  const client = session()
  const loop = loopOf(client)

  assert.deepEqual(loop.sessionExists(), { exists: false })
  const result = await loop.clear({ storage: 'tree' })
  assert.equal(result.id, 's-tree-1')
  assert.deepEqual(loop.sessionExists(), { exists: true })
  assert.deepEqual(
    client.calls.find((call) => call.method === 'create')?.payload,
    { storage: 'tree' },
  )
})

test('clear：路由不支持 create 时回退本地生成 id', async () => {
  const client: Client = {
    async call(method) {
      if (method === 'describe') return null
      if (method === 'append') return { seq: 0 }
      return null
    },
    stream() {
      throw new Error('not used')
    },
    close() {},
  }
  const loop = loopOf(client)

  const result = await loop.clear()
  assert.match(result.id, /^s-/)
  await assert.rejects(() => loop.clear({ storage: 'tree' }), /不支持指定格式/)
})

test('sessionBackends 与 convertSession 转发给路由', async () => {
  const client = session()
  const loop = loopOf(client)

  assert.deepEqual(await loop.sessionBackends(), {
    available: ['jsonl', 'tree'],
    default: 'jsonl',
  })
  assert.deepEqual(await loop.convertSession({ sessionId: 's-tree-1', storage: 'tree' }), {
    sessionId: 's-tree-1',
    from: 'jsonl',
    to: 'tree',
    records: 2,
    converted: true,
  })
})

test('sessions 带存储类型，sessionStorage 返回当前会话存储', async () => {
  const client = session()
  const loop = loopOf(client)

  assert.deepEqual(await loop.sessions(), [
    { id: 'a', turns: 1, messages: 1, at: 1, preview: '一', storage: 'tree' },
  ])
  assert.deepEqual(await loop.sessionStorage(), { storage: 'tree' })
})

test('sessionStatus：未开始会话不创建，之后返回 id、条数和存储', async () => {
  const loop = loopOf(session())

  assert.deepEqual(await loop.sessionStatus(), {
    exists: false,
    id: null,
    turns: 0,
    messages: 0,
    tokens: 0,
    storage: null,
  })

  await loop.clear({ storage: 'tree' })
  assert.deepEqual(await loop.sessionStatus(), {
    exists: true,
    id: 's-tree-1',
    turns: 0,
    messages: 0,
    tokens: 0,
    storage: 'tree',
  })
})

test('setWorkspace：切换进程目录和环境变量', () => {  const loop = loopOf(session())
  const previous = process.cwd()
  const previousEnv = process.env['XATION_WORKSPACE']
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-workspace-'))

  try {
    const result = loop.setWorkspace({ path: dir })
    assert.equal(result.workspace, path.resolve(dir))
    assert.equal(process.cwd(), fs.realpathSync(dir))
    assert.equal(process.env['XATION_WORKSPACE'], path.resolve(dir))

    assert.throws(
      () => loop.setWorkspace({ path: path.join(dir, 'missing') }),
      /工作目录不存在/,
    )
  } finally {
    process.chdir(previous)
    if (previousEnv === undefined) delete process.env['XATION_WORKSPACE']
    else process.env['XATION_WORKSPACE'] = previousEnv
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
