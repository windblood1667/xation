import { test } from 'node:test'
import assert from 'node:assert/strict'

import { extractCopySegments, parseCopyArgs } from '../copy-segments.ts'

test('copy segments: 提取完整回答、代码块和引用块', () => {
  const answer = [
    '先看这段：',
    '```ts',
    'const value = 1',
    '```',
    '> 引用第一行',
    '> 引用第二行',
    '结尾。',
    '```',
    'plain code',
    '```',
  ].join('\n')
  const segments = extractCopySegments(answer)
  assert.equal(segments.length, 4)
  assert.deepEqual(segments.map((item) => [item.index, item.kind]), [
    [1, 'answer'],
    [2, 'code'],
    [3, 'quote'],
    [4, 'code'],
  ])
  assert.equal(segments[0]?.text, answer.trim())
  assert.equal(segments[1]?.language, 'ts')
  assert.equal(segments[1]?.text, 'const value = 1')
  assert.equal(segments[2]?.text, '引用第一行\n引用第二行')
  assert.equal(segments[3]?.language, undefined)
})

test('copy segments: 空回答与未闭合代码块', () => {
  assert.deepEqual(extractCopySegments('   '), [])
  const segments = extractCopySegments('```js\nconst a = 1\n')
  assert.equal(segments.length, 2)
  assert.equal(segments[1]?.kind, 'code')
  assert.equal(segments[1]?.text, 'const a = 1')
})

test('copy args: 默认、列表、编号复制、编号写文件和非法输入', () => {
  assert.deepEqual(parseCopyArgs(''), { kind: 'default' })
  assert.deepEqual(parseCopyArgs(' list '), { kind: 'list' })
  assert.deepEqual(parseCopyArgs('2'), { kind: 'copy', index: 2 })
  assert.deepEqual(parseCopyArgs('2 out/code.ts'), {
    kind: 'write',
    index: 2,
    path: 'out/code.ts',
  })
  assert.deepEqual(parseCopyArgs('0'), { kind: 'invalid' })
  assert.deepEqual(parseCopyArgs('abc'), { kind: 'invalid' })
  assert.deepEqual(parseCopyArgs('2 --flag'), { kind: 'write', index: 2, path: '--flag' })
})
