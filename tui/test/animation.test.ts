import { test } from 'node:test'
import assert from 'node:assert/strict'

import { animateScan } from '../src/animation.ts'

const base = (text: string): string => `[${text}]`
const highlight = (text: string): string => `{${text}}`

test('animation: 扫描高亮随帧移动并循环', () => {
  assert.equal(animateScan('abc', 0, { base, highlight }), '{a}[b][c]')
  assert.equal(animateScan('abc', 1, { base, highlight }), '[a]{b}[c]')
  assert.equal(animateScan('abc', 2, { base, highlight }), '[a][b]{c}')
  assert.equal(animateScan('abc', 3, { base, highlight }), '{a}[b][c]')
})

test('animation: 可以指定高亮带宽', () => {
  assert.equal(animateScan('abcd', 0, { base, highlight, band: 2 }), '{a}{b}[c][d]')
  assert.equal(animateScan('abcd', 3, { base, highlight, band: 2 }), '{a}[b][c]{d}')
})

test('animation: 空文本不产生输出', () => {
  assert.equal(animateScan('', 5, { base, highlight }), '')
})
