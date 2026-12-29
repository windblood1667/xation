import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalogIds, deleteModelRevision, deleteProviderRevision, discoverModels, persistDeletion, providerGroups, readProviders, sameModelProfile, saveProvider } from '../providers.ts'
import { persistRevision, reviseProvider } from '../providers.ts'
import type { DeletionContext } from '../providers.ts'
import { MODEL_OVERRIDE_KEYS, modelOverrideSettings } from '../model-override.ts'
import { MODEL_PROFILES_KEY, modelProfileSettings, serializeModelProfiles } from '../model-profiles.ts'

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
  const old = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'old', protocol: 'auto' as const, verified: true } as const
  const current = { ...old, provider: 'elsewhere' }
  const result = reviseProvider([], [old], current, provider, { ...provider, name: 'renamed' })
  assert.ok(result)
  assert.equal(result.active, current)
  assert.deepEqual(providerGroups(result.profiles, result.providers).map(item => item.name), ['renamed'])
  assert.equal(reviseProvider([], [old], current, provider, { ...provider, name: 'elsewhere' }), null)
})

test('编辑提供商：中途写入失败时恢复原目录、已保存模型和活动连接', async () => {
  const active = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'old', model: 'fast', protocol: 'auto' as const, verified: true } as const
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
  const original = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'old', model: 'a', protocol: 'auto' as const, verified: true } as const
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

const emptyProfile = { provider: '', baseUrl: '', apiKey: '', model: '', protocol: 'auto' as const, verified: false } as const

test('删除提供商：连同模型和密钥一起移除，同名不同地址与其他提供商保留', () => {
  const otherAddress = { ...provider, baseUrl: 'https://other.test/v1', models: ['x'] }
  const sameBaseOtherName = { ...provider, name: 'backup', baseUrl: provider.baseUrl, models: ['b'] }
  const profiles = [
    { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto' as const, verified: true },
    { provider: 'backup', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'b', protocol: 'auto' as const, verified: false },
    { provider: 'demo', baseUrl: otherAddress.baseUrl, apiKey: 'fake', model: 'x', protocol: 'auto' as const, verified: false },
  ]
  const context: DeletionContext = {
    providers: [{ ...provider, models: ['a', 'b'] }, sameBaseOtherName, otherAddress],
    profiles,
    active: profiles[0]!,
    base: profiles[0]!,
    sessionOverride: null,
  }
  const result = deleteProviderRevision(context, provider)
  assert.equal(result.deactivated, true)
  assert.equal(result.clearOverride, false)
  assert.deepEqual(result.providers.map(item => item.name).sort(), ['backup', 'demo'])
  assert.deepEqual(result.providers.find(item => item.name === 'demo')?.baseUrl, otherAddress.baseUrl)
  assert.deepEqual(result.profiles.map(item => `${item.provider}/${item.model}`), ['backup/b', 'demo/x'])
  assert.equal(result.active.model, '')
  assert.equal(result.base.model, '')
  assert.equal(providerGroups(result.profiles, result.providers).length, 2)
  assert.deepEqual(providerGroups(result.profiles, result.providers).flatMap(group => group.profiles.map(item => item.model)).sort(), ['b', 'x'])
  assert.equal(sameModelProfile({ provider: 'DEMO', baseUrl: provider.baseUrl, model: 'a' }, profiles[0]!), true)
  assert.equal(sameModelProfile({ provider: 'demo', baseUrl: provider.baseUrl, model: 'A' }, profiles[0]!), false)
})

test('删除未使用的提供商不改当前模型', () => {
  const active = { provider: 'backup', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'b', protocol: 'auto' as const, verified: true }
  const context: DeletionContext = {
    providers: [provider, { ...provider, name: 'backup', models: ['b'] }],
    profiles: [active, { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto' as const, verified: false }],
    active,
    base: active,
    sessionOverride: null,
  }
  const result = deleteProviderRevision(context, { name: 'demo', baseUrl: provider.baseUrl })
  assert.equal(result.deactivated, false)
  assert.equal(result.active, active)
  assert.equal(result.base, active)
  assert.deepEqual(result.profiles.map(item => item.model), ['b'])
})

test('删除提供商：当前模型来自临时切换时一并清掉临时切换', () => {
  const base = { provider: 'backup', baseUrl: 'https://backup.test/v1', apiKey: 'k', model: 'c', protocol: 'auto' as const, verified: true }
  const active = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto' as const, verified: false }
  const result = deleteProviderRevision({
    providers: [provider],
    profiles: [base, active],
    active,
    base,
    sessionOverride: active,
  }, provider)
  assert.equal(result.deactivated, true)
  assert.equal(result.clearOverride, true)
  assert.equal(result.active.baseUrl, '')
  assert.equal(result.base.baseUrl, '')
})

test('删除模型：同时移除提供商目录里的模型，保留其他模型与密钥', () => {
  const saved = { ...provider, apiKey: 'keep-me', models: ['a', 'b'] }
  const a = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'old', model: 'a', protocol: 'auto' as const, verified: true }
  const b = { provider: 'backup', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'b', protocol: 'auto' as const, verified: false }
  const result = deleteModelRevision({
    providers: [saved],
    profiles: [a, b],
    active: b,
    base: b,
    sessionOverride: null,
  }, a)
  assert.equal(result.deactivated, false)
  assert.deepEqual(result.providers, [{ ...saved, models: ['b'] }])
  assert.deepEqual(result.profiles, [b])
  assert.equal(result.providers[0]?.apiKey, 'keep-me')
  const grouped = providerGroups(result.profiles, result.providers)
  assert.deepEqual(grouped.map(group => group.profiles.map(item => item.model).sort()), [['b'], ['b']])
})

test('删除当前模型会停用；删除后台活动模型只清后台选择', () => {
  const a = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto' as const, verified: true }
  const b = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'b', protocol: 'auto' as const, verified: true }
  const direct = deleteModelRevision({
    providers: [{ ...provider, models: ['a', 'b'] }],
    profiles: [a, b],
    active: a,
    base: a,
    sessionOverride: null,
  }, a)
  assert.equal(direct.deactivated, true)
  assert.equal(direct.clearOverride, false)
  assert.deepEqual(direct.active, emptyProfile)

  const baseDelete = deleteModelRevision({
    providers: [{ ...provider, models: ['a', 'b'] }],
    profiles: [a, b],
    active: b,
    base: a,
    sessionOverride: b,
  }, a)
  assert.equal(baseDelete.deactivated, false)
  assert.equal(baseDelete.clearOverride, false)
  assert.equal(baseDelete.active, b)
  assert.equal(baseDelete.base.baseUrl, '')

  const overrideDelete = deleteModelRevision({
    providers: [{ ...provider, models: ['a', 'b'] }],
    profiles: [a, b],
    active: b,
    base: a,
    sessionOverride: b,
  }, b)
  assert.equal(overrideDelete.deactivated, true)
  assert.equal(overrideDelete.clearOverride, true)
  assert.equal(overrideDelete.active.baseUrl, '')
  assert.equal(overrideDelete.base.baseUrl, '')
})

test('删除写入：写入提供商、模型与清空后的活动设置和临时切换', async () => {
  const a = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto' as const, verified: true } as const
  const b = { ...a, model: 'b' }
  const revision = deleteModelRevision({
    providers: [{ ...provider, models: ['a', 'b'] }],
    profiles: [a, b],
    active: b,
    base: a,
    sessionOverride: b,
  }, b)
  const data = new Map<string, string>([
    ['model.providers', JSON.stringify([{ ...provider, models: ['a', 'b'] }])],
    [MODEL_PROFILES_KEY, serializeModelProfiles([a, b])],
    ...modelProfileSettings(a).map(item => [item.key, item.value] as const),
    ...modelOverrideSettings(b).map(item => [item.key, item.value] as const),
    ['theme', 'dark'],
  ])
  const settings = { async call(method: string, payload: unknown) {
    if (method === 'all') return Object.fromEntries(data)
    const item = payload as { key: string; value: string }
    data.set(item.key, item.value)
    return true
  } }
  await persistDeletion(settings, revision, new AbortController().signal)
  assert.equal(data.get('model.providers'), JSON.stringify(revision.providers))
  assert.equal(data.get(MODEL_PROFILES_KEY), serializeModelProfiles(revision.profiles))
  for (const item of modelProfileSettings(revision.base)) assert.equal(data.get(item.key), item.value)
  for (const key of MODEL_OVERRIDE_KEYS) assert.equal(data.get(key), '')
  assert.equal(data.get('theme'), 'dark')
})

test('删除写入：删除未使用项且当前模型由环境固定时，不改写已保存的活动设置', async () => {
  const envActive = { provider: 'api.example', baseUrl: 'https://api.example/v1', apiKey: 'env-key', model: 'chat', protocol: 'auto', verified: false } as const
  const saved = { provider: 'Saved', baseUrl: 'https://api.example/v1', apiKey: 'saved-key', model: 'chat', protocol: 'auto', verified: true } as const
  const other = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto', verified: true } as const
  const savedProvider = { name: 'Saved', baseUrl: 'https://api.example/v1', apiKey: 'saved-key', models: ['chat'] }
  const revision = deleteModelRevision({
    providers: [{ ...provider, models: ['a'] }, savedProvider],
    profiles: [saved, other],
    active: envActive,
    base: envActive,
    sessionOverride: null,
  }, other)
  assert.equal(revision.base, envActive)
  const before = Object.fromEntries([
    ['model.providers', JSON.stringify([{ ...provider, models: ['a'] }, savedProvider])],
    [MODEL_PROFILES_KEY, serializeModelProfiles([saved, other])],
    ...modelProfileSettings(saved).map(item => [item.key, item.value] as const),
  ])
  const data = new Map(Object.entries(before))
  await persistDeletion({ async call(method: string, payload: unknown) {
    if (method === 'all') return Object.fromEntries(data)
    const item = payload as { key: string; value: string }
    data.set(item.key, item.value)
    return true
  } }, revision, new AbortController().signal)
  assert.equal(data.get('model.providers'), JSON.stringify(revision.providers))
  assert.equal(data.get(MODEL_PROFILES_KEY), serializeModelProfiles(revision.profiles))
  for (const key of ['model.provider', 'model.baseUrl', 'model.apiKey', 'model.model', 'model.protocol', 'model.verified', 'model.contextWindow']) {
    assert.equal(data.get(key), before[key])
  }
})

test('删除写入：中途失败时整体恢复提供商、模型、活动设置和临时切换', async () => {
  const a = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto' as const, verified: true } as const
  const b = { ...a, model: 'b' }
  const revision = deleteProviderRevision({
    providers: [{ ...provider, models: ['a', 'b'] }],
    profiles: [a, b],
    active: b,
    base: a,
    sessionOverride: b,
  }, provider)
  const before = Object.fromEntries([
    ['model.providers', JSON.stringify([{ ...provider, models: ['a', 'b'] }])],
    [MODEL_PROFILES_KEY, serializeModelProfiles([a, b])],
    ...modelProfileSettings(a).map(item => [item.key, item.value] as const),
    ...modelOverrideSettings(b).map(item => [item.key, item.value] as const),
    ['theme', 'dark'],
  ])
  const data = new Map(Object.entries(before))
  await assert.rejects(persistDeletion({ async call(method: string, payload: unknown) {
    if (method === 'all') return Object.fromEntries(data)
    const item = payload as { key: string; value: string }
    if (item.key === 'model.override.model') throw new Error('read only')
    data.set(item.key, item.value)
    return true
  } }, revision, new AbortController().signal), /read only/)
  assert.deepEqual(Object.fromEntries(data), before)
})

test('编辑提供商切换协议时迁移模型协议并重置 verified', () => {
  const original = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'k', model: 'm1', protocol: 'auto', verified: true }
  const revised = reviseProvider(
    [{ ...provider, protocol: 'auto', models: ['m1'] }],
    [original],
    original,
    provider,
    { ...provider, apiKey: 'k', protocol: 'anthropic', models: ['m1'] },
  )
  assert.ok(revised !== null)
  assert.equal(revised.profiles[0]?.protocol, 'anthropic')
  assert.equal(revised.profiles[0]?.verified, false)
  assert.equal(revised.active.protocol, 'anthropic')
  assert.equal(revised.active.verified, false)
})
