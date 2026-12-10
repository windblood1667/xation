import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseKeys } from '../src/keys.ts'

test('Shift+Tab 解析为独立按键', () => {
  assert.deepEqual(parseKeys('\x1b[Z'), [{ type: 'shift-tab' }])
})

test('SGR 鼠标左键点击带坐标', () => {
  assert.deepEqual(parseKeys('\x1b[<0;12;15M'), [{ type: 'mouse', x: 12, y: 15, button: 0 }])
})

test('鼠标滚轮解析为滚动方向', () => {
  assert.deepEqual(parseKeys('\x1b[<64;12;15M'), [
    { type: 'wheel', direction: 'up', x: 12, y: 15 },
  ])
  assert.deepEqual(parseKeys('\x1b[<65;12;15M'), [
    { type: 'wheel', direction: 'down', x: 12, y: 15 },
  ])
})

test('鼠标松开不会当成点击', () => {
  assert.deepEqual(parseKeys('\x1b[<0;12;15m'), [])
})

test('SGR 鼠标移动解析为 hover 事件', () => {
  assert.deepEqual(parseKeys('\x1b[<35;12;15M'), [{ type: 'move', x: 12, y: 15 }])
})

test('Ctrl 组合键解析为可绑定按键', () => {
  assert.deepEqual(parseKeys('\x14'), [{ type: 'ctrl', key: 't' }])
})
