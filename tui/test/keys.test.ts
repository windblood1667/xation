import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseKeyChunk, parseKeys } from '../src/keys.ts'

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

test('鼠标拖动解析为 drag 事件', () => {
  assert.deepEqual(parseKeys('\x1b[<32;12;15M'), [{ type: 'drag', x: 12, y: 15 }])
})

test('鼠标松开解析为 release，不会当成点击', () => {
  assert.deepEqual(parseKeys('\x1b[<0;12;15m'), [{ type: 'release', x: 12, y: 15 }])
})

test('SGR 鼠标移动解析为 hover 事件', () => {
  assert.deepEqual(parseKeys('\x1b[<35;12;15M'), [{ type: 'move', x: 12, y: 15 }])
})

test('连续向上或向下滚动时，跨分片的滚轮序列不会漏成输入文本', () => {
  const raw = '\x1b[<65;12;15M'.repeat(40)
  let pending = ''
  const keys = []

  for (const character of raw) {
    const parsed = parseKeyChunk(pending + character)
    pending = parsed.pending
    keys.push(...parsed.keys)
  }

  assert.equal(pending, '')
  assert.equal(keys.length, 40)
  assert.ok(
    keys.every(
      (key) => key.type === 'wheel' && key.direction === 'down' && key.x === 12 && key.y === 15,
    ),
  )
})

test('滚轮控制序列在每个字节边界拆开都能完整还原', () => {
  const raw = '\x1b[<65;12;15M'
  for (let cut = 1; cut < raw.length; cut += 1) {
    const first = parseKeyChunk(raw.slice(0, cut))
    assert.deepEqual(first.keys, [], `cut=${cut}`)

    const second = parseKeyChunk(first.pending + raw.slice(cut))
    assert.deepEqual(
      second,
      {
        keys: [{ type: 'wheel', direction: 'down', x: 12, y: 15 }],
        pending: '',
      },
      `cut=${cut}`,
    )
  }
})

test('未完成或未识别的终端控制序列不会写入输入框', () => {
  const incomplete = parseKeyChunk('\x1b[<65;12')
  assert.deepEqual(incomplete, { keys: [], pending: '\x1b[<65;12' })
  assert.deepEqual(parseKeyChunk(incomplete.pending, true), { keys: [], pending: '' })
  assert.deepEqual(parseKeyChunk('\x1b[99X', true), { keys: [], pending: '' })
})

test('单独按下 Esc 仍会立即作为取消键收尾', () => {
  assert.deepEqual(parseKeyChunk('\x1b', true), {
    keys: [{ type: 'escape' }],
    pending: '',
  })
})

test('Ctrl 组合键解析为可绑定按键', () => {
  assert.deepEqual(parseKeys('\x14'), [{ type: 'ctrl', key: 't' }])
})

test('括号粘贴中的多行文本保持为单次文本输入，不触发发送', () => {
  assert.deepEqual(parseKeys('\x1b[200~第一行\r\n第二行\n第三行\x1b[201~'), [
    { type: 'text', text: '第一行\n第二行\n第三行' },
  ])
})

test('跨分片的括号粘贴会完整缓冲后再输出文本', () => {
  const first = parseKeyChunk('\x1b[200~hello\nwor')
  assert.deepEqual(first.keys, [])
  assert.equal(first.pending, '\x1b[200~hello\nwor')

  const second = parseKeyChunk(`${first.pending}ld\x1b[201~`)
  assert.deepEqual(second, {
    keys: [{ type: 'text', text: 'hello\nworld' }],
    pending: '',
  })
})

test('括号粘贴会过滤意外控制字符并忽略空粘贴', () => {
  assert.deepEqual(parseKeys('\x1b[200~\x1b[201~'), [])
  assert.deepEqual(parseKeys('\x1b[200~a\x03b\tc\x1b[201~'), [
    { type: 'text', text: 'ab\tc' },
  ])
})
