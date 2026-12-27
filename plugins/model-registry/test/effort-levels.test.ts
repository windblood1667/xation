import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  effortChoices,
  effortHasSplash,
  isEffortLevel,
  parseEffort,
} from '../effort-levels.ts'

test('effort: auto 是通用档位，与模型声明的显式档位并列', () => {
  assert.deepEqual(effortChoices(['low', 'medium', 'high']), [
    'auto',
    'low',
    'medium',
    'high',
  ])
  assert.deepEqual(effortChoices(['low', 'high']), ['auto', 'low', 'high'])
  assert.deepEqual(effortChoices([]), ['auto'])
})

test('effort: 未声明显式档位时回退三档并加 auto', () => {
  assert.deepEqual(effortChoices(undefined), ['auto', 'low', 'medium', 'high'])
  assert.deepEqual(effortChoices('bad'), ['auto', 'low', 'medium', 'high'])
})

test('effort: 只接受约定档位，auto 不算高亮流光档', () => {
  assert.equal(isEffortLevel('auto'), true)
  assert.equal(isEffortLevel('turbo'), false)
  assert.equal(parseEffort('auto'), 'auto')
  assert.equal(parseEffort('off'), null)
  assert.equal(effortHasSplash('auto'), false)
  assert.equal(effortHasSplash('high'), true)
})
