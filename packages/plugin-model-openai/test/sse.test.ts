import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseSseEvents } from '../src/sse.ts'

test('事件被网络切成两半时仍能拼出完整内容', () => {
  const first = parseSseEvents('data: {"a":1}\n\ndata: {"b"')
  assert.deepEqual(first.events, ['{"a":1}'])
  assert.equal(first.rest, 'data: {"b"')

  const second = parseSseEvents(`${first.rest}:2}\n\n`)
  assert.deepEqual(second.events, ['{"b":2}'])
  assert.equal(second.rest, '')
})

test('忽略注释行与空块', () => {
  const parsed = parseSseEvents(': ping\n\ndata: x\n\n')

  assert.deepEqual(parsed.events, ['x'])
})

test('一次到达多个事件时全部返回', () => {
  const parsed = parseSseEvents('data: one\n\ndata: two\n\n')

  assert.deepEqual(parsed.events, ['one', 'two'])
})

test('只有半截事件时先不产出', () => {
  const parsed = parseSseEvents('data: half')

  assert.deepEqual(parsed.events, [])
  assert.equal(parsed.rest, 'data: half')
})

test('CRLF 换行的服务端也能解析', () => {
  const parsed = parseSseEvents('data: {"a":1}\r\n\r\ndata: {"b":2}\r\n\r\n')

  assert.deepEqual(parsed.events, ['{"a":1}', '{"b":2}'])
  assert.equal(parsed.rest, '')
})

test('最后一行没有空行结尾时保留在 rest 里等调用方收尾', () => {
  const parsed = parseSseEvents('data: {"a":1}\n')

  assert.deepEqual(parsed.events, [])
  assert.equal(parsed.rest, 'data: {"a":1}\n')
})
