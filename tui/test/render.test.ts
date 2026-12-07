import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createRenderer } from '../src/render.ts'
import { applyEvent, initialState } from '../src/store.ts'
import { wrap } from '../src/wrap.ts'

function fakeTerminal(columns = 40, rows = 10): {
  write: (text: string) => void
  output: () => string
  columns: number
  rows: number
} {
  let buffer = ''

  return {
    write(text: string) {
      buffer += text
    },
    output: () => buffer,
    columns,
    rows,
  }
}

function stripControl(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
}

test('普通视图只追加新增文字，重复渲染不会写两遍', () => {
  const terminal = fakeTerminal()
  const renderer = createRenderer(terminal)

  let state = initialState()
  state = applyEvent(state, { type: 'user', text: '你好' })
  state = applyEvent(state, { type: 'assistant.delta', id: 'a1', text: '你' })
  renderer.render(state)
  renderer.render(state)

  state = applyEvent(state, { type: 'assistant.delta', id: 'a1', text: '好' })
  renderer.render(state)

  const output = stripControl(terminal.output())
  const occurrences = output.split('你好').length - 1
  assert.equal(occurrences, 2)
  assert.ok(output.includes('❯ 你好'))
  assert.ok(output.includes('✻ 你好'))
})

test('中文按两列宽换行', () => {
  assert.deepEqual(wrap('你好世界', 4), ['你好', '世界'])
  assert.deepEqual(wrap('abcdef', 4), ['abcd', 'ef'])
})

test('切到全屏会进备用屏幕并画出状态与输入行', () => {
  const terminal = fakeTerminal(40, 10)
  const renderer = createRenderer(terminal)

  let state = initialState()
  state = applyEvent(state, { type: 'mode', mode: 'fullscreen' })
  state = applyEvent(state, { type: 'user', text: '你好' })
  state = applyEvent(state, { type: 'assistant.delta', id: 'a1', text: '在的' })
  state = applyEvent(state, { type: 'status', status: { model: 'echo' } })

  renderer.render(state)

  const raw = terminal.output()
  assert.ok(raw.includes('\x1b[?1049h'))

  const visible = stripControl(raw)
  assert.ok(visible.includes('xation'))
  assert.ok(visible.includes('manual'))
  assert.ok(visible.includes('echo'))
  assert.ok(visible.includes('> '))
  assert.ok(visible.includes('❯ 你好'))
  assert.ok(visible.includes('✻ 在的'))
})

test('切回普通视图会离开备用屏幕并把历史重新打印', () => {
  const terminal = fakeTerminal(40, 10)
  const renderer = createRenderer(terminal)

  let state = initialState()
  state = applyEvent(state, { type: 'mode', mode: 'fullscreen' })
  state = applyEvent(state, { type: 'user', text: '第一句' })
  renderer.render(state)

  state = applyEvent(state, { type: 'mode', mode: 'inline' })
  renderer.render(state)

  const raw = terminal.output()
  assert.ok(raw.includes('\x1b[?1049l'))
  assert.ok(stripControl(raw).includes('❯ 第一句'))
})

test('全屏只重画变化的部分', () => {
  const terminal = fakeTerminal(40, 10)
  const renderer = createRenderer(terminal)

  let state = initialState()
  state = applyEvent(state, { type: 'mode', mode: 'fullscreen' })
  state = applyEvent(state, { type: 'input', text: '你' })
  renderer.render(state)

  const before = terminal.output()
  state = applyEvent(state, { type: 'input', text: '你好' })
  renderer.render(state)
  const delta = terminal.output().slice(before.length)

  assert.ok(stripControl(delta).includes('你好'))
  assert.ok(!delta.includes('pluga'))
})

test('全屏视图显示写入预览，而不是把内容混进对话', () => {
  const terminal = fakeTerminal(40, 10)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: { title: '写入 a.txt', lines: ['（新文件）', '+ 第一行'] },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('写入 a.txt'))
  assert.ok(visible.includes('+ 第一行'))
  assert.ok(visible.includes('按任意键关闭'))
})

test('全屏视图显示插件状态行', () => {
  const terminal = fakeTerminal(60, 10)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'plugins', plugins: ['policy-basic ✓', 'tool-fs ✓'] })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('插件'))
  assert.ok(visible.includes('2 插件'))
})

test('普通视图里按键重绘不产生多余换行', () => {
  const terminal = fakeTerminal()
  const renderer = createRenderer(terminal)

  let state = initialState()
  state = applyEvent(state, { type: 'input', text: 'a' })
  renderer.render(state)

  const before = terminal.output()
  state = applyEvent(state, { type: 'input', text: 'ab' })
  renderer.render(state)
  const delta = terminal.output().slice(before.length)

  assert.ok(!delta.includes('\n'))
  assert.ok(stripControl(delta).includes('> ab'))
})

test('fullscreen: scrolling reveals older lines and hides the newest', () => {
  const terminal = fakeTerminal(40, 10)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  for (let index = 0; index < 40; index += 1) {
    state = applyEvent(state, { type: 'user', text: `line-${index}` })
  }
  state = applyEvent(state, { type: 'scroll', scroll: 20 })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('line-19') || visible.includes('line-20'))
  assert.ok(!visible.includes('line-39'))
})

test('fullscreen: cursor is drawn as a reverse block', () => {
  const terminal = fakeTerminal(40, 10)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'input', text: 'ab' })
  state = applyEvent(state, { type: 'cursor', cursor: 0 })
  renderer.render(state)

  assert.ok(terminal.output().includes('\x1b[7ma'))
})

test('fullscreen: welcome box appears when there are no messages', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)
  renderer.render(initialState('fullscreen'))

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('xation'))
  assert.ok(visible.includes('模型'))
})

test('fullscreen: accent color is emitted when color is enabled', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal, { color: true })
  renderer.render(initialState('fullscreen'))

  assert.ok(terminal.output().includes('\x1b[38;5;209m'))
})
