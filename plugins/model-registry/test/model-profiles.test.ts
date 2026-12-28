import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  MODEL_PROFILES_KEY,
  activeModelProfile,
  createModelProfile,
  deriveProviderName,
  filterModelProfiles,
  findModelProfile,
  findProviderGroup,
  groupModelProviders,
  mergeActiveProfile,
  modelProfileSettings,
  normalizeModelProtocol,
  parseModelProfiles,
  profileLabel,
  resolveModelQuery,
  serializeModelProfiles,
  upsertModelProfile,
} from '../model-profiles.ts'

const work = {
  provider: 'Work',
  baseUrl: 'https://gateway.example/v1/',
  apiKey: 'work-key',
  model: 'gpt-work',
  verified: true,
  contextWindow: 128000,
}

const local = {
  provider: 'Local',
  baseUrl: 'http://127.0.0.1:11434/v1',
  apiKey: 'local-key',
  model: 'qwen',
  verified: false,
}

test('提供商名称从地址推导，带端口时保留端口', () => {
  assert.equal(deriveProviderName('http://127.0.0.1:11434/v1/'), '127.0.0.1:11434')
  assert.equal(deriveProviderName('https://api.example.com/v1'), 'api.example.com')
  assert.equal(deriveProviderName(''), '')
})

test('保存配置可以多次写入并读回，重复项被合并', () => {
  let profiles = upsertModelProfile([], work)
  profiles = upsertModelProfile(profiles, local)
  profiles = upsertModelProfile(profiles, { ...work, model: 'gpt-fast', apiKey: 'work-key-2' })
  profiles = upsertModelProfile(profiles, { ...work, verified: false })

  assert.equal(profiles.length, 3)
  assert.equal(profiles.find((profile) => profile.model === 'gpt-work')?.verified, false)
  assert.deepEqual(parseModelProfiles(serializeModelProfiles(profiles)), profiles)
})

test('损坏的保存配置被忽略，不影响单个配置读取', () => {
  assert.deepEqual(parseModelProfiles('{bad json'), [])
  assert.deepEqual(
    parseModelProfiles(
      JSON.stringify([
        null,
        { provider: 'broken' },
        { ...work, baseUrl: 'https://gateway.example/v1/' },
        { ...work, baseUrl: 'https://gateway.example/v1/' },
      ]),
    ),
    [
      {
        provider: 'Work',
        baseUrl: 'https://gateway.example/v1',
        apiKey: 'work-key',
        model: 'gpt-work',
        protocol: 'auto',
        verified: true,
        contextWindow: 128000,
      },
    ],
  )
})

test('同一提供商的多个模型归为一组并保留连接信息', () => {
  const profiles = [work, { ...work, model: 'gpt-fast' }, local].map(
    (profile) => createModelProfile(profile),
  )
  const groups = groupModelProviders(
    profiles.filter((profile): profile is NonNullable<typeof profile> => profile !== null),
  )

  assert.equal(groups.length, 2)
  assert.equal(findProviderGroup(groups, 'work')?.profiles.length, 2)
  assert.equal(findProviderGroup(groups, 'http://127.0.0.1:11434/v1')?.name, 'Local')
})

test('同一提供商更换密钥时同步到该组的其他模型', () => {
  let profiles = upsertModelProfile([], work)
  profiles = upsertModelProfile(profiles, { ...work, model: 'gpt-fast' })
  profiles = upsertModelProfile(profiles, {
    ...work,
    apiKey: 'rotated-key',
  })

  assert.deepEqual(
    profiles.map((profile) => [profile.model, profile.apiKey, profile.verified]),
    [
      ['gpt-work', 'rotated-key', true],
      ['gpt-fast', 'rotated-key', false],
    ],
  )
})

test('搜索同时匹配提供商、模型和地址', () => {
  const resolved = [work, local].map((profile) => createModelProfile(profile))
  const profiles = resolved.filter(
    (profile): profile is NonNullable<typeof profile> => profile !== null,
  )

  assert.equal(filterModelProfiles(profiles, 'work gpt').length, 1)
  assert.equal(filterModelProfiles(profiles, '127.0.0.1').at(0)?.model, 'qwen')
  assert.equal(filterModelProfiles(profiles, 'gpt', 'Work').length, 1)
})

test('直接输入时能解析完整名称或唯一模型名', () => {
  const profiles = [work, { ...work, model: 'gpt-fast' }, local].map(
    (profile) => createModelProfile(profile),
  )
  const valid = profiles.filter(
    (profile): profile is NonNullable<typeof profile> => profile !== null,
  )

  assert.equal(findModelProfile(valid, 'Work / gpt-work')?.model, 'gpt-work')
  assert.equal(findModelProfile(valid, 'qwen')?.provider, 'Local')
  assert.equal(findModelProfile(valid, 'gpt'), null)
})

test('旧的单连接设置会转成可展示的活动配置和默认提供商', () => {
  const profiles = [createModelProfile(work)].filter(
    (profile): profile is NonNullable<typeof profile> => profile !== null,
  )
  const active = activeModelProfile(
    {
      'model.baseUrl': 'https://gateway.example/v1',
      'model.model': 'gpt-work',
      'model.apiKey': 'stored-key',
      'model.verified': 'true',
    },
    {},
    profiles,
  )

  assert.equal(active.provider, 'Work')
  assert.equal(active.apiKey, 'stored-key')
  assert.equal(active.protocol, 'auto')
  assert.equal(active.verified, true)
})

test('环境变量覆盖活动配置，并标明没有保存验证状态', () => {
  const active = activeModelProfile(
    {
      'model.provider': 'Saved',
      'model.baseUrl': 'https://saved.example/v1',
      'model.model': 'saved-model',
      'model.verified': 'true',
    },
    {
      XATION_BASE_URL: 'https://env.example/v1',
      XATION_API_KEY: 'env-key',
      XATION_MODEL: 'env-model',
    },
  )

  assert.equal(active.provider, 'env.example')
  assert.equal(active.model, 'env-model')
  assert.equal(active.protocol, 'auto')
  assert.equal(active.verified, false)
})

test('切换配置会写入完整活动连接字段，并清除旧窗口覆盖', () => {
  const profile = createModelProfile(work)
  assert.ok(profile)
  assert.deepEqual(modelProfileSettings(profile), [
    { key: 'model.provider', value: 'Work' },
    { key: 'model.baseUrl', value: 'https://gateway.example/v1' },
    { key: 'model.apiKey', value: 'work-key' },
    { key: 'model.model', value: 'gpt-work' },
    { key: 'model.protocol', value: 'auto' },
    { key: 'model.verified', value: 'true' },
    { key: 'model.contextWindow', value: '128000' },
  ])
  assert.equal(profileLabel(profile), 'Work / gpt-work')
  assert.equal(MODEL_PROFILES_KEY, 'model.profiles')
})

test('当前活动连接未保存时也会出现在可选列表里', () => {
  const localProfile = createModelProfile(local)
  assert.ok(localProfile)
  const merged = mergeActiveProfile([], localProfile)

  assert.equal(merged.length, 1)
  assert.equal(merged[0]?.model, 'qwen')
})

test('直接输入模型名会区分切换、提供商选择、重名和新模型', () => {
  const profiles = [
    createModelProfile(work),
    createModelProfile({ ...work, model: 'gpt-fast' }),
    createModelProfile(local),
    createModelProfile({ ...local, provider: 'Backup', model: 'qwen' }),
  ].filter((profile): profile is NonNullable<typeof profile> => profile !== null)

  assert.equal(resolveModelQuery(profiles, 'Local / qwen').kind, 'profile')
  assert.equal(resolveModelQuery(profiles, 'Work').kind, 'provider')
  assert.equal(resolveModelQuery(profiles, 'qwen').kind, 'ambiguous')
  assert.equal(resolveModelQuery(profiles, 'new-model').kind, 'new')
})

test('协议名接受常见别名与合法开放标识，非法名称返回 null', () => {
  assert.equal(normalizeModelProtocol('auto'), 'auto')
  assert.equal(normalizeModelProtocol('chat'), 'chat-completions')
  assert.equal(normalizeModelProtocol('chat_completions'), 'chat-completions')
  assert.equal(normalizeModelProtocol('responses'), 'responses')
  assert.equal(normalizeModelProtocol('anthropic'), 'anthropic')
  assert.equal(normalizeModelProtocol('custom-proto'), 'custom-proto')
  assert.equal(normalizeModelProtocol(''), null)
  assert.equal(normalizeModelProtocol('bad protocol!'), null)
  assert.equal(normalizeModelProtocol('-invalid'), null)
})

test('活动连接的协议可来自环境变量或保存的设置', () => {
  assert.equal(
    activeModelProfile(
      {
        'model.baseUrl': 'https://relay.example/v1',
        'model.model': 'gpt-6.3-astra',
        'model.protocol': 'responses',
      },
      {},
    ).protocol,
    'responses',
  )
  assert.equal(
    activeModelProfile(
      {
        'model.baseUrl': 'https://relay.example/v1',
        'model.model': 'gpt-6.3-astra',
        'model.protocol': 'responses',
      },
      { XATION_MODEL_PROTOCOL: 'chat' },
    ).protocol,
    'chat-completions',
  )
})

test('同一端点和模型有两个保存名称时优先使用当前记录的提供商', () => {
  const workProfile = createModelProfile(work)
  const backupProfile = createModelProfile({ ...work, provider: 'Backup' })
  assert.ok(workProfile)
  assert.ok(backupProfile)
  const active = activeModelProfile(
    {
      'model.provider': 'Backup',
      'model.baseUrl': 'https://gateway.example/v1',
      'model.model': 'gpt-work',
    },
    {},
    [workProfile, backupProfile],
  )
  assert.equal(active.provider, 'Backup')
})
