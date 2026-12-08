import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseKeys } from '../src/keys.ts'

test('Shift+Tab 解析为独立按键', () => {
  assert.deepEqual(parseKeys('\x1b[Z'), [{ type: 'shift-tab' }])
})

test('SGR 鼠标左键点击带坐标', () => {
  assert.deepEqual(parseKeys('\x1b[<0;12;15M'), [{ type: 'mouse', x: 12, y: 15, button: 0 }])
})

test('鼠标松开与滚轮不会当成点击', () => {
  assert.deepEqual(parseKeys('\x1b[<0;12;15m'), [])
  assert.deepEqual(parseKeys('\x1b[<64;12;15M'), [])
})

test('Ctrl 组合键解析为可绑定按键', () => {
  assert.deepEqual(parseKeys('\x14'), [{ type: 'ctrl', key: 't' }])
})
