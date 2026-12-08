import { test } from 'node:test'
import assert from 'node:assert/strict'

import { costOf, formatUsd, pricesFrom } from '../cost.ts'

test('cost: 按百万 token 单价计算', () => {
  const price = { inputPerMillion: 3, outputPerMillion: 15 }
  assert.equal(costOf(1_000_000, 0, price), 3)
  assert.equal(costOf(0, 1_000_000, price), 15)
  assert.equal(costOf(500_000, 200_000, price), 4.5)
})

test('cost: 环境变量优先于设置文件', () => {
  const prices = pricesFrom(
    { XATION_PRICE_INPUT: '2', XATION_PRICE_OUTPUT: '10' },
    { 'model.priceInput': '9', 'model.priceOutput': '9' },
  )
  assert.deepEqual(prices, { inputPerMillion: 2, outputPerMillion: 10 })
})

test('cost: 没有单价时按 0 处理，金额格式化', () => {
  assert.deepEqual(pricesFrom({}, {}), { inputPerMillion: 0, outputPerMillion: 0 })
  assert.equal(formatUsd(0), '$0.0000')
  assert.equal(formatUsd(0.1234), '$0.1234')
})
