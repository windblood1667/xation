import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Key } from '../../../tui/src/index.ts'
import {
  canonicalBindingKey,
  isCancelKey,
  keyName,
  parseBindingValue,
  resolveKeybinding,
} from '../keybindings.ts'

test('keybindings: Esc 与 Ctrl+C 默认都是上下文取消', () => {
  assert.deepEqual(resolveKeybinding({}, { type: 'escape' }), {
    type: 'action',
    action: 'cancel',
  })
  assert.deepEqual(resolveKeybinding({}, { type: 'ctrl-c' }), {
    type: 'action',
    action: 'cancel',
  })
  assert.equal(isCancelKey({}, { type: 'escape' }), true)
  assert.equal(isCancelKey({}, { type: 'ctrl-c' }), true)
})

test('keybindings: 自定义键位可以绑定动作或命令，并覆盖默认键', () => {
  const bindings = {
    'ctrl-x': 'cancel',
    'ctrl-g': 'interrupt',
    'ctrl-t': '/settings',
    'ctrl-o': 'toggle-tools',
  }
  assert.equal(isCancelKey(bindings, { type: 'ctrl', key: 'x' }), true)
  assert.deepEqual(resolveKeybinding(bindings, { type: 'ctrl', key: 'g' }), {
    type: 'action',
    action: 'interrupt',
  })
  assert.deepEqual(resolveKeybinding(bindings, { type: 'ctrl', key: 't' }), {
    type: 'command',
    command: '/settings',
  })
  assert.deepEqual(resolveKeybinding(bindings, { type: 'ctrl', key: 'o' }), {
    type: 'action',
    action: 'toggle-tools',
  })
})

test('keybindings: 动作名与按键名解析为稳定标识', () => {
  assert.deepEqual(parseBindingValue('interrupt'), {
    type: 'action',
    action: 'interrupt',
  })
  assert.deepEqual(parseBindingValue('/status'), {
    type: 'command',
    command: '/status',
  })
  assert.equal(canonicalBindingKey('ESC'), 'escape')
  assert.equal(canonicalBindingKey('Tab'), 'ctrl-i')
  assert.equal(canonicalBindingKey('Ctrl+G'), 'ctrl-g')
  assert.equal(canonicalBindingKey('f12'), null)
})

test('keybindings: 方向键和组合键都能识别，鼠标不参与键位映射', () => {
  const cases: Array<[Key, string | null]> = [
    [{ type: 'up' }, 'up'],
    [{ type: 'ctrl-home' }, 'ctrl-home'],
    [{ type: 'shift-tab' }, 'shift-tab'],
    [{ type: 'ctrl-c' }, 'ctrl-c'],
    [{ type: 'ctrl', key: 'z' }, 'ctrl-z'],
    [{ type: 'mouse', x: 1, y: 1, button: 0 }, null],
  ]
  for (const [key, expected] of cases) assert.equal(keyName(key), expected)
})

test('keybindings: none 可以显式停用默认键', () => {
  assert.deepEqual(resolveKeybinding({ 'ctrl-d': 'none' }, { type: 'ctrl-d' }), {
    type: 'action',
    action: 'none',
  })
})
