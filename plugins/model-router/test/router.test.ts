import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Binding } from '../../../sdk/src/index.ts'
import type { ModelChunk } from '../contracts/chat-model/types.ts'
import { resolveRequestTarget } from '../profiles.ts'
import { createModelBackendRegistry } from '../registry.ts'
import { createModelRouter } from '../router.ts'
import type { ModelBackend } from '../types.ts'

function fakeBinding(id: string): Binding {
  return { address: `unix:///tmp/${id}.sock`, token: `tok-${id}` }
}

function makeBackend(
  name: string,
  owner: string,
  protocols: readonly string[],
  reply: string,
  extra?: Partial<Pick<ModelBackend, 'discover' | 'stream' | 'describe'>>,
): ModelBackend {
  return {
    name,
    owner,
    protocols,
    async *stream(_request, options) {
      if (options.signal.aborted) {
        yield { type: 'done', reason: 'aborted' }
        return
      }
      yield { type: 'text', text: reply }
      yield { type: 'usage', inputTokens: 1, outputTokens: 1, contextWindow: 8192 }
      yield { type: 'done', reason: 'stop' }
    },
    async describe() {
      return { model: `${name}-model`, contextWindow: 8192, efforts: ['low', 'high'] }
    },
    ...extra,
  }
}

async function attachOne(
  registry: ReturnType<typeof createModelBackendRegistry>,
  payload: Record<string, unknown>,
  controller: AbortController,
) {
  const iterator = registry.attach(payload, controller.signal)[Symbol.asyncIterator]()
  const first = await iterator.next()
  assert.deepEqual(first.value, { registered: true, name: payload['name'] })
  const finished = (async () => {
    while (!(await iterator.next()).done) {
      // 等待取消断开
    }
  })()
  return {
    async close() {
      controller.abort()
      await finished
    },
  }
}

async function collectText(stream: AsyncIterable<ModelChunk>): Promise<string> {
  let out = ''
  for await (const chunk of stream) {
    if (chunk.type === 'text') out += chunk.text
  }
  return out
}

test('model-router: 开放登记按名称排序并汇总去重协议（auto 居首）', async () => {
  const map = new Map<string, ModelBackend>()
  const registry = createModelBackendRegistry((name, owner, protocols) => {
    const backend = makeBackend(name, owner, protocols, `from-${name}`)
    map.set(name, backend)
    return { backend, close() {} }
  })
  const router = createModelRouter(() => registry.backends())

  const c1 = new AbortController()
  const c2 = new AbortController()
  const c3 = new AbortController()
  const a1 = await attachOne(
    registry,
    { name: 'echo', owner: 'echo-owner', protocols: ['echo'], binding: fakeBinding('echo') },
    c1,
  )
  const a2 = await attachOne(
    registry,
    { name: 'anthropic', owner: 'anthropic-owner', protocols: ['anthropic'], binding: fakeBinding('anthropic') },
    c2,
  )
  const a3 = await attachOne(
    registry,
    {
      name: 'openai',
      owner: 'openai-owner',
      protocols: ['auto', 'chat-completions', 'responses', 'chat'],
      binding: fakeBinding('openai'),
    },
    c3,
  )

  const listed = router.backends()
  assert.deepEqual(
    listed.backends.map((item) => item.name),
    ['anthropic', 'echo', 'openai'],
  )
  assert.deepEqual(listed.protocols, ['auto', 'anthropic', 'chat-completions', 'echo', 'responses'])

  await a1.close()
  await a2.close()
  await a3.close()
  assert.deepEqual(router.backends().backends, [])
})

test('model-router: 按协议与别名路由到对应后端（含第三方自定义协议）', async () => {
  const registry = createModelBackendRegistry((name, owner, protocols) => ({
    backend: makeBackend(name, owner, protocols, `reply:${name}`),
    close() {},
  }))
  const router = createModelRouter(() => registry.backends())
  const controllers = [new AbortController(), new AbortController(), new AbortController(), new AbortController()]
  const handles = await Promise.all([
    attachOne(registry, { name: 'openai', owner: 'o1', protocols: ['auto', 'chat-completions', 'responses'], binding: fakeBinding('1') }, controllers[0]!),
    attachOne(registry, { name: 'anthropic', owner: 'o2', protocols: ['anthropic'], binding: fakeBinding('2') }, controllers[1]!),
    attachOne(registry, { name: 'echo', owner: 'o3', protocols: ['echo'], binding: fakeBinding('3') }, controllers[2]!),
    attachOne(registry, { name: 'custom', owner: 'o4', protocols: ['my-proto'], binding: fakeBinding('4') }, controllers[3]!),
  ])

  const req = { messages: [{ role: 'user' as const, content: 'hi' }] }
  const signal = new AbortController().signal
  assert.equal(await collectText(router.stream(req, { signal, protocol: 'auto' })), 'reply:openai')
  assert.equal(await collectText(router.stream(req, { signal, protocol: 'chat' })), 'reply:openai')
  assert.equal(await collectText(router.stream(req, { signal, protocol: 'response' })), 'reply:openai')
  assert.equal(await collectText(router.stream(req, { signal, protocol: 'anthropic' })), 'reply:anthropic')
  assert.equal(await collectText(router.stream(req, { signal, protocol: 'echo' })), 'reply:echo')
  assert.equal(await collectText(router.stream(req, { signal, protocol: 'my-proto' })), 'reply:custom')

  for (const handle of handles) await handle.close()
})

test('model-router: 单后端在未指定或 auto 协议下自动回退该后端', async () => {
  const registry = createModelBackendRegistry((name, owner, protocols) => ({
    backend: makeBackend(name, owner, protocols, `only:${name}`),
    close() {},
  }))
  const router = createModelRouter(() => registry.backends())
  const c1 = new AbortController()
  const handle = await attachOne(
    registry,
    { name: 'anthropic', owner: 'o-anth', protocols: ['anthropic'], binding: fakeBinding('a') },
    c1,
  )

  const req = { messages: [{ role: 'user' as const, content: 'hi' }] }
  const signal = new AbortController().signal
  assert.equal(await collectText(router.stream(req, { signal })), 'only:anthropic')
  assert.equal(await collectText(router.stream(req, { signal, protocol: 'auto' })), 'only:anthropic')
  await handle.close()
})

test('model-router: 无后端或未知协议报可读错误（含可用协议）', async () => {
  const registry = createModelBackendRegistry((name, owner, protocols) => ({
    backend: makeBackend(name, owner, protocols, `ok:${name}`),
    close() {},
  }))
  const router = createModelRouter(() => registry.backends())
  const req = { messages: [{ role: 'user' as const, content: 'hi' }] }
  const signal = new AbortController().signal

  await assert.rejects(
    async () => {
      for await (const _chunk of router.stream(req, { signal })) {
        // 期望抛错
      }
    },
    /没有可用的模型后端/,
  )

  const c1 = new AbortController()
  const handle = await attachOne(
    registry,
    { name: 'echo', owner: 'o-echo', protocols: ['echo'], binding: fakeBinding('e') },
    c1,
  )
  await assert.rejects(
    async () => {
      for await (const _chunk of router.stream(req, { signal, protocol: 'unknown-x' })) {
        // 期望抛错
      }
    },
    /unknown-x.*echo/,
  )
  await handle.close()
})

test('model-router: 异主重名被拒；同主热重载替换旧项且旧流退出不误删新项', async () => {
  const closed: string[] = []
  let serial = 0
  const registry = createModelBackendRegistry((name, owner, protocols) => {
    const id = ++serial
    return {
      backend: makeBackend(name, owner, protocols, `v${id}`),
      close: () => closed.push(`${name}#${id}`),
    }
  })
  const router = createModelRouter(() => registry.backends())

  const c1 = new AbortController()
  const h1 = await attachOne(
    registry,
    { name: 'alpha', owner: 'owner-a', protocols: ['alpha'], binding: fakeBinding('1') },
    c1,
  )

  await assert.rejects(
    async () => {
      const iter = registry.attach(
        { name: 'alpha', owner: 'owner-b', protocols: ['alpha'], binding: fakeBinding('2') },
        new AbortController().signal,
      )
      await iter[Symbol.asyncIterator]().next()
    },
    /owner-a/,
  )

  const c2 = new AbortController()
  const h2 = await attachOne(
    registry,
    { name: 'alpha', owner: 'owner-a', protocols: ['alpha'], binding: fakeBinding('3') },
    c2,
  )
  assert.deepEqual(closed, ['alpha#1'])

  await h1.close()
  assert.equal(router.backends().backends.length, 1)
  assert.equal(
    await collectText(
      router.stream({ messages: [{ role: 'user', content: 'hi' }] }, { signal: new AbortController().signal, protocol: 'alpha' }),
    ),
    'v2',
  )

  await h2.close()
  assert.equal(router.backends().backends.length, 0)
  assert.deepEqual(closed, ['alpha#1', 'alpha#2'])
})

test('model-router: describe 与 discover 正确路由，缺失 discover 回退 supported:false', async () => {
  const registry = createModelBackendRegistry((name, owner, protocols) => {
    if (name === 'with-discover') {
      return {
        backend: makeBackend(name, owner, protocols, 'd', {
          discover: async (input) => [`${input.baseUrl}:m1`],
        }),
        close() {},
      }
    }
    if (name === 'missing-method') {
      return {
        backend: makeBackend(name, owner, protocols, 'm', {
          discover: async () => {
            throw new Error('peer → discover：没有这个方法')
          },
        }),
        close() {},
      }
    }
    return { backend: makeBackend(name, owner, protocols, 'n'), close() {} }
  })
  const router = createModelRouter(() => registry.backends())
  const c1 = new AbortController()
  const c2 = new AbortController()
  const c3 = new AbortController()
  const h1 = await attachOne(registry, { name: 'with-discover', owner: 'o1', protocols: ['p1'], binding: fakeBinding('1') }, c1)
  const h2 = await attachOne(registry, { name: 'missing-method', owner: 'o2', protocols: ['p2'], binding: fakeBinding('2') }, c2)
  const h3 = await attachOne(registry, { name: 'no-discover', owner: 'o3', protocols: ['p3'], binding: fakeBinding('3') }, c3)

  assert.deepEqual(await router.describe({ protocol: 'p1' }), {
    model: 'with-discover-model',
    contextWindow: 8192,
    efforts: ['low', 'high'],
  })
  assert.deepEqual(
    await router.discover({ baseUrl: 'https://x.test/v1', apiKey: 'k', protocol: 'p1' }, new AbortController().signal),
    { supported: true, models: ['https://x.test/v1:m1'] },
  )
  assert.deepEqual(
    await router.discover({ baseUrl: 'https://x.test/v1', apiKey: 'k', protocol: 'p2' }, new AbortController().signal),
    { supported: false, models: [] },
  )
  assert.deepEqual(
    await router.discover({ baseUrl: 'https://x.test/v1', apiKey: 'k', protocol: 'p3' }, new AbortController().signal),
    { supported: false, models: [] },
  )

  await h1.close()
  await h2.close()
  await h3.close()
})

test('model-router: 取消信号中断流时以 done:aborted 收尾且不抛错', async () => {
  const controller = new AbortController()
  const registry = createModelBackendRegistry((name, owner, protocols) => ({
    backend: makeBackend(name, owner, protocols, 'ignored', {
      async *stream(_req, opts) {
        yield { type: 'text', text: 'partial' }
        controller.abort()
        if (opts.signal.aborted) {
          throw new DOMException('已取消', 'AbortError')
        }
      },
    }),
    close() {},
  }))
  const router = createModelRouter(() => registry.backends())
  const attachCtrl = new AbortController()
  const handle = await attachOne(
    registry,
    { name: 'slow', owner: 'o-slow', protocols: ['slow'], binding: fakeBinding('s') },
    attachCtrl,
  )

  const chunks: ModelChunk[] = []
  for await (const chunk of router.stream(
    { messages: [{ role: 'user', content: 'hi' }] },
    { signal: controller.signal, protocol: 'slow' },
  )) {
    chunks.push(chunk)
  }
  assert.deepEqual(chunks.at(-1), { type: 'done', reason: 'aborted' })
  await handle.close()
})

test('model-router: 未指定协议或 auto 时优先选择声明 auto 的后端，不按字母序误选', async () => {
  const registry = createModelBackendRegistry((name, owner, protocols) => ({
    backend: makeBackend(name, owner, protocols, name),
    close() {},
  }))
  const router = createModelRouter(() => registry.backends())
  const c1 = new AbortController()
  const c2 = new AbortController()
  const h1 = await attachOne(
    registry,
    { name: 'anthropic', owner: 'm-a', protocols: ['anthropic'], binding: fakeBinding('1') },
    c1,
  )
  const h2 = await attachOne(
    registry,
    { name: 'openai', owner: 'm-o', protocols: ['auto', 'chat-completions', 'responses'], binding: fakeBinding('2') },
    c2,
  )

  assert.equal(
    await collectText(
      router.stream({ messages: [{ role: 'user', content: 'hi' }] }, { signal: new AbortController().signal }),
    ),
    'openai',
  )
  assert.equal(
    await collectText(
      router.stream({ messages: [{ role: 'user', content: 'hi' }] }, { signal: new AbortController().signal, protocol: 'auto' }),
    ),
    'openai',
  )
  assert.equal(
    await collectText(
      router.stream({ messages: [{ role: 'user', content: 'hi' }] }, { signal: new AbortController().signal, protocol: 'anthropic' }),
    ),
    'anthropic',
  )

  await h1.close()
  await h2.close()
})

test('model-router: provider/model 按已保存档案路由，未保存的斜杠模型名原样透传', () => {
  const stored = {
    'model.profiles': JSON.stringify([
      {
        provider: 'ClaudeWork',
        baseUrl: 'https://anth.example/v1',
        apiKey: 'sk-anth',
        model: 'claude-sonnet-4-5',
        protocol: 'anthropic',
        contextWindow: 200000,
      },
    ]),
    'model.providers': JSON.stringify([
      {
        name: 'LocalOai',
        baseUrl: 'http://127.0.0.1:8080/v1',
        apiKey: 'local',
        protocol: 'chat-completions',
      },
    ]),
  }

  const exact = resolveRequestTarget(
    { messages: [{ role: 'user', content: 'hi' }], model: 'claudework/claude-sonnet-4-5' },
    stored,
  )
  assert.equal(exact.protocol, 'anthropic')
  assert.equal(exact.request.model, 'claude-sonnet-4-5')
  assert.deepEqual(exact.request.connection, {
    provider: 'ClaudeWork',
    baseUrl: 'https://anth.example/v1',
    apiKey: 'sk-anth',
    protocol: 'anthropic',
    contextWindow: 200000,
  })

  const byProvider = resolveRequestTarget(
    { messages: [{ role: 'user', content: 'hi' }], model: 'LocalOai/qwen-coder' },
    stored,
  )
  assert.equal(byProvider.protocol, 'chat-completions')
  assert.equal(byProvider.request.model, 'qwen-coder')
  assert.equal(byProvider.request.connection?.baseUrl, 'http://127.0.0.1:8080/v1')

  const openRouterId = resolveRequestTarget(
    { messages: [{ role: 'user', content: 'hi' }], model: 'openai/gpt-4o' },
    stored,
  )
  assert.equal(openRouterId.protocol, undefined)
  assert.equal(openRouterId.request.model, 'openai/gpt-4o')
  assert.equal(openRouterId.request.connection, undefined)

  const activeOnly = resolveRequestTarget(
    { messages: [{ role: 'user', content: 'hi' }], model: 'solo/fast-model' },
    {
      'model.provider': 'Solo',
      'model.baseUrl': 'http://127.0.0.1:11434/v1',
      'model.apiKey': 'sk-solo',
      'model.protocol': 'chat-completions',
      'model.contextWindow': '64000',
    },
  )
  assert.equal(activeOnly.protocol, 'chat-completions')
  assert.equal(activeOnly.request.model, 'fast-model')
  assert.deepEqual(activeOnly.request.connection, {
    provider: 'Solo',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: 'sk-solo',
    protocol: 'chat-completions',
    contextWindow: 64000,
  })
})

