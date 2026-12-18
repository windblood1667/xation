import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalogIds, discoverModels, providerGroups, readProviders, saveProvider } from '../providers.ts'
import { persistRevision, reviseProvider } from '../providers.ts'

const provider = { name: 'demo', baseUrl: 'https://example.test/v1', apiKey: 'fake', models: [] }

test('编辑提供商：改名、换地址及密钥后旧模型和活动连接一起迁移，重启无重复', () => {
  const original = { ...provider, models: ['saved', 'discovered'] }
  const other = { ...provider, name: 'backup' }
  const active = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'saved', protocol: 'responses', verified: true } as const
  const profiles = [active, { ...active, provider: 'backup' }]
  const updated = { ...provider, name: 'new', baseUrl: 'https://new.test', apiKey: 'changed' }
  const result = reviseProvider([original, other], profiles, active, original, updated)
  assert.ok(result)
  const groups = providerGroups(result.profiles, readProviders(JSON.stringify(result.providers)))
  assert.deepEqual(groups.map(group => group.name).sort(), ['backup', 'new'])
  assert.deepEqual(groups.find(group => group.name === 'new')?.profiles.map(item => item.model), ['saved', 'discovered'])
  assert.deepEqual(result.active, { ...active, provider: 'new', baseUrl: updated.baseUrl, apiKey: 'changed', verified: false })
  assert.deepEqual(result.profiles[1], profiles[1])
  assert.equal(reviseProvider([original, other], profiles, active, original, other), null)
})

test('编辑旧版仅保存模型的提供商，不改无关活动连接，原地址不再出现', () => {
  const old = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'old', protocol: 'auto', verified: true } as const
  const current = { ...old, provider: 'elsewhere' }
  const result = reviseProvider([], [old], current, provider, { ...provider, name: 'renamed' })
  assert.ok(result)
  assert.equal(result.active, current)
  assert.deepEqual(providerGroups(result.profiles, result.providers).map(item => item.name), ['renamed'])
  assert.equal(reviseProvider([], [old], current, provider, { ...provider, name: 'elsewhere' }), null)
})

test('编辑提供商：中途写入失败时恢复原目录、已保存模型和活动连接', async () => {
  const active = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'old', model: 'fast', protocol: 'auto', verified: true } as const
  const revision = reviseProvider([provider], [active], active, provider, { ...provider, name: 'renamed', apiKey: 'new' })
  assert.ok(revision)
  const before = { 'model.providers': 'old catalog', 'model.profiles': 'old profiles', 'model.provider': 'demo', 'model.baseUrl': provider.baseUrl }
  const data = new Map(Object.entries(before))
  await assert.rejects(persistRevision({ async call(method, payload) {
    if (method === 'all') return Object.fromEntries(data)
    assert.ok(payload && typeof payload === 'object' && 'key' in payload && 'value' in payload)
    if (payload.key === 'model.apiKey') throw new Error('read only')
    data.set(String(payload.key), String(payload.value))
    return true
  } }, revision, active, new AbortController().signal), /read only/)
  assert.deepEqual(Object.fromEntries(data), before)
})

test('provider: 空列表可以保存，重启时合并旧连接但不更改当前模型', () => {
  const saved = readProviders(JSON.stringify(saveProvider([], provider)))
  assert.deepEqual(saved, [provider])
  assert.deepEqual(providerGroups([], saved)[0]?.profiles, [])
  const original = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'old', model: 'a', protocol: 'auto', verified: true } as const
  const groups = providerGroups([original], saveProvider(saved, { ...provider, models: ['a', 'b'] }))
  assert.equal(groups.length, 1)
  assert.deepEqual(groups[0]?.profiles.map(profile => profile.model), ['a', 'b'])
  assert.equal(groups[0]?.profiles[0]?.apiKey, 'fake')
  assert.equal(original.apiKey, 'old')
  assert.deepEqual(saveProvider(saved, { ...provider, apiKey: 'changed' }).map(item => item.apiKey), ['changed'])
})

test('provider: 目录去重并拒绝非法模型名', () => {
  assert.deepEqual(catalogIds({ data: [{ id: ' a ' }, { id: 'a' }, { id: 'x\ty' }] }), ['a'])
  assert.deepEqual(catalogIds({ models: [{ id: 'm1' }, { name: 'm2' }] }), ['m1', 'm2'])
  assert.deepEqual(catalogIds(['p', 'q', null, { id: 'x'.repeat(500) }]), ['p', 'q'])
  assert.deepEqual(catalogIds(null), [])
})

test('provider: 从填写的地址拉取目录，禁止重定向和过期请求', async (context) => {
  const mock = context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://example.test/v1/models')
    assert.equal(init.redirect, 'error')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fake')
    return Response.json({ data: [{ id: 'a' }] })
  })
  const controller = new AbortController()
  assert.deepEqual(await discoverModels(provider.baseUrl + '/', 'fake', controller.signal), ['a'])
  controller.abort()
  await assert.rejects(discoverModels(provider.baseUrl, 'fake', controller.signal), { name: 'AbortError' })
  assert.equal(mock.mock.callCount(), 1)
})

test('provider: 网络失败、无效数据、超时均允许继续保存', async (context) => {
  const mock = context.mock.method(globalThis, 'fetch', async () => new Response('not json'))
  for (const reply of [new Response('bad'), Response.json({ data: 1 }), new Response('', { status: 403 }), new DOMException('timeout', 'TimeoutError')]) {
    mock.mock.mockImplementation(async () => {
      if (reply instanceof Error) throw reply
      return reply
    })
    const models = await discoverModels(provider.baseUrl, '', new AbortController().signal)
    assert.deepEqual(saveProvider([], { ...provider, models }), [provider])
  }
})

test('provider: 无效地址不提交密钥，取消后忽略已经返回的目录', async context => {
  const controller = new AbortController()
  const mock = context.mock.method(globalThis, 'fetch', async () => {
    controller.abort()
    return Response.json([{ id: 'late' }])
  })
  for (const address of ['file:///local', 'https://user:pass@host', 'https://host/?q=2', 'https://host/#frag']) {
    assert.deepEqual(await discoverModels(address, 'fake', controller.signal), [])
  }
  assert.equal(mock.mock.callCount(), 0)
  await assert.rejects(discoverModels(provider.baseUrl, 'fake', controller.signal), { name: 'AbortError' })
})
