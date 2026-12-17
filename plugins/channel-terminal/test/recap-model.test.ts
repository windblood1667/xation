import { test } from 'node:test'
import assert from 'node:assert/strict'

import { formatRecapInput, requestRecap } from '../recap-model.ts'

test('recap-model: 格式化历史记录并保留工具名', () => {
  const text = formatRecapInput([
    { role: 'user', content: '做一件事' },
    { role: 'tool', toolName: 'read', content: '文件内容' },
  ])
  assert.match(text, /user: 做一件事/)
  assert.match(text, /tool\(read\): 文件内容/)
})

test('recap-model: 调用 OpenAI 兼容端点并返回内容', async () => {
  const captured: { url?: string; body?: string; headers?: Record<string, string> } = {}
  const reply = await requestRecap(
    { baseUrl: 'http://127.0.0.1:11434/v1/', model: 'local', apiKey: '' },
    [{ role: 'user', content: '上次做到哪' }],
    {
      fetchImpl: async (url, init) => {
        captured.url = String(url)
        captured.body = String(init?.body)
        captured.headers = (init?.headers ?? {}) as Record<string, string>
        return new Response(JSON.stringify({ choices: [{ message: { content: '做到一半' } }] }), {
          status: 200,
        })
      },
    },
  )

  assert.equal(reply, '做到一半')
  assert.equal(captured.url, 'http://127.0.0.1:11434/v1/chat/completions')
  assert.equal(JSON.parse(captured.body ?? '{}').model, 'local')
  assert.equal(captured.headers?.['authorization'], undefined)
})

test('recap-model: 地址或模型缺失时给出动作', async () => {
  await assert.rejects(
    () => requestRecap({ baseUrl: '', model: '', apiKey: '' }, []),
    /\/settings/,
  )
})

test('recap-model: 非 2xx 响应变成可读错误', async () => {
  await assert.rejects(
    () =>
      requestRecap(
        { baseUrl: 'http://local/v1', model: 'm', apiKey: '' },
        [{ role: 'user', content: 'hi' }],
        {
          fetchImpl: async () => new Response('no model', { status: 404 }),
          language: 'zh-CN',
        },
      ),
    /回顾请求失败（404）/,
  )
})

test('recap-model: 英文界面返回英文错误', async () => {
  await assert.rejects(
    () =>
      requestRecap(
        { baseUrl: 'http://local/v1', model: 'm', apiKey: '' },
        [{ role: 'user', content: 'hi' }],
        {
          language: 'en',
          fetchImpl: async () => new Response('no model', { status: 404 }),
        },
      ),
    (error: Error) => /Recap request failed \(404\)/.test(error.message) && !/\p{Script=Han}/u.test(error.message),
  )
})
