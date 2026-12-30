import assert from 'node:assert/strict'
import test from 'node:test'

import { filterVisibleModelProfiles, isProfileHidden } from '../model-view.ts'
import type { ModelProfile, Provider } from '../model-view.ts'

const PROVIDERS: readonly Provider[] = [
  {
    name: 'daily',
    baseUrl: 'https://daily.example/v1',
    apiKey: 'k1',
    protocol: 'auto',
    models: ['fast-model', 'secret-model'],
  },
  {
    name: 'expensive',
    baseUrl: 'https://expensive.example/v1',
    apiKey: 'k2',
    protocol: 'auto',
    models: ['smartest-model'],
    hidden: true,
  },
]

const PROFILES: readonly ModelProfile[] = [
  {
    provider: 'daily',
    baseUrl: 'https://daily.example/v1',
    apiKey: 'k1',
    model: 'fast-model',
    protocol: 'auto',
    verified: true,
  },
  {
    provider: 'daily',
    baseUrl: 'https://daily.example/v1',
    apiKey: 'k1',
    model: 'secret-model',
    protocol: 'auto',
    verified: true,
    hidden: true,
  },
  {
    provider: 'expensive',
    baseUrl: 'https://expensive.example/v1',
    apiKey: 'k2',
    protocol: 'auto',
    verified: true,
    model: 'smartest-model',
  },
]

test('hidden-models: 识别模型级和提供商级隐藏', () => {
  assert.equal(isProfileHidden(PROFILES[0]!, PROVIDERS), false)
  assert.equal(isProfileHidden(PROFILES[1]!, PROVIDERS), true)
  assert.equal(isProfileHidden(PROFILES[2]!, PROVIDERS), true)
})

test('hidden-models: strict 模式下即使 showHidden=true 也不展示隐藏项', () => {
  const hiddenOff = filterVisibleModelProfiles(PROFILES, PROVIDERS, 'strict', false)
  const hiddenOn = filterVisibleModelProfiles(PROFILES, PROVIDERS, 'strict', true)
  assert.deepEqual(hiddenOff.map((item) => item.model), ['fast-model'])
  assert.deepEqual(hiddenOn.map((item) => item.model), ['fast-model'])
})

test('hidden-models: tabs 模式下支持切换常用与全部', () => {
  const visibleOnly = filterVisibleModelProfiles(PROFILES, PROVIDERS, 'tabs', false)
  const all = filterVisibleModelProfiles(PROFILES, PROVIDERS, 'tabs', true)
  assert.deepEqual(visibleOnly.map((item) => item.model), ['fast-model'])
  assert.deepEqual(all.map((item) => item.model), ['fast-model', 'secret-model', 'smartest-model'])
})
