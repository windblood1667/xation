import { mock, test } from 'node:test'
import assert from 'node:assert/strict'

import { createRenderer } from '../src/render.ts'
import { MARGIN_DARK_COLORS, MARGIN_LIGHT_COLORS, CLAUDE_COLORS, createTheme, MONO_COLORS } from '../src/theme.ts'
import { applyEvent, initialState } from '../src/store.ts'
import { selectRows } from '../src/select.ts'
import { wrap, textWidth, stripAnsi } from '../src/wrap.ts'

process.env['COLORTERM'] = 'truecolor'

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

function resizableTerminal(columns = 40, rows = 10): {
  write: (text: string) => void
  output: () => string
  reset: () => void
  resize: (columns: number, rows: number) => void
  readonly columns: number
  readonly rows: number
} {
  let buffer = ''
  let currentColumns = columns
  let currentRows = rows

  return {
    write(text: string) {
      buffer += text
    },
    output: () => buffer,
    reset: () => {
      buffer = ''
    },
    resize: (nextColumns, nextRows) => {
      currentColumns = nextColumns
      currentRows = nextRows
    },
    get columns() {
      return currentColumns
    },
    get rows() {
      return currentRows
    },
  }
}

function stripControl(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
}

function renderedRows(terminal: ReturnType<typeof fakeTerminal>): string[] {
  return terminal
    .output()
    .split(/\x1b\[\d+;1H\x1b\[K/)
    .slice(1)
    .map((line) => stripControl(line).trimEnd())
}

test('卡片长标题和展开内容按屏幕宽度换行，换行后的尾部仍可点击', () => {
  for (const width of [24, 48, 76]) {
    const terminal = fakeTerminal(width, 60)
    const renderer = createRenderer(terminal, { layout: { spacing: 0, language: 'en' } })
    let state = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'tool', title: 'tool_'.repeat(18) + 'NAME', text: '工具'.repeat(35) + 'Z' })
    state = applyEvent(state, { type: 'block.delta', kind: 'thinking', skipEmptyStart: true, id: 'thought', text: '思考'.repeat(35) + 'Q' })
    state = applyEvent(state, { type: 'expand.tools', expanded: true })
    renderer.render(state)
    const rows = renderedRows(terminal).slice(1, -6).map(stripAnsi)
    assert.ok(rows.every(row => textWidth(row) <= width - 1), rows.join('\n'))
    assert.doesNotMatch(rows.join(''), /…/)
    for (const tail of ['Z', 'Q']) {
      const index = rows.findIndex(row => row.endsWith(tail))
      assert.ok(index >= 0, tail)
      assert.ok(renderer.hitCard(3, index + 2))
    }
    renderer.close()
  }
})

test('全屏拖选：反向跨行、高亮、中文宽字符和清除', () => {
  const terminal = resizableTerminal(48, 14)
  const renderer = createRenderer(terminal)
  const state = applyEvent(initialState('fullscreen'), { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'first', text: 'abc中文\nxyz' })
  renderer.render(state)
  assert.equal(renderer.beginSelection(3, 14), false)
  assert.equal(renderer.beginSelection(4, 3), true)
  renderer.dragSelection(7, 2)
  assert.equal(renderer.selectedText(), '中文\nxy')
  assert.ok(terminal.output().includes('\x1b[7m中文'))
  assert.equal(renderer.endSelection(7, 2), 'selected')
  renderer.render(state)
  assert.equal(renderer.selectedText(), '中文\nxy')
  renderer.clearSelection()
  assert.equal(renderer.selectedText(), '')
  renderer.close()
})

test('从树左侧拖过多条消息：不选中角色、节点或树线，保留正文中的同形符号', () => {
  const terminal = fakeTerminal(96, 24)
  const renderer = createRenderer(terminal, { layout: { spacing: 0 } })
  let state = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: 'question' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'first', text: 'answer\n│ literal' })
  state = applyEvent(state, { type: 'block.append', kind: 'worked', text: 'finished' })
  renderer.render(state)
  const rows = renderedRows(terminal)
  const start = rows.findIndex(line => line.includes('question')) + 1
  const last = rows.findIndex(line => line.includes('finished')) + 1
  assert.ok(start > 0 && last > start)
  renderer.beginSelection(1, start)
  renderer.endSelection(80, last)
  assert.equal(renderer.selectedText(), 'question\nanswer\n│ literal\nfinished')
  const highlights = Array.from(terminal.output().matchAll(/\x1b\[(\d+)G\x1b\[7m([^\x1b]*)/g),
    match => [Number(match[1]), match[2]])
  assert.deepEqual(highlights, [[12, 'question'], [12, 'answer'], [12, '│ literal'], [14, 'finished']])
  renderer.beginSelection(1, start)
  renderer.endSelection(9, start)
  assert.equal(renderer.selectedText(), '')
  renderer.close()
})

test('复制选区后就近短暂提示，重复复制重新计时，不写进对话', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const terminal = resizableTerminal(48, 14)
  const renderer = createRenderer(terminal, { layout: { language: 'zh-CN' } })
  const state = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: 'hello' })
  renderer.render(state)
  renderer.beginSelection(1, 2)
  renderer.endSelection(35, 2)
  renderer.selectionCopied()
  assert.equal(renderer.selectedText(), '')
  assert.match(terminal.output(), /已复制/)
  assert.ok(renderedRows(terminal).some(line => line.includes('hello') && line.includes('已复制')))
  context.mock.timers.tick(1000)
  renderer.selectionCopied()
  terminal.reset()
  context.mock.timers.tick(600)
  assert.equal(terminal.output(), '')
  context.mock.timers.tick(1000)
  assert.ok(terminal.output().length > 0)
  assert.doesNotMatch(terminal.output(), /已复制/)
  assert.equal(state.messages.length, 1)
  renderer.close()
})

test('从树节点起笔可连树复制，从正文反向拖过节点则只选正文', () => {
  const terminal = fakeTerminal(96, 20)
  const renderer = createRenderer(terminal, { layout: { spacing: 0, language: 'en' } })
  renderer.render(applyEvent(initialState('fullscreen'), { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a', text: 'hello\nworld' }))
  const rows = renderedRows(terminal)
  const start = rows.findIndex(row => row.includes('Agent')) + 1
  assert.ok(start > 0)
  renderer.beginSelection(10, start)
  renderer.endSelection(28, start + 2)
  assert.match(renderer.selectedText(), /◆\n +◆ hello\n +│ world/)
  renderer.beginSelection(16, start + 2)
  renderer.endSelection(1, start)
  assert.equal(renderer.selectedText(), 'hello\nworld')
  renderer.close()
})

test('输入和状态栏分开复制，提示不进入选区、不破坏点击；临时树分支随时间消失', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const terminal = resizableTerminal(96, 20)
  const renderer = createRenderer(terminal, { layout: { language: 'en' } })
  const chat = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: 'hello' })
  const state = applyEvent(chat, { type: 'input', text: 'draft' })
  renderer.render(state)
  const rows = renderedRows(terminal)
  const input = rows.findIndex(line => line.includes('draft')) + 1
  const status = rows.findIndex(line => line.includes('manual')) + 1
  assert.ok(input && status)
  for (const [row, text] of [[input, 'draft'], [status, 'manual']] as const) {
    assert.ok(renderer.beginSelection(1, row))
    renderer.endSelection(16, row)
    assert.equal(renderer.selectedText().trim(), text)
    terminal.reset()
    renderer.selectionCopied()
    assert.ok(renderedRows(terminal).some(line => line.includes('Copied') && line.includes(text)))
  }
  context.mock.timers.tick(1600)
  assert.equal(renderer.hit(2, status), 'mode')
  renderer.notify('temporary', 'tree')
  assert.match(stripControl(terminal.output()), /└.*temporary/)
  assert.equal(state.messages.length, 1)
  terminal.reset()
  context.mock.timers.tick(3000)
  renderer.redraw()
  assert.doesNotMatch(terminal.output(), /temporary/)
  renderer.close()
})

test('转录拖选：单击不复制、松开位置生效，调整窗口清除选区', () => {
  const terminal = resizableTerminal(48, 14)
  const renderer = createRenderer(terminal, { layout: { language: 'en' } })
  const state = applyEvent(applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: 'hello' }), { type: 'transcript', open: true })
  renderer.render(state)
  assert.equal(renderer.beginSelection(3, 13), true)
  assert.equal(renderer.endSelection(3, 13), 'click')
  assert.equal(renderer.selectedText(), '')
  renderer.beginSelection(3, 13)
  assert.equal(renderer.endSelection(6, 13), 'selected')
  assert.equal(renderer.selectedText(), 'hell')
  renderer.beginSelection(7, 13)
  renderer.endSelection(1, 13)
  assert.equal(renderer.selectedText(), 'hello')
  renderer.selectionCopied()
  assert.match(terminal.output(), /Copied/)
  renderer.beginSelection(3, 13)
  renderer.endSelection(6, 13)
  terminal.resize(45, 12)
  renderer.render(state)
  assert.equal(renderer.selectedText(), '')
  renderer.close()
})

test('经典视图原生输出：已完成内容留在主屏幕，交互区只在底部重绘', () => {
  const terminal = resizableTerminal(60, 16)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  let state = initialState()
  renderer.render(state)
  const first = terminal.output()
  renderer.render(state)
  assert.equal(terminal.output(), first, '重复渲染不产生多余写入')

  const beforeUser = terminal.output()
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'hello' })
  renderer.render(state)
  const afterUser = terminal.output().slice(beforeUser.length)
  assert.ok(stripControl(afterUser).includes('> hello'))
  assert.match(afterUser, /\x1b\[\d+A/)
  assert.ok(!terminal.output().includes('\x1b[?1049h'))
  assert.ok(!terminal.output().includes('\x1b[?1003h'))
  assert.ok(!terminal.output().includes('\x1b[?1006h'))

  const committed = terminal.output().length
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: 'world' })
  renderer.render(state)
  const streamed = stripControl(terminal.output().slice(committed))
  assert.ok(streamed.includes('world'))
  assert.ok(!streamed.includes('> hello'), '已完成历史不重写')
  assert.ok(stripControl(terminal.output()).includes('manual'))

  state = applyEvent(state, { type: 'block.end', id: 'a1' })
  renderer.render(state)
  const beforeNext = terminal.output()
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a2', text: 'next' })
  renderer.render(state)
  const afterNext = stripControl(terminal.output().slice(beforeNext.length))
  assert.ok(afterNext.includes('next'))
  assert.ok(!afterNext.includes('world'), '已完成的回答进入滚动区后不再重写')

  renderer.close()
  const closed = terminal.output()
  assert.ok(closed.includes('\x1b[?7h'))
  assert.ok(closed.includes('\x1b[?25h'))
})

test('中文按两列宽换行', () => {
  assert.deepEqual(wrap('你好世界', 4), ['你好', '世界'])
  assert.deepEqual(wrap('abcdef', 4), ['abcd', 'ef'])
})

test('行内询问显示在输入行位置，原输入内容保留', () => {
  const terminal = fakeTerminal(40, 12)
  const renderer = createRenderer(terminal)

  let state = initialState()
  state = applyEvent(state, { type: 'input', text: 'draft' })
  state = applyEvent(state, { type: 'cursor', cursor: 5 })
  renderer.render(state)
  const before = stripControl(terminal.output())
  assert.ok(before.includes('> draft'))

  state = applyEvent(state, {
    type: 'ask',
    ask: {
      question: '选哪个？',
      options: ['甲', '乙'],
      allowInput: true,
      secret: false,
      value: '',
      cursor: 0,
      index: 0,
    },
  })
  renderer.render(state)
  const during = stripControl(terminal.output())
  const delta = during.slice(before.length)
  assert.ok(delta.includes('选哪个？'))
  assert.ok(delta.includes('甲'))
  assert.ok(!delta.includes('> draft'))

  state = applyEvent(state, { type: 'ask', ask: null })
  renderer.render(state)
  const after = stripControl(terminal.output()).slice(during.length)
  assert.ok(after.includes('> draft'))
})

test('切到全屏会进备用屏幕并画出状态与输入行', () => {
  const terminal = fakeTerminal(40, 10)
  const renderer = createRenderer(terminal)

  let state = initialState()
  state = applyEvent(state, { type: 'mode', mode: 'fullscreen' })
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '你好' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: '在的' })
  state = applyEvent(state, { type: 'status', status: { model: 'echo' } })

  renderer.render(state)

  const raw = terminal.output()
  assert.ok(raw.includes('\x1b[?1049h'))

  const visible = stripControl(raw)
  assert.ok(visible.includes('manual'))
  assert.ok(visible.includes('echo'))
  assert.ok(visible.includes('> '))
  assert.ok(visible.includes('> 你好'))
  assert.ok(visible.includes('· 在的'))
})

test('切回普通视图会离开备用屏幕并把历史重新打印', () => {
  const terminal = fakeTerminal(40, 10)
  const renderer = createRenderer(terminal)

  let state = initialState()
  state = applyEvent(state, { type: 'mode', mode: 'fullscreen' })
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '第一句' })
  renderer.render(state)

  state = applyEvent(state, { type: 'mode', mode: 'inline' })
  renderer.render(state)

  const raw = terminal.output()
  assert.ok(raw.includes('\x1b[?1049l'))
  assert.ok(stripControl(raw).includes('> 第一句'))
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

test('经典视图输入更新只重绘底部交互区', () => {
  const terminal = fakeTerminal()
  const renderer = createRenderer(terminal)

  let state = initialState()
  state = applyEvent(state, { type: 'input', text: 'a' })
  renderer.render(state)

  const before = terminal.output()
  state = applyEvent(state, { type: 'input', text: 'ab' })
  renderer.render(state)
  const delta = terminal.output().slice(before.length)

  assert.ok(stripControl(delta).includes('> ab'))
  assert.match(delta, /\x1b\[\d+A/)
  assert.ok(!delta.includes('\x1b[2J'))
  assert.ok(!delta.includes('\x1b[?1049h'))
})

test('fullscreen: scrolling reveals older lines and hides the newest', () => {
  const terminal = fakeTerminal(40, 10)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  for (let index = 0; index < 40; index += 1) {
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: `line-${index}` })
  }
  state = applyEvent(state, { type: 'scroll', scroll: 40 })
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

test('fullscreen: entering and leaving disables and restores autowrap', () => {
  const terminal = resizableTerminal(60, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  renderer.render(state)
  assert.ok(terminal.output().includes('\x1b[?7l'))

  state = applyEvent(state, { type: 'mode', mode: 'inline' })
  renderer.render(state)
  assert.ok(terminal.output().includes('\x1b[?7h'))
})

test('fullscreen: resize clears and repaints at the new size', () => {
  const terminal = resizableTerminal(80, 24)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'hello' })
  renderer.render(state)

  terminal.reset()
  terminal.resize(40, 12)
  renderer.render(state)

  const output = terminal.output()
  assert.ok(output.includes('\x1b[2J'))
  assert.ok(stripControl(output).includes('hello'))
})

test('statusline: pi 的四模式颜色', () => {
  const cases: Array<[string, string]> = [
    ['manual', '\x1b[38;2;160;160;160m'],
    ['acceptEdits', '\x1b[38;2;198;120;221m'],
    ['plan', '\x1b[38;2;97;175;239m'],
    ['auto', '\x1b[38;2;205;130;110m'],
  ]

  for (const [mode, code] of cases) {
    const terminal = fakeTerminal(80, 18)
    const renderer = createRenderer(terminal, { color: true })
    let state = initialState('fullscreen')
    state = applyEvent(state, { type: 'status', status: { mode, model: 'm' } })
    renderer.render(state)
    assert.ok(terminal.output().includes(code), `${mode} 缺少 ${code}`)
  }
})

test('statusline: every effort uses the brand accent', () => {
  for (const effort of [null, 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
    const terminal = fakeTerminal(80, 18)
    const renderer = createRenderer(terminal, { color: true, colors: MARGIN_DARK_COLORS })
    let state = initialState('fullscreen')
    state = applyEvent(state, { type: 'effort', effort })
    renderer.render(state)
    assert.ok(terminal.output().includes('\x1b[38;2;165;168;255m'), `${effort ?? 'off'} 缺少品牌色`)
  }
})

test('modal: hover 行显示 > 指示器并变亮', () => {
  const terminal = resizableTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: { title: 'menu', lines: ['A', 'B', '', 'hint'], selectCount: 2 },
  })
  renderer.render(state)

  let row = 0
  for (let y = 1; y <= 18; y += 1) {
    const hit = renderer.hitList(5, y)
    if (hit !== null && hit.area === 'modal' && hit.index === 1) {
      row = y
      break
    }
  }
  assert.ok(row > 0)

  terminal.reset()
  renderer.hover(5, row)
  const output = terminal.output()
  assert.ok(stripControl(output).includes('> B'))
  assert.ok(output.includes('\x1b[1m'))
})

test('statusline: hover 模式时变亮', () => {
  const terminal = resizableTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'status', status: { mode: 'plan', model: 'm' } })
  renderer.render(state)

  const row = terminal.rows - 1
  assert.equal(renderer.hit(2, row), 'mode')
  terminal.reset()
  renderer.hover(2, row)
  assert.ok(terminal.output().includes('\x1b[1m'))
})

test('statusline: splash appears only from high upward', () => {
  const splash = '\x1b[38;2;238;240;255m'
  for (const effort of ['off', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
    const terminal = fakeTerminal(80, 18)
    const renderer = createRenderer(terminal, { color: true, colors: MARGIN_DARK_COLORS })
    let state = initialState('fullscreen')
    state = applyEvent(state, { type: 'effort', effort: effort === 'off' ? null : effort })
    renderer.render(state)
    assert.equal(terminal.output().includes(splash), effort === 'high' || effort === 'xhigh' || effort === 'max', effort)
  }
})

test('statusline: high effort 的扫描高亮随帧移动', () => {
  const terminal = resizableTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: true, colors: MARGIN_DARK_COLORS })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'effort', effort: 'high' })
  renderer.render(state)

  terminal.reset()
  state = applyEvent(state, { type: 'animation.frame', frame: 1 })
  renderer.render(state)
  const first = terminal.output()
  assert.ok(first.includes('\x1b[38;2;165;168;255m'))
  assert.ok(first.includes('\x1b[38;2;238;240;255m'))

  terminal.reset()
  state = applyEvent(state, { type: 'animation.frame', frame: 2 })
  renderer.render(state)
  const second = terminal.output()
  assert.notEqual(first, second)
  assert.ok(second.includes('\x1b[38;2;238;240;255m'))
})

test('fullscreen: Working 行有流光高亮', () => {
  const terminal = resizableTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'busy', busy: true })
  renderer.render(state)

  const rows = renderedRows(terminal)
  const working = rows.findIndex((row) => row.includes('Working'))
  assert.ok(working > 0)
  assert.equal(rows[working - 1], '         │')
  assert.ok(rows[working]?.startsWith('         └ - Working'))

  terminal.reset()
  state = applyEvent(state, { type: 'animation.frame', frame: 2 })
  renderer.render(state)
  const output = terminal.output()
  assert.ok(stripControl(output).includes('Working'))
  assert.ok(output.includes('\x1b[38;2;255;193;107m'))
})

test('fullscreen: 模型尚未回答时 Working 显示在新开的 Agent 栏下', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  let state = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: 'hello' })
  state = applyEvent(state, { type: 'busy', busy: true })
  renderer.render(state)

  const rows = renderedRows(terminal)
  const user = rows.findIndex((row) => row.includes('> hello'))
  const opener = rows.findIndex(
    (row) => row.trimStart().startsWith('Agent') && row.includes('◆'),
  )
  const working = rows.findIndex((row) => row.includes('Working'))
  assert.ok(user >= 0 && opener > user && working > opener)
  assert.ok(rows.slice(user + 1, opener).every((row) => row === ''))
  assert.equal(rows[working - 1], '         │')
  assert.ok(rows[working]?.startsWith('         └ - Working'))

  const answeredTerminal = fakeTerminal(80, 18)
  const answeredRenderer = createRenderer(answeredTerminal, {
    color: false,
    layout: { language: 'en' },
  })
  let answered = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: 'hello' })
  answered = applyEvent(answered, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a', text: 'Hi' })
  answered = applyEvent(answered, { type: 'busy', busy: true })
  answeredRenderer.render(answered)
  const openers = renderedRows(answeredTerminal).filter(
    (row) => row.trimStart().startsWith('Agent') && row.includes('◆'),
  )
  assert.equal(openers.length, 1)
  renderer.close()
  answeredRenderer.close()
})

test('classic: 模型尚未回答时 Working 显示在新开的 Agent 栏下', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  let state = applyEvent(initialState(), { type: 'block.append', kind: 'user', text: 'hello' })
  state = applyEvent(state, { type: 'busy', busy: true })
  renderer.render(state)

  const rows = stripControl(terminal.output()).split(/\r?\n/).map((row) => row.trimEnd())
  const user = rows.findIndex((row) => row.includes('> hello'))
  const opener = rows.findIndex(
    (row) => row.trimStart().startsWith('Agent') && row.includes('◆'),
  )
  const working = rows.findIndex((row) => row.includes('Working'))
  assert.ok(user >= 0 && opener > user && working > opener)
  assert.equal(rows[working - 1], '         │')
  assert.ok(rows[working]?.startsWith('         └ - Working'))
  renderer.close()
})

test('statusline: effort 是独立热区', () => {
  const terminal = resizableTerminal(120, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'effort', effort: 'medium' })
  renderer.render(state)

  const row = terminal.rows - 1
  let found = false
  for (let x = 1; x <= 120; x += 1) {
    if (renderer.hit(x, row) === 'effort') {
      found = true
      break
    }
  }
  assert.ok(found)
})

test('tabs: 状态面板显示标签栏并返回点击热区', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal)
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '状态',
      lines: ['内容'],
      tabs: ['概览', '插件', 'MCP'],
      tabIndex: 1,
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('概览'))
  assert.ok(visible.includes('插件'))
  assert.ok(visible.includes('MCP'))
  assert.ok(visible.includes('内容'))

  let hit: number | null = null
  for (let y = 1; y <= 18 && hit === null; y += 1) {
    for (let x = 1; x <= 80; x += 1) {
      const value = renderer.hitTab(x, y)
      if (value !== null) {
        hit = value
        break
      }
    }
  }
  assert.notEqual(hit, null)
})

test('modal: 经典视图的弹窗在底部交互区渲染，不切换全屏也不接管鼠标', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  let state = applyEvent(initialState(), { type: 'block.append', kind: 'user', text: 'kept in scrollback' })
  renderer.render(state)
  assert.ok(stripControl(terminal.output()).includes('kept in scrollback'))
  const committed = terminal.output().length
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: 'Models',
      lines: ['> gpt-4', '  claude'],
      selected: 0,
      selectCount: 2,
      pinned: 1,
      reserve: 1,
      dismissible: true,
    },
  })
  renderer.render(state)
  const raw = terminal.output().slice(committed)
  assert.ok(!terminal.output().includes('\x1b[?1049h'))
  assert.ok(!terminal.output().includes('\x1b[?1003h'))
  assert.ok(!terminal.output().includes('\x1b[?1006h'))
  const visible = stripControl(raw)
  assert.ok(raw.includes('\x1b[?80h'))
  assert.ok(visible.includes('Models'))
  assert.ok(visible.includes('gpt-4'))
  assert.ok(!visible.includes('kept in scrollback'), '打开弹窗不重写已提交历史')
  assert.equal(renderer.hitList(3, 10), null)
})

test('classic: 发送后回到底部触发原生跟随并重绘交互区；全屏下不重复写', () => {
  const terminal = resizableTerminal(60, 16)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  let state = applyEvent(initialState(), { type: 'status', status: { model: 'echo' } })
  renderer.render(state)
  terminal.reset()
  renderer.scrollToBottom()
  const delta = terminal.output()
  assert.ok(delta.includes('\x1b[?80h'))
  assert.ok(delta.includes('\x1b[?80l'))
  assert.ok(stripControl(delta).includes('manual'))
  assert.ok(!delta.includes('\x1b[?1049h'))
  assert.ok(!delta.includes('\x1b[?1003h'))

  terminal.reset()
  state = applyEvent(state, { type: 'mode', mode: 'fullscreen' })
  renderer.render(state)
  terminal.reset()
  renderer.scrollToBottom()
  assert.equal(terminal.output(), '')
  renderer.close()
})

test('classic: 原生滚动与选择：不启用应用内命中区、悬停或滚动视口', () => {
  const terminal = fakeTerminal(80, 26)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('inline')
  state = applyEvent(state, { type: 'status', status: { model: 'echo' } })
  for (let index = 0; index < 40; index += 1) {
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: `line-${index}` })
  }
  renderer.render(state)
  assert.ok(!terminal.output().includes('\x1b[?1049h'))
  assert.ok(!terminal.output().includes('\x1b[?1003h'))
  assert.equal(renderer.hit(2, 20), null)
  assert.equal(renderer.hitList(3, 20), null)
  assert.equal(renderer.beginSelection(3, 20), false)
  assert.equal(renderer.scrollLimit(), 0)

  const before = terminal.output()
  renderer.hover(2, 20)
  assert.equal(terminal.output(), before)
  state = applyEvent(state, { type: 'scroll', scroll: 40 })
  renderer.render(state)
  assert.equal(terminal.output(), before, '滚动交给终端原生滚动缓冲区')
})

test('classic/fullscreen: 弹窗在两个模式间切换时只换屏幕策略，内容保持', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  let state = initialState('inline')
  state = applyEvent(state, {
    type: 'modal',
    modal: { title: 'Models', lines: ['gpt-4'], pinned: 1, reserve: 1, dismissible: true },
  })
  renderer.render(state)
  assert.ok(!terminal.output().includes('\x1b[?1049h'))

  const before = terminal.output().length
  state = applyEvent(state, { type: 'mode', mode: 'fullscreen' })
  renderer.render(state)
  const toFullscreen = terminal.output().slice(before)
  assert.ok(toFullscreen.includes('\x1b[?1049h'))
  assert.ok(stripControl(toFullscreen).includes('Models'))

  const beforeBack = terminal.output().length
  state = applyEvent(state, { type: 'mode', mode: 'inline' })
  renderer.render(state)
  const back = terminal.output().slice(beforeBack)
  assert.ok(back.includes('\x1b[?1049l'))
  assert.ok(!back.includes('\x1b[?1049h'))
  assert.ok(stripControl(back).includes('Models'))
})

test('modal: 长内容从顶部开始显示', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal)
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: Array.from({ length: 40 }, (_, index) => `line-${index}`),
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('line-0'))
  assert.ok(!visible.includes('line-39'))
})

test('panel: 消息在上、标签面板在中、输入框在下', () => {
  const terminal = fakeTerminal(80, 24)
  const renderer = createRenderer(terminal)
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '上面的消息' })
  state = applyEvent(state, {
    type: 'modal',
    modal: { title: '插件', lines: ['面板内容'], tabs: ['已安装', '运行'], tabIndex: 0 },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  const message = visible.indexOf('上面的消息')
  const panel = visible.indexOf('面板内容')
  const input = visible.indexOf('╭')
  assert.ok(message >= 0)
  assert.ok(panel > message)
  assert.ok(input > panel)
})

test('panel: 搜索行可见且可点', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal)
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: ['A', 'B'],
      tabs: ['通用', '插件'],
      tabIndex: 0,
      search: 'mcp',
      searchActive: true,
      searchPlaceholder: '搜索设置',
    },
  })
  renderer.render(state)
  assert.ok(stripControl(terminal.output()).includes('mcp'))

  let found = false
  for (let y = 1; y <= 18 && !found; y += 1) {
    found = renderer.hitSearch(5, y)
  }
  assert.equal(found, true)
})

test('search: 聚焦空搜索时占位符保持暗色，光标在占位符之前', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: ['A', 'B'],
      search: '',
      searchActive: true,
      searchPlaceholder: '搜索设置',
      pinned: 3,
      reserve: 1,
    },
  })
  renderer.render(state)

  const raw = terminal.output()
  const cursor = raw.indexOf('\x1b[7m')
  const placeholder = raw.indexOf('搜索设置')
  assert.ok(raw.includes('\x1b[2m搜索设置'))
  assert.ok(cursor >= 0)
  assert.ok(placeholder > cursor)
})

test('search: 有输入时文字保持默认色，光标跟在文字后', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: ['A', 'B'],
      search: 'mcp',
      searchActive: true,
      searchPlaceholder: '搜索设置',
      pinned: 3,
      reserve: 1,
    },
  })
  renderer.render(state)

  const raw = terminal.output()
  assert.ok(raw.includes('mcp\x1b[7m'))
  assert.ok(!raw.includes('\x1b[2mmcp'))
})

test('fullscreen: welcome box appears when there are no messages', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)
  renderer.render(initialState('fullscreen'))

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('xation'))
  assert.ok(visible.includes('模型'))
})

test('modal: danger lines are painted red', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: 'danger',
      lines: ['keep', 'Continue, I understand the risk'],
      selected: 1,
      dangerLines: [1],
    },
  })
  renderer.render(state)
  assert.ok(terminal.output().includes('\x1b[38;2;224;108;117m'))
})

test('fullscreen: accent color is emitted when color is enabled', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal, { color: true })
  renderer.render(initialState('fullscreen'))

  assert.ok(terminal.output().includes('\x1b[38;2;205;130;110m'))
})

test('fullscreen: working line shows elapsed time and tokens', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'busy', busy: true })
  state = applyEvent(state, { type: 'status', status: { elapsedMs: 63_000, tokens: 286 } })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('Working…'))
  assert.ok(visible.includes('(1m 3s · 286 tok)'))
})

test('fullscreen: messages are separated by a blank line', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '第一句' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: '第二句' })
  renderer.render(state)

  const raw = terminal.output()
  const rowOf = (text: string): number => {
    const index = raw.indexOf(text)
    const matches = [...raw.slice(0, index).matchAll(/\x1b\[(\d+);1H/g)]
    return Number(matches.at(-1)?.[1] ?? 0)
  }

  assert.equal(rowOf('第二句') - rowOf('第一句'), 2)
})

test('fullscreen: worked summary branches from the end of the agent message', () => {
  const terminal = fakeTerminal(80, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '你好' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: '完成' })
  state = applyEvent(state, { type: 'block.end', id: 'a1' })
  state = applyEvent(state, { type: 'block.append', kind: 'worked', text: 'Worked for 3m 4s, took 3465 tok.' })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('         │'))
  assert.ok(visible.includes('         └ ◆ Worked for 3m 4s, took 3465 tok.'))
  assert.ok(rowOf(terminal.output(), '└ ◆ Worked') > rowOf(terminal.output(), '完成'))
  assert.ok(terminal.output().includes('\x1b[38;2;205;130;110m◆ '))
  assert.ok(terminal.output().includes('\x1b[38;2;110;110;110mWorked for 3m 4s, took \x1b[39m'))
  assert.ok(terminal.output().includes('\x1b[38;2;205;130;110m3465 tok\x1b[39m'))
})

test('fullscreen: Working spinner aligns with Worked branch', () => {
  const workingTerminal = fakeTerminal(80, 18)
  const workingRenderer = createRenderer(workingTerminal, {
    color: false,
    layout: { language: 'en' },
  })
  let workingState = initialState('fullscreen')
  workingState = applyEvent(workingState, { type: 'block.append', kind: 'user', text: 'task' })
  workingState = applyEvent(workingState, {
    type: 'block.delta', kind: 'assistant', skipEmptyStart: true,
    id: 'a1',
    text: 'working',
  })
  workingState = applyEvent(workingState, { type: 'busy', busy: true })
  workingRenderer.render(workingState)

  const workedTerminal = fakeTerminal(80, 18)
  const workedRenderer = createRenderer(workedTerminal, {
    color: false,
    layout: { language: 'en' },
  })
  let workedState = initialState('fullscreen')
  workedState = applyEvent(workedState, { type: 'block.append', kind: 'user', text: 'task' })
  workedState = applyEvent(workedState, {
    type: 'block.delta', kind: 'assistant', skipEmptyStart: true,
    id: 'a1',
    text: 'done',
  })
  workedState = applyEvent(workedState, { type: 'block.end', id: 'a1' })
  workedState = applyEvent(workedState, {
    type: 'block.append', kind: 'worked',
    text: 'Worked for 1s, took 1 tok.',
  })
  workedRenderer.render(workedState)

  const workingRows = renderedRows(workingTerminal)
  const workedRows = renderedRows(workedTerminal)
  const working = workingRows.findIndex((row) => row.includes('Working'))
  const worked = workedRows.findIndex((row) => row.includes('Worked'))
  assert.ok(working > 0 && worked > 0)
  assert.ok(workingRows[working - 2]?.includes('◆ working'))
  assert.equal(workingRows[working - 1], '         │')
  assert.equal(workingRows[working]?.indexOf('-'), workedRows[worked]?.indexOf('◆'))
  assert.equal(
    workingRows[working]?.indexOf('Working'),
    workedRows[worked]?.indexOf('Worked'),
  )
})

test('compaction: 自动压缩替代 Working，无颜色也转动，结束后图标保持静止', () => {
  const terminal = resizableTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'zh-CN' } })
  let state = applyEvent(initialState('fullscreen'), { type: 'busy', busy: true })
  state = applyEvent(state, { type: 'compaction', compaction: { phase: 'running' } })
  renderer.render(state)
  assert.match(terminal.output(), /◌ 正在压缩上下文/)
  assert.doesNotMatch(terminal.output(), /Working/)
  terminal.reset()
  state = applyEvent(state, { type: 'animation.frame', frame: 1 })
  renderer.render(state)
  assert.match(terminal.output(), /◔ 正在压缩上下文/)
  for (const [phase, symbol] of [['done', '✓'], ['failed', '⚠'], ['interrupted', '■']] as const) {
    terminal.reset()
    state = applyEvent(state, { type: 'compaction', compaction: { phase } })
    renderer.render(state)
    assert.ok(terminal.output().includes(symbol))
    assert.doesNotMatch(terminal.output(), /◔/)
  }
  assert.equal(state.messages.length, 0)
  renderer.close()
})

test('compaction: 经典视图也走统一框架刷新，取消后恢复输入行', () => {
  const terminal = resizableTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  let state = applyEvent(initialState(), { type: 'compaction', compaction: { phase: 'running' } })
  renderer.render(state)
  assert.match(stripControl(terminal.output()), /◌ Compacting context/)
  terminal.reset()
  state = applyEvent(state, { type: 'animation.frame', frame: 2 })
  renderer.render(state)
  assert.match(stripControl(terminal.output()), /◑ Compacting context/)
  state = applyEvent(state, { type: 'compaction', compaction: { phase: 'interrupted' } })
  renderer.render(state)
  assert.match(stripControl(terminal.output()), /■ Compaction interrupted/)
  terminal.reset()
  renderer.render(applyEvent(state, { type: 'compaction', compaction: null }))
  assert.match(stripControl(terminal.output()), /> /)
  renderer.close()
})

test('compaction: 树末尾显示独立 spinner，不进入消息历史', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  let state = applyEvent(initialState('fullscreen'), { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: 'before' })
  state = applyEvent(state, { type: 'compaction', compaction: { phase: 'running' } })
  renderer.render(state)
  const rows = renderedRows(terminal)
  assert.ok(rows.some(row => row.includes('Compacting context')))
  assert.ok(rows.some(row => row.includes('◌') || row.includes('-') || row.includes('\\')))
  assert.equal(state.messages.length, 1)
  state = applyEvent(state, { type: 'compaction', compaction: { phase: 'done', text: 'Compacted 3 messages' } })
  renderer.render(state)
  assert.ok(renderedRows(terminal).some(row => row.includes('Compacted 3 messages')))
  renderer.close()
})

test('fullscreen: 无模型输出时中断仍显示助手树和中断结束节点', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, {
    color: true,
    layout: { language: 'en' },
  })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '你好' })
  state = applyEvent(state, {
    type: 'block.append', kind: 'interrupted', sealLive: true,
    text: 'Interrupted after 0s, took 0 tok.',
  })
  renderer.render(state)

  const rows = renderedRows(terminal)
  const opener = rows.findIndex(
    (row) => row.trimStart().startsWith('Agent') && row.includes('◆'),
  )
  const ending = rows.findIndex((row) =>
    row.includes('Interrupted after 0s, took 0 tok.'),
  )
  assert.ok(opener >= 0)
  assert.ok(ending > opener)
  assert.equal(rows[ending - 1], '         │')
  assert.ok(rows[ending]?.startsWith('         └ ■ Interrupted after'))
  assert.ok(terminal.output().includes('\x1b[38;2;205;130;110m■ '))
  assert.ok(!rows.some((row) => row.includes('Working')))
  renderer.close()
})

test('fullscreen: 已有输出后中断不重复打开助手树', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, {
    color: false,
    layout: { language: 'en' },
  })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '你好' })
  state = applyEvent(state, {
    type: 'block.delta', kind: 'assistant', skipEmptyStart: true,
    id: 'a1',
    text: '先看一部分',
  })
  state = applyEvent(state, {
    type: 'block.append', kind: 'interrupted', sealLive: true,
    text: 'Interrupted after 2s, took 3 tok.',
  })
  renderer.render(state)

  const rows = renderedRows(terminal)
  const openers = rows.filter(
    (row) => row.trimStart().startsWith('Agent') && row.includes('◆'),
  )
  const partial = rows.findIndex((row) => row.includes('◆ 先看一部分'))
  const ending = rows.findIndex((row) =>
    row.includes('Interrupted after 2s, took 3 tok.'),
  )
  assert.equal(openers.length, 1)
  assert.ok(partial >= 0 && ending > partial)
  assert.ok(rows[ending]?.startsWith('         └ ■ Interrupted after'))
  renderer.close()
})

test('fullscreen: 消息区与补全和输入区之间保留一行间距', () => {
  const terminal = fakeTerminal(100, 20)
  const renderer = createRenderer(terminal, {
    color: false,
    colors: MARGIN_LIGHT_COLORS,
  })
  let state = initialState('fullscreen')
  for (let index = 0; index < 30; index += 1) {
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: `line-${index}` })
  }
  state = applyEvent(state, { type: 'input', text: '/' })
  renderer.render(state)

  const rows = renderedRows(terminal)
  const firstSuggestion = rows.findIndex((row) => row.includes('/help'))
  assert.ok(firstSuggestion > 1)
  assert.equal(rows[firstSuggestion - 1], '')
  assert.ok(rows[firstSuggestion - 2]?.includes('line-29'))
})

test('fullscreen: 消息区与配置面板之间保留一行间距', () => {
  const terminal = fakeTerminal(100, 20)
  const renderer = createRenderer(terminal, {
    color: false,
    colors: MARGIN_LIGHT_COLORS,
  })
  let state = initialState('fullscreen')
  for (let index = 0; index < 30; index += 1) {
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: `line-${index}` })
  }
  state = applyEvent(state, {
    type: 'modal',
    modal: { title: '设置', lines: ['主题  深色'] },
  })
  renderer.render(state)

  const rows = renderedRows(terminal)
  const panel = rows.findIndex((row) => row.includes('— 设置 —'))
  assert.ok(panel > 1)
  assert.equal(rows[panel - 1], '')
  assert.ok(rows[panel - 2]?.includes('line-29'))
})

function rowOf(raw: string, text: string): number {
  const index = raw.indexOf(text)
  const matches = [...raw.slice(0, index).matchAll(/\x1b\[(\d+);1H/g)]
  return Number(matches.at(-1)?.[1] ?? 0)
}

test('layout: compact spacing removes the blank line between messages', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal, { layout: { spacing: 0 } })

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '第一句' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: '第二句' })
  renderer.render(state)

  assert.equal(rowOf(terminal.output(), '第二句') - rowOf(terminal.output(), '第一句'), 1)
})

test('layout: banner can be turned off', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal, { layout: { banner: false } })
  renderer.render(initialState('fullscreen'))

  assert.ok(!stripControl(terminal.output()).includes('xation'))
})

test('layout: custom prompt is used in the input box', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal, { layout: { prompt: 'λ ' } })
  renderer.render(initialState('fullscreen'))

  assert.ok(stripControl(terminal.output()).includes('λ '))
})

test('layout: working format substitutes time and tokens', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal, { layout: { workingFormat: '工作中 {time} {tokens}' } })

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'busy', busy: true })
  state = applyEvent(state, { type: 'status', status: { elapsedMs: 63_000, tokens: 286 } })
  renderer.render(state)

  assert.ok(stripControl(terminal.output()).includes('工作中 1m 3s 286'))
})

test('colors: mono palette does not emit the brand 256 color', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal, { colors: MONO_COLORS })
  renderer.render(initialState('fullscreen'))

  const raw = terminal.output()
  assert.ok(!raw.includes('\x1b[38;5;209m'))
  assert.ok(raw.includes('\x1b[97m'))
})

function statusState(): ReturnType<typeof initialState> {
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'status', status: { mode: 'auto', model: 'm' } })
  state = applyEvent(state, { type: 'effort', effort: 'high' })
  state = applyEvent(state, {
    type: 'usage',
    inputTokens: 420,
    outputTokens: 30,
    contextWindow: 1000,
    sessionTokens: 1234,
  })
  return state
}

test('statusline: 宽屏显示上下文、effort、token、模型', () => {
  const terminal = fakeTerminal(80, 16)
  const renderer = createRenderer(terminal)
  renderer.render(statusState())

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('ctx 42%'))
  assert.ok(visible.includes('high'))
  assert.ok(visible.includes('1234'))
  assert.ok(visible.includes('m'))
})

test('statusline: 完整工作区路径位于右对齐区最左侧并以圆点分隔', () => {
  const terminal = fakeTerminal(120, 16)
  const renderer = createRenderer(terminal, { color: false })
  const cwd = '/Volumes/Netac US9/!Projects/Agent'
  let state = applyEvent(statusState(), { type: 'cwd', text: cwd })
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'hello' })
  renderer.render(state)

  const status = [...terminal.output().matchAll(/\x1b\[(\d+);1H\x1b\[K([^\x1b]*)/g)]
    .find((row) => Number(row[1]) === terminal.rows - 1)?.[2] ?? ''
  assert.ok(status.includes(`${cwd} · ctx 42% · high · 1234 tok · m`))
})

test('statusline: 完整工作区路径放不下时不挤掉 effort', () => {
  const terminal = fakeTerminal(40, 16)
  const renderer = createRenderer(terminal, { color: false })
  const cwd = '/a/very/long/workspace/path/that/does/not/fit'
  let state = applyEvent(statusState(), { type: 'cwd', text: cwd })
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'hello' })
  renderer.render(state)

  const status = [...terminal.output().matchAll(/\x1b\[(\d+);1H\x1b\[K([^\x1b]*)/g)]
    .find((row) => Number(row[1]) === terminal.rows - 1)?.[2] ?? ''
  assert.ok(!status.includes(cwd))
  assert.ok(status.includes('high'))
})

test('statusline: tok、ctx 与 cwd 正常状态统一使用品牌色', () => {
  const terminal = fakeTerminal(80, 16)
  const renderer = createRenderer(terminal, { color: true, colors: MARGIN_DARK_COLORS })
  const cwd = '/work/studio'
  renderer.render(applyEvent(statusState(), { type: 'cwd', text: cwd }))

  const raw = terminal.output()
  assert.ok(raw.includes(`\x1b[${MARGIN_DARK_COLORS.accent}m${cwd}`))
  assert.ok(!raw.includes(`\x1b[${MARGIN_DARK_COLORS.muted}m${cwd}`))
  assert.ok(raw.includes(`\x1b[${MARGIN_DARK_COLORS.accent}mctx 42%`))
  assert.ok(raw.includes(`\x1b[${MARGIN_DARK_COLORS.accent}m1234 tok`))
  assert.ok(!raw.includes(`\x1b[${MARGIN_DARK_COLORS.red}mctx 42%`))
  assert.ok(!raw.includes(`\x1b[${MARGIN_DARK_COLORS.splash}mctx 42%`))
})

test('statusline: 弹窗打开时不可切换项目不再显示悬停反馈', () => {
  const terminal = resizableTerminal(100, 24)
  const renderer = createRenderer(terminal, {
    color: true,
    colors: MARGIN_DARK_COLORS,
  })
  let state = applyEvent(statusState(), { type: 'effort', effort: null })
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'hello' })
  renderer.render(state)

  const statusRow = Array.from({ length: terminal.rows }, (_, index) => index + 1).find(
    (y) => renderer.hit(2, y) === 'mode',
  )
  assert.ok(statusRow !== undefined)

  terminal.reset()
  renderer.hover(2, statusRow)
  assert.ok(terminal.output().includes('\x1b[1m'))

  state = applyEvent(state, {
    type: 'modal',
    modal: { title: '设置', lines: ['内容'], selectCount: 1 },
  })
  terminal.reset()
  renderer.render(state)
  assert.equal(renderer.hit(2, statusRow), null)

  const prefix = `\x1b[${statusRow};1H\x1b[K`
  const raw = terminal.output()
  const start = raw.indexOf(prefix)
  assert.ok(start >= 0)
  const nextRow = raw.indexOf(`\x1b[${statusRow + 1};1H`, start + prefix.length)
  const status = raw.slice(start + prefix.length, nextRow < 0 ? undefined : nextRow)
  assert.ok(!status.includes('\x1b[1m'))
})

test('statusline: ctx 达到压缩线后整段随机速度加亮变暗，不使用错误红', () => {
  const terminal = resizableTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: true, colors: MARGIN_DARK_COLORS })
  let state = statusState()
  state = applyEvent(state, { type: 'context.threshold', compactionPct: 80 })
  state = applyEvent(state, {
    type: 'usage',
    inputTokens: 800,
    outputTokens: 30,
    contextWindow: 1000,
    sessionTokens: 1234,
  })

  const accent = `\x1b[${MARGIN_DARK_COLORS.accent}m`
  const splash = `\x1b[${MARGIN_DARK_COLORS.splash}m`
  const red = `\x1b[${MARGIN_DARK_COLORS.red}m`
  const phases: Array<'bright' | 'dim'> = []
  for (let frame = 0; frame < 18; frame += 1) {
    terminal.reset()
    state = applyEvent(state, { type: 'animation.frame', frame })
    renderer.render(state)
    const output = terminal.output()
    assert.ok(!output.includes(red), `frame ${frame} 不应出现错误红`)
    assert.ok(output.includes(`${accent}1234 tok`))
    if (output.includes(`\x1b[1m${splash}ctx 80%`)) {
      phases.push('bright')
    } else {
      assert.ok(output.includes(`\x1b[2m${accent}ctx 80%`), `frame ${frame} 缺少加亮或变暗状态`)
      phases.push('dim')
    }
  }

  assert.ok(phases.includes('bright'))
  assert.ok(phases.includes('dim'))
  const runs: Array<{ readonly phase: 'bright' | 'dim'; length: number }> = []
  for (const phase of phases) {
    const last = runs.at(-1)
    if (last?.phase === phase) last.length += 1
    else runs.push({ phase, length: 1 })
  }
  const durations = runs.slice(0, -1).map((run) => run.length)
  assert.ok(
    new Set(durations).size >= 2,
    `亮暗持续时间应随机变化：${runs.map((run) => `${run.phase}:${run.length}`).join(',')}`,
  )
})

test('statusline: 变窄时按上下文→effort→token→模型丢项', () => {
  const narrow = fakeTerminal(32, 16)
  const narrowRenderer = createRenderer(narrow)
  narrowRenderer.render(statusState())
  const visibleNarrow = stripControl(narrow.output())
  assert.ok(visibleNarrow.includes('ctx 42%'))
  assert.ok(visibleNarrow.includes('high'))
  assert.ok(visibleNarrow.includes('1234'))
  assert.ok(!visibleNarrow.includes('· m'))

  const tiny = fakeTerminal(16, 16)
  const tinyRenderer = createRenderer(tiny)
  tinyRenderer.render(statusState())
  const visibleTiny = stripControl(tiny.output())
  assert.ok(visibleTiny.includes('ctx 42%'))
  assert.ok(!visibleTiny.includes('high'))
  assert.ok(!visibleTiny.includes('tok'))
})

test('statusline: 点模式与模型返回热区', () => {
  const terminal = fakeTerminal(80, 16)
  const renderer = createRenderer(terminal)
  renderer.render(statusState())

  const lines = terminal.output().split('\x1b[15;1H')
  const statusText = stripControl(lines[1] ?? '')
  const modelColumn = statusText.lastIndexOf('m')

  assert.equal(renderer.hit(2, 15), 'mode')
  assert.equal(renderer.hit(modelColumn + 1, 15), 'model')
  assert.equal(renderer.hit(2, 14), null)
})

test('settings: 选中行带指针与底色', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: { title: '设置', lines: ['主题  claude', '间距  comfortable'], selected: 1 },
  })
  renderer.render(state)

  const raw = terminal.output()
  assert.ok(raw.includes('\x1b[48;2;48;34;29m'))
  assert.ok(stripControl(raw).includes('> 间距'))
})

test('setup: 提供商页显示指针与选项', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal)

  let state = initialState('inline')
  state = applyEvent(state, {
    type: 'setup',
    setup: {
      phase: 'provider',
      presets: [
        { id: 'openai', label: 'OpenAI 兼容' },
        { id: 'custom', label: '自定义' },
      ],
      presetIndex: 1,
      fields: [],
      fieldIndex: 0,
      message: null,
    },
  })
  renderer.render(state)

  const raw = terminal.output()
  assert.ok(!raw.includes('\x1b[?1049h'))
  const visible = stripControl(raw)
  assert.ok(visible.includes('连接模型'))
  assert.ok(visible.includes('> 自定义'))
  assert.ok(visible.includes('↑↓ 选择'))
})

test('setup: 凭据页遮住密钥并显示当前输入', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'setup',
    setup: {
      phase: 'credentials',
      presets: [],
      presetIndex: 0,
      fields: [
        { key: 'model.baseUrl', label: 'API 地址', value: 'https://a', secret: false },
        { key: 'model.apiKey', label: 'API 密钥', value: 'secret-key', secret: true },
        { key: 'model.model', label: '模型名', value: 'm', secret: false },
      ],
      fieldIndex: 1,
      message: null,
    },
  })
  state = applyEvent(state, { type: 'input', text: 'secret-key' })
  state = applyEvent(state, { type: 'cursor', cursor: 10 })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('API 密钥'))
  assert.ok(visible.includes('**********'))
  assert.ok(!visible.includes('secret-key'))
  assert.ok(visible.includes('API 地址'))
  assert.deepEqual(renderer.hitList(7, 7), { area: 'setup', index: 0 })
  assert.deepEqual(renderer.hitList(7, 9), { area: 'setup', index: 2 })
})

test('link hit: 点击 Markdown 链接返回 URL', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: '[文档](https://example.com)' })
  renderer.render(state)

  const raw = terminal.output()
  const before = raw.slice(0, raw.indexOf('文档'))
  const rows = [...before.matchAll(/\x1b\[(\d+);1H/g)]
  const row = Number(rows.at(-1)?.[1] ?? 0)
  assert.ok(row > 0)
  assert.equal(renderer.hitLink(3, row), 'https://example.com')
  assert.equal(renderer.hitLink(1, row), null)
})

test('tool card: 默认折叠，展开后显示完整输出', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'tool', title: 'read', text: '文件内容\n第二行' })
  renderer.render(state)
  let visible = stripControl(terminal.output())
  assert.ok(visible.includes('read'))
  assert.ok(visible.includes('点击或 Ctrl+E 展开'))
  assert.ok(!visible.includes('2 行'))
  assert.ok(!visible.includes('第二行'))

  const before = terminal.output().length
  state = applyEvent(state, { type: 'expand.tools', expanded: true })
  renderer.render(state)
  visible = stripControl(terminal.output().slice(before))
  assert.ok(visible.includes('第二行'))
  assert.ok(visible.includes('点击收起'))
})

test('tool card: 点击卡片热区返回消息 id', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'tool', title: 'read', text: '文件内容' })
  renderer.render(state)

  let row = 0
  for (let y = 1; y <= 16; y += 1) {
    if (renderer.hitCard(5, y) !== null) {
      row = y
      break
    }
  }

  assert.ok(row > 0)
  assert.equal(renderer.hitCard(5, row), 'tool-0')
  assert.equal(renderer.hitCard(5, 16), null)
})

test('cards: 悬停高亮随鼠标离开消失，键盘焦点独立保留', () => {
  const terminal = resizableTerminal(88, 24)
  const renderer = createRenderer(terminal, {
    color: true,
    colors: MARGIN_DARK_COLORS,
  })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'check' })
  state = applyEvent(state, { type: 'block.append', kind: 'tool', title: 'Read', text: 'detail' })
  renderer.render(state)

  const row = Array.from({ length: 24 }, (_, index) => index + 1).find(
    (y) => renderer.hitCard(10, y) === 'tool-1',
  )
  assert.ok(row)

  renderer.hover(10, row)
  assert.ok(terminal.output().includes(`\x1b[${MARGIN_DARK_COLORS.surfaceStrong}m`))

  terminal.reset()
  renderer.clearHover()
  assert.ok(!terminal.output().includes(`\x1b[${MARGIN_DARK_COLORS.surfaceStrong}m`))

  terminal.reset()
  state = applyEvent(state, { type: 'focus.card', index: 1 })
  renderer.render(state)
  assert.ok(terminal.output().includes(`\x1b[${MARGIN_DARK_COLORS.surfaceStrong}m`))
})

test('transcript: 全屏显示历史消息并支持滚动', () => {  const terminal = fakeTerminal(50, 10)
  const renderer = createRenderer(terminal)

  let state = initialState('inline')
  for (let index = 0; index < 20; index += 1) {
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: `第 ${index} 条` })
  }
  state = applyEvent(state, { type: 'transcript', open: true })
  renderer.render(state)

  let visible = stripControl(terminal.output())
  assert.ok(visible.includes('转录'))
  assert.ok(visible.includes('第 19 条'))
  assert.ok(visible.includes('Ctrl+O'))

  const before = terminal.output().length
  state = applyEvent(state, { type: 'transcript.scroll', scroll: 10 })
  renderer.render(state)
  visible = stripControl(terminal.output().slice(before))
  assert.ok(visible.includes('第 12 条') || visible.includes('第 13 条'))
  assert.ok(!visible.includes('第 19 条'))
})

test('setup: 信任目录页显示路径与两个选项', () => {  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal)

  const state = applyEvent(initialState('fullscreen'), {
    type: 'setup',
    setup: {
      phase: 'trust',
      presets: [],
      presetIndex: 0,
      fields: [],
      fieldIndex: 0,
      message: 'F:/project',
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('是否信任这个目录'))
  assert.ok(visible.includes('F:/project'))
  assert.ok(visible.includes('> 是，信任并继续'))
  assert.ok(visible.includes('否，退出'))
  assert.ok(visible.includes('Enter 确认'))
})

test('fullscreen: 英文引导与转录使用统一词表', () => {
  const setupTerminal = fakeTerminal(60, 18)
  const setupRenderer = createRenderer(setupTerminal, {
    color: false,
    layout: { language: 'en' },
  })
  setupRenderer.render(
    applyEvent(initialState('fullscreen'), {
      type: 'setup',
      setup: {
        phase: 'trust',
        presets: [],
        presetIndex: 0,
        fields: [],
        fieldIndex: 0,
        message: '/work',
      },
    }),
  )
  const setupVisible = stripControl(setupTerminal.output())
  assert.ok(setupVisible.includes('Connect model'))
  assert.ok(setupVisible.includes('Trust this directory?'))
  assert.ok(setupVisible.includes('Yes, trust and continue'))
  setupRenderer.close()

  const transcriptTerminal = fakeTerminal(60, 14)
  const transcriptRenderer = createRenderer(transcriptTerminal, {
    color: false,
    layout: { language: 'en' },
  })
  let transcriptState = applyEvent(initialState('fullscreen'), {
    type: 'block.append', kind: 'user',
    text: 'hello',
  })
  transcriptState = applyEvent(transcriptState, { type: 'transcript', open: true })
  transcriptRenderer.render(transcriptState)
  const transcriptVisible = stripControl(transcriptTerminal.output())
  assert.ok(transcriptVisible.includes('Transcript'))
  assert.ok(transcriptVisible.includes('1 message'))
  assert.ok(transcriptVisible.includes('Ctrl+O / Esc Back'))
  transcriptRenderer.close()
})

test('setup: 失败页显示原因和重试提示', () => {  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal)

  const state = applyEvent(initialState('fullscreen'), {
    type: 'setup',
    setup: {
      phase: 'failed',
      presets: [],
      presetIndex: 0,
      fields: [],
      fieldIndex: 0,
      message: '401 密钥无效',
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('连接失败'))
  assert.ok(visible.includes('密钥无效'))
  assert.ok(visible.includes('> 重试'))
  assert.ok(visible.includes('  修改'))
  assert.ok(visible.includes('↑↓ 选择'))
})

test('setup: 首次引导的验证确认页保持显示 6 步进度条', () => {
  const terminal = fakeTerminal(96, 18)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'zh-CN' } })

  const state = applyEvent(initialState('fullscreen'), {
    type: 'setup',
    setup: {
      phase: 'review',
      presets: [],
      presetIndex: 0,
      fields: [{ key: 'name', label: '提供商名称', value: 'OpenAI', secret: false }],
      fieldIndex: 0,
      message: '找到 2 个模型',
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('✓ 语言'))
  assert.ok(visible.includes('✓ 偏好'))
  assert.ok(visible.includes('✓ 信任'))
  assert.ok(visible.includes('6 验证'))
  renderer.close()
})

test('fullscreen: 内容从顶部开始向下排列，不贴底', () => {
  const terminal = fakeTerminal(50, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '你好' })
  renderer.render(state)

  const rows = terminal.output().split(/\x1b\[\d+;1H/)
  const row = rows.findIndex((chunk) => stripControl(chunk).includes('你好'))
  assert.ok(row > 0)
  assert.ok(row <= 3)
})

test('fullscreen: 向上滚动时显示回到底部按钮', () => {
  const terminal = fakeTerminal(50, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  for (let index = 0; index < 30; index += 1) {
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: `第 ${index} 条` })
  }
  state = applyEvent(state, { type: 'scroll', scroll: 5 })
  state = applyEvent(state, { type: 'unread', unread: 2 })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('回到底部'))
  assert.ok(visible.includes('2 条新内容'))

  let row = 0
  for (let y = 1; y <= 16; y += 1) {
    if (renderer.hit(5, y) === 'bottom') {
      row = y
      break
    }
  }
  assert.ok(row > 0)

  state = applyEvent(state, { type: 'scroll', scroll: 0 })
  state = applyEvent(state, { type: 'unread', unread: 0 })
  renderer.render(state)

  let stillThere = false
  for (let y = 1; y <= 16; y += 1) {
    if (renderer.hit(5, y) === 'bottom') stillThere = true
  }
  assert.equal(stillThere, false)
})

test('fullscreen: 回到底部按钮与未读计数跟随语言', () => {
  for (const [language, label, unread] of [
    ['zh-CN', '回到底部', '2 条新内容'],
    ['en', 'Back to bottom', '2 new'],
  ] as const) {
    const terminal = fakeTerminal(60, 16)
    const renderer = createRenderer(terminal, { color: false, layout: { language } })

    let state = initialState('fullscreen')
    for (let index = 0; index < 30; index += 1) {
      state = applyEvent(state, { type: 'block.append', kind: 'user', text: `message-${index}` })
    }
    state = applyEvent(state, { type: 'scroll', scroll: 5 })
    state = applyEvent(state, { type: 'unread', unread: 2 })
    renderer.render(state)

    const visible = stripControl(terminal.output())
    assert.ok(visible.includes(label), language)
    assert.ok(visible.includes(unread), language)
    renderer.close()
  }
})

test('input: 有效命令用强调色，并显示补全候选', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal, {
    color: true,
    colors: { ...CLAUDE_COLORS, accent: '31' },
  })

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'input', text: '/help' })
  state = applyEvent(state, { type: 'cursor', cursor: 5 })
  renderer.render(state)
  assert.ok(terminal.output().includes('\x1b[31m/help'))

  state = applyEvent(state, { type: 'input', text: '/he' })
  state = applyEvent(state, { type: 'cursor', cursor: 3 })
  renderer.render(state)
  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('/help'))
  assert.ok(visible.includes('显示命令'))
})

test('fullscreen: 新对话在顶部显示按键提示', () => {
  const terminal = fakeTerminal(80, 16)
  const renderer = createRenderer(terminal)
  renderer.render(initialState('fullscreen'))

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('Shift+Tab 循环模式'))
  assert.ok(visible.includes('Tab 补全命令'))
})

test('list hit: 命令候选、设置和 setup 都能用鼠标点选', () => {
  const suggestionTerminal = fakeTerminal(80, 18)
  const suggestionRenderer = createRenderer(suggestionTerminal)
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'input', text: '/h' })
  state = applyEvent(state, { type: 'completion.index', index: 1 })
  suggestionRenderer.render(state)

  const suggestionHits = []
  for (let y = 1; y <= 18; y += 1) {
    const hit = suggestionRenderer.hitList(5, y)
    if (hit !== null) suggestionHits.push(hit)
  }
  assert.deepEqual(
    suggestionHits.map((hit) => `${hit.area}:${hit.index}`),
    ['suggestion:0', 'suggestion:1', 'suggestion:2'],
  )

  const modalTerminal = fakeTerminal(80, 18)
  const modalRenderer = createRenderer(modalTerminal)
  let modalState = initialState('fullscreen')
  modalState = applyEvent(modalState, {
    type: 'modal',
    modal: { title: '设置', lines: ['> A', '  B', '', '提示'], selectCount: 2 },
  })
  modalRenderer.render(modalState)

  const modalHits = []
  for (let y = 1; y <= 18; y += 1) {
    const hit = modalRenderer.hitList(5, y)
    if (hit !== null) modalHits.push(hit)
  }
  assert.deepEqual(
    modalHits.map((hit) => `${hit.area}:${hit.index}`),
    ['modal:0', 'modal:1'],
  )

  const setupTerminal = fakeTerminal(80, 18)
  const setupRenderer = createRenderer(setupTerminal)
  let setupState = initialState('fullscreen')
  setupState = applyEvent(setupState, {
    type: 'setup',
    setup: {
      phase: 'provider',
      presets: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      presetIndex: 1,
      fields: [],
      fieldIndex: 0,
      message: null,
    },
  })
  setupRenderer.render(setupState)

  const setupHits = []
  for (let y = 1; y <= 18; y += 1) {
    const hit = setupRenderer.hitList(5, y)
    if (hit !== null) setupHits.push(hit)
  }
  assert.deepEqual(
    setupHits.map((hit) => `${hit.area}:${hit.index}`),
    ['setup:0', 'setup:1'],
  )
})

test('suggestions: 候选使用新的选中底色，输入框光标保持可见', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'input', text: '/' })
  renderer.render(state)

  const raw = terminal.output()
  assert.ok(raw.includes('\x1b[48;2;48;34;29m'))
  assert.ok(raw.includes('\x1b[7m'))

  const plain = fakeTerminal(80, 18)
  const plainRenderer = createRenderer(plain, { color: true })
  let plainState = initialState('fullscreen')
  plainState = applyEvent(plainState, { type: 'input', text: 'hello' })
  plainRenderer.render(plainState)
  assert.ok(plain.output().includes('\x1b[7m'))
})

test('suggestions: 候选超过窗口时随选中项滚动', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'input', text: '/' })
  state = applyEvent(state, { type: 'completion.index', index: 10 })
  renderer.render(state)

  const hits = []
  for (let y = 1; y <= 18; y += 1) {
    const hit = renderer.hitList(5, y)
    if (hit !== null && hit.area === 'suggestion') hits.push(hit.index)
  }

  assert.equal(hits.length, 8)
  assert.equal(hits[0], 6)
  assert.equal(hits.at(-1), 13)
  assert.ok(!hits.includes(0))
})

test('statusline: effort 为 off 时仍然显示且可点', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal)
  renderer.render(initialState('fullscreen'))
  assert.ok(stripControl(terminal.output()).includes('off'))

  const row = terminal.rows - 1
  let found = false
  for (let x = 1; x <= 80; x += 1) {
    if (renderer.hit(x, row) === 'effort') {
      found = true
      break
    }
  }
  assert.ok(found)
})

test('ask: keepInput 选择器保留输入框', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal)
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'input', text: '/effort' })
  state = applyEvent(state, {
    type: 'ask',
    ask: {
      question: '选择思考强度',
      options: ['low', 'medium', 'high', 'off'],
      allowInput: false,
      secret: false,
      value: '',
      cursor: 0,
      index: 0,
      keepInput: true,
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('选择思考强度'))
  assert.ok(visible.includes('/effort'))
  assert.ok(visible.includes('╭'))
})

test('ask: 行内 keepInput 选择器保留输入行', () => {
  const terminal = fakeTerminal(60, 12)
  const renderer = createRenderer(terminal)
  let state = initialState()
  state = applyEvent(state, { type: 'input', text: '/mode' })
  state = applyEvent(state, {
    type: 'ask',
    ask: {
      question: '选择模式',
      options: ['manual', 'plan'],
      allowInput: false,
      secret: false,
      value: '',
      cursor: 0,
      index: 0,
      keepInput: true,
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('选择模式'))
  assert.ok(visible.includes('> /mode'))
})

test('ask: 经典视图用统一框架绘制询问与输入光标，退出时恢复硬件光标', () => {
  const terminal = fakeTerminal(60, 12)
  const renderer = createRenderer(terminal)
  let state = initialState()
  state = applyEvent(state, { type: 'input', text: '/mode' })
  state = applyEvent(state, {
    type: 'ask',
    ask: {
      question: '选择模式',
      options: ['manual', 'plan'],
      allowInput: false,
      secret: false,
      value: '',
      cursor: 0,
      index: 0,
      keepInput: true,
    },
  })
  renderer.render(state)
  const raw = terminal.output()
  assert.ok(raw.includes('\x1b[?25l'))
  const visible = stripControl(raw)
  assert.ok(visible.includes('选择模式'))
  assert.ok(visible.includes('/mode'))
  assert.ok(!raw.includes('\x1b[?1049h'))

  state = applyEvent(state, { type: 'ask', ask: null })
  renderer.render(state)
  assert.match(stripControl(terminal.output()), /> \/mode/)
  renderer.close()
  assert.ok(terminal.output().includes('\x1b[?25h'))
})

test('ask: 选项后带可输入行，并返回点击热区', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal)
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'ask',
    ask: {
      question: '选哪个？',
      options: ['A', 'B'],
      allowInput: true,
      secret: false,
      value: '',
      cursor: 0,
      index: 2,
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('选哪个？'))
  assert.ok(visible.includes('在这里输入回答…'))

  const hits = []
  for (let y = 1; y <= 18; y += 1) {
    const hit = renderer.hitList(5, y)
    if (hit !== null && hit.area === 'ask') hits.push(hit.index)
  }
  assert.deepEqual(hits, [0, 1, 2])
})

test('ask: 问题、答案区和底部状态之间保留空行分组', () => {
  const terminal = fakeTerminal(80, 20)
  const renderer = createRenderer(terminal, {
    color: false,
    layout: { language: 'zh-CN' },
  })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'status',
    status: { mode: 'manual', model: 'echo' },
  })
  state = applyEvent(state, {
    type: 'ask',
    ask: {
      question: '选哪个？',
      options: ['A', 'B'],
      allowInput: true,
      secret: false,
      value: '',
      cursor: 0,
      index: 0,
    },
  })
  renderer.render(state)

  const rows = renderedRows(terminal)
  const question = rows.findIndex((line) => line.includes('选哪个？'))
  const option = rows.findIndex((line) => line.includes('> A'))
  const input = rows.findIndex((line) => line.includes('在这里输入回答…'))
  const status = rows.findLastIndex(
    (line) => line.includes('manual') && line.includes('echo'),
  )

  assert.ok(question >= 0 && option > question && input > option && status > input)
  assert.equal(rows[question + 1], '')
  assert.equal(rows[input + 1], '')
  assert.ok(rows[status + 1]?.includes('↑↓ 选择 · ←→ 光标 · Enter 提交 · Esc / Ctrl+C 取消'))
})

test('ask: 全屏询问支持多行问题与参数', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal)
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'ask',
    ask: {
      question: '允许 run 执行吗？\n原因：需要确认\n参数：\n{"command":"npm test"}',
      options: ['允许本次', '拒绝'],
      allowInput: false,
      secret: false,
      value: '',
      cursor: 0,
      index: 0,
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('允许 run 执行吗？'))
  assert.ok(visible.includes('原因：需要确认'))
  assert.ok(visible.includes('npm test'))
  assert.ok(visible.includes('允许本次'))
})

test('panel: 内容区滚动时标题、标签、搜索和提示固定', () => {
  const terminal = fakeTerminal(80, 24)
  const renderer = createRenderer(terminal, { color: false, layout: { panelHeight: 4 } })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: [
        ...Array.from({ length: 20 }, (_, index) => `row-${index}`),
        '↑↓ 选择 · Esc 关闭',
      ],
      tabs: ['通用', '插件'],
      tabIndex: 0,
      tabFocus: 'content',
      search: '',
      searchPlaceholder: '搜索',
      pinned: 3,
      reserve: 1,
      selectCount: 20,
      ensureVisible: 15,
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('— 设置 —'))
  assert.ok(visible.includes('通用'))
  assert.ok(visible.includes('搜索'))
  assert.ok(visible.includes('↑↓ 选择 · Esc 关闭'))
  assert.ok(visible.includes('row-15'))
  assert.ok(!visible.includes('row-0'))
})

test('panel: panelHeight 表示内容行数', () => {
  const terminal = fakeTerminal(80, 24)
  const renderer = createRenderer(terminal, { color: false, layout: { panelHeight: 4 } })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '面板',
      lines: Array.from({ length: 20 }, (_, index) => `row-${index}`),
      pinned: 1,
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('row-0'))
  assert.ok(visible.includes('row-3'))
  assert.ok(!visible.includes('row-4'))
})

test('panel: 6/8/12/16 都按内容行数生效', () => {
  for (const panelHeight of [6, 8, 12, 16]) {
    const terminal = fakeTerminal(80, 30)
    const renderer = createRenderer(terminal, { color: false, layout: { panelHeight } })
    let state = initialState('fullscreen')
    state = applyEvent(state, {
      type: 'modal',
      modal: {
        title: '面板',
        lines: Array.from({ length: 30 }, (_, index) => `row-${index}`),
        pinned: 1,
      },
    })
    renderer.render(state)

    const visible = stripControl(terminal.output())
    assert.ok(visible.includes(`row-${panelHeight - 1}`))
    assert.ok(!visible.includes(`row-${panelHeight}`))
  }
})

test('panel: 80×20 下弹窗不会挤掉输入框', () => {
  const terminal = fakeTerminal(80, 20)
  const renderer = createRenderer(terminal, { color: false, layout: { panelHeight: 8 } })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '消息' })
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: Array.from({ length: 20 }, (_, index) => `row-${index}`),
      tabs: ['通用'],
      tabFocus: 'content',
      search: '',
      searchPlaceholder: '搜索',
      pinned: 3,
      reserve: 1,
      selectCount: 20,
      ensureVisible: 10,
    },
  })
  renderer.render(state)
  assert.ok(stripControl(terminal.output()).includes('╭'))
})

test('panel: 内容聚焦且无可选项时只显示一个 ▸，标签聚焦时不显示', () => {
  const content = fakeTerminal(80, 18)
  const contentRenderer = createRenderer(content, { color: false })
  let contentState = initialState('fullscreen')
  contentState = applyEvent(contentState, {
    type: 'modal',
    modal: {
      title: '状态',
      lines: ['内容'],
      tabs: ['概览', '版本'],
      tabIndex: 0,
      tabFocus: 'content',
      pinned: 2,
    },
  })
  contentRenderer.render(contentState)
  const visible = stripControl(content.output())
  assert.ok(visible.includes('▸ — 状态 —'))

  const tabs = fakeTerminal(80, 18)
  const tabsRenderer = createRenderer(tabs, { color: false })
  let tabsState = initialState('fullscreen')
  tabsState = applyEvent(tabsState, {
    type: 'modal',
    modal: {
      title: '状态',
      lines: ['内容'],
      tabs: ['概览', '版本'],
      tabIndex: 0,
      tabFocus: 'tabs',
      pinned: 2,
    },
  })
  tabsRenderer.render(tabsState)
  assert.ok(!stripControl(tabs.output()).includes('▸'))

  const selected = fakeTerminal(80, 18)
  const selectedRenderer = createRenderer(selected, { color: false })
  let selectedState = initialState('fullscreen')
  selectedState = applyEvent(selectedState, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: ['> 行 0', '  行 1'],
      tabs: ['通用'],
      tabIndex: 0,
      tabFocus: 'content',
      selectCount: 2,
      pinned: 2,
    },
  })
  selectedRenderer.render(selectedState)
  assert.ok(!stripControl(selected.output()).includes('▸'))
})

test('panel: 搜索聚焦且无结果时只显示搜索光标，不显示 ▸', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: ['输入筛选 · Enter 进列表 · Esc 退出'],
      tabs: ['通用'],
      tabIndex: 0,
      tabFocus: 'content',
      search: 'zzz',
      searchActive: true,
      searchPlaceholder: '搜索设置',
      selectCount: 0,
      pinned: 3,
      reserve: 1,
    },
  })
  renderer.render(state)
  assert.ok(!stripControl(terminal.output()).includes('▸'))
})

test('panel: 搜索聚焦时不显示内容标记', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: ['row-0', 'row-1', '输入筛选 · ↓ 列表 · Esc 返回'],
      tabs: ['通用', '插件'],
      tabIndex: 0,
      tabFocus: 'search',
      search: 'row',
      searchActive: true,
      searchPlaceholder: '搜索设置',
      selectCount: 2,
      pinned: 3,
      reserve: 1,
    },
  })
  renderer.render(state)
  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('通用'))
  assert.ok(!visible.includes('▸'))
})

test('scrollbar: scrolling 模式在停止滚动 5 秒后消失', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  try {
    const terminal = resizableTerminal(80, 18)
    const renderer = createRenderer(terminal, {
      color: false,
      layout: { scrollbar: 'scrolling' },
    })
    let state = initialState('fullscreen')
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: '早先的消息' })
    for (let index = 0; index < 20; index += 1) {
      state = applyEvent(state, { type: 'block.append', kind: 'system', text: `line-${index}` })
    }
    renderer.render(state)

    state = applyEvent(state, { type: 'scroll', scroll: 3 })
    terminal.reset()
    renderer.render(state)
    const marks = [...terminal.output().matchAll(/\x1b\[\d+;80H([^\x1b])/g)].map(
      (match) => match[1],
    )
    assert.ok(marks.some((mark) => mark === '█' || mark === '│'))

    terminal.reset()
    mock.timers.tick(5_100)
    const cleared = [...terminal.output().matchAll(/\x1b\[\d+;80H([^\x1b])/g)].map(
      (match) => match[1],
    )
    assert.ok(cleared.every((mark) => mark === ' '))
  } finally {
    mock.timers.reset()
  }
})

test('scrollbar: scrolling 模式悬停时保持可见，移出后消失', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  try {
    const terminal = resizableTerminal(80, 18)
    const renderer = createRenderer(terminal, {
      color: false,
      layout: { scrollbar: 'scrolling' },
    })
    let state = initialState('fullscreen')
    for (let index = 0; index < 40; index += 1) {
      state = applyEvent(state, { type: 'block.append', kind: 'user', text: `line-${index}` })
    }
    renderer.render(state)
    state = applyEvent(state, { type: 'scroll', scroll: 3 })
    renderer.render(state)

    const row = Array.from({ length: 18 }, (_, index) => index + 1).find(
      (y) => renderer.hitScrollbar(80, y) !== null,
    )
    assert.ok(row !== undefined)
    renderer.hover(80, row)

    terminal.reset()
    mock.timers.tick(5_100)
    const kept = [...terminal.output().matchAll(/\x1b\[\d+;80H([^\x1b])/g)].map(
      (match) => match[1],
    )
    assert.ok(kept.some((mark) => mark === '█' || mark === '│'))

    terminal.reset()
    renderer.clearHover()
    const cleared = [...terminal.output().matchAll(/\x1b\[\d+;80H([^\x1b])/g)].map(
      (match) => match[1],
    )
    assert.ok(cleared.length > 0 && cleared.every((mark) => mark === ' '))
  } finally {
    mock.timers.reset()
  }
})

test('scrollbar: 轨道点击定位、滑块拖动和悬停反馈', () => {
  const terminal = resizableTerminal(80, 18)
  const renderer = createRenderer(terminal, {
    color: true,
    colors: MARGIN_DARK_COLORS,
  })
  let state = initialState('fullscreen')
  for (let index = 0; index < 80; index += 1) {
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: `line-${index}` })
  }
  state = applyEvent(state, { type: 'scroll', scroll: 5 })
  renderer.render(state)

  const rows = Array.from({ length: 18 }, (_, index) => index + 1)
    .map((y) => ({ y, hit: renderer.hitScrollbar(80, y) }))
    .filter((entry): entry is { y: number; hit: NonNullable<ReturnType<typeof renderer.hitScrollbar>> } =>
      entry.hit !== null,
    )
  assert.ok(rows.length > 2)
  assert.equal(renderer.hitScrollbar(79, rows[0]?.y ?? 1), null)

  const thumb = rows.find((entry) => entry.hit.kind === 'thumb')
  const track = rows.find((entry) => entry.hit.kind === 'track' && entry.y < (thumb?.y ?? 0))
  assert.ok(thumb)
  assert.ok(track)
  assert.equal(track.hit.target, 'content')
  assert.ok(track.hit.kind === 'track' && track.hit.scroll > 5)

  assert.ok(thumb.hit.kind === 'thumb')
  assert.equal(renderer.dragScrollbar('content', rows[rows.length - 1]?.y ?? 18, thumb.hit.grabOffset), 0)
  assert.ok(
    (renderer.dragScrollbar('content', rows[0]?.y ?? 1, thumb.hit.grabOffset) ?? 0) > 5,
  )

  terminal.reset()
  renderer.hover(80, thumb.y)
  assert.ok(terminal.output().includes(MARGIN_DARK_COLORS.surfaceStrong))
  renderer.close()
})

test('scrollbar: 未悬停时保留页面底色，悬停后才叠加交互底色', () => {
  for (const colors of [MARGIN_DARK_COLORS, MARGIN_LIGHT_COLORS]) {
    const terminal = resizableTerminal(80, 18)
    const renderer = createRenderer(terminal, {
      color: true,
      colors,
      layout: { scrollbar: 'always' },
    })
    let state = initialState('fullscreen')
    for (let index = 0; index < 80; index += 1) {
      state = applyEvent(state, { type: 'block.append', kind: 'user', text: `line-${index}` })
    }
    renderer.render(state)
    state = applyEvent(state, { type: 'scroll', scroll: 5 })
    renderer.render(state)

    const row = Array.from({ length: 18 }, (_, index) => index + 1).find(
      (y) => renderer.hitScrollbar(80, y)?.kind === 'thumb',
    )
    assert.ok(row !== undefined)
    const marker = `\x1b[${row};80H`
    const cell = (output: string): string => {
      const index = output.lastIndexOf(marker)
      return index < 0 ? '' : output.slice(index + marker.length, index + marker.length + 160)
    }

    const idle = cell(terminal.output())
    assert.ok(idle.includes(`\x1b[${colors.paper}m`))
    assert.ok(!idle.includes(`\x1b[${colors.surfaceStrong}m`))

    terminal.reset()
    renderer.hover(80, row)
    assert.ok(cell(terminal.output()).includes(`\x1b[${colors.surfaceStrong}m`))

    terminal.reset()
    renderer.clearHover()
    const cleared = cell(terminal.output())
    assert.ok(cleared.includes(`\x1b[${colors.paper}m`))
    assert.ok(!cleared.includes(`\x1b[${colors.surfaceStrong}m`))
    renderer.close()
  }
})

test('scrollbar: 自动隐藏后清空的单元格仍恢复页面底色', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  try {
    const terminal = resizableTerminal(80, 18)
    const renderer = createRenderer(terminal, {
      color: true,
      colors: MARGIN_DARK_COLORS,
      layout: { scrollbar: 'scrolling' },
    })
    let state = initialState('fullscreen')
    for (let index = 0; index < 80; index += 1) {
      state = applyEvent(state, { type: 'block.append', kind: 'user', text: `line-${index}` })
    }
    renderer.render(state)
    state = applyEvent(state, { type: 'scroll', scroll: 5 })
    renderer.render(state)

    const row = Array.from({ length: 18 }, (_, index) => index + 1).find(
      (y) => renderer.hitScrollbar(80, y) !== null,
    )
    assert.ok(row !== undefined)
    terminal.reset()
    mock.timers.tick(5_100)

    const marker = `\x1b[${row};80H`
    const index = terminal.output().lastIndexOf(marker)
    assert.ok(index >= 0)
    const cleared = terminal.output().slice(index + marker.length, index + marker.length + 160)
    assert.ok(cleared.includes(`\x1b[${MARGIN_DARK_COLORS.paper}m`))
    renderer.close()
  } finally {
    mock.timers.reset()
  }
})

test('scrollbar: 弹窗内容的滚动方向与正文相反', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false })
  const lines = Array.from({ length: 24 }, (_, index) => `row-${index}`)
  const state = applyEvent(initialState('fullscreen'), {
    type: 'modal',
    modal: { title: 'Settings', lines, pinned: 1, reserve: 1 },
  })
  renderer.render(state)

  const rows = Array.from({ length: 18 }, (_, index) => index + 1)
    .map((y) => ({ y, hit: renderer.hitScrollbar(80, y) }))
    .filter((entry): entry is { y: number; hit: NonNullable<ReturnType<typeof renderer.hitScrollbar>> } =>
      entry.hit !== null,
    )
  assert.ok(rows.length > 2)
  assert.ok(rows.every((entry) => entry.hit.target === 'modal'))
  assert.ok(rows[0]?.hit.kind === 'thumb')
  const bottom = rows[rows.length - 1]
  assert.ok(bottom?.hit.kind === 'track')
  assert.ok(bottom.hit.scroll > 0)
  assert.ok((renderer.dragScrollbar('modal', bottom.y, 0) ?? 0) > 0)
  assert.equal(renderer.dragScrollbar('modal', rows[0]?.y ?? 1, 2), 0)
  renderer.close()
})

test('scrollbar: 隐藏设置与无溢出内容不产生鼠标命中', () => {
  const hiddenTerminal = fakeTerminal(60, 12)
  const hiddenRenderer = createRenderer(hiddenTerminal, {
    color: false,
    layout: { scrollbar: 'hidden' },
  })
  let hiddenState = initialState('fullscreen')
  for (let index = 0; index < 40; index += 1) {
    hiddenState = applyEvent(hiddenState, { type: 'block.append', kind: 'user', text: `line-${index}` })
  }
  hiddenRenderer.render(hiddenState)
  for (let y = 1; y <= 12; y += 1) {
    assert.equal(hiddenRenderer.hitScrollbar(60, y), null)
  }
  hiddenRenderer.close()

  const shortTerminal = fakeTerminal(60, 12)
  const shortRenderer = createRenderer(shortTerminal, {
    color: false,
    layout: { scrollbar: 'overflow' },
  })
  const shortState = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: 'short' })
  shortRenderer.render(shortState)
  for (let y = 1; y <= 12; y += 1) {
    assert.equal(shortRenderer.hitScrollbar(60, y), null)
  }
  shortRenderer.close()
})

test('panel: 标题与状态栏使用 surface 底色', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: { title: '设置', lines: ['内容'], pinned: 1, reserve: 0 },
  })
  renderer.render(state)
  assert.ok(terminal.output().includes('\x1b[48;2;32;24;21m'))
  assert.ok(stripControl(terminal.output()).includes('— 设置 —'))
})

test('tabs: 标签聚焦时当前项使用更强的底色', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '状态',
      lines: ['内容'],
      tabs: ['概览', '版本'],
      tabIndex: 0,
      tabFocus: 'tabs',
      pinned: 2,
    },
  })
  renderer.render(state)
  assert.ok(terminal.output().includes('\x1b[48;2;48;34;29m'))
})

test('settings: 内容聚焦时选中行只有一个指针', () => {
  const theme = createTheme(false)
  const rows = selectRows(
    {
      options: [
        { label: '响铃', description: 'on' },
        { label: '滚动条', description: 'overflow' },
      ],
      index: 0,
      showSelection: true,
      width: 40,
    },
    theme,
  )
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: false })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: rows.map((row) => row.text),
      selectCount: rows.length,
      tabs: ['通用', '回顾'],
      tabIndex: 0,
      tabFocus: 'content',
      search: '',
      searchActive: false,
      searchPlaceholder: '搜索设置',
      pinned: 3,
      reserve: 1,
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  const index = visible.indexOf('响铃')
  assert.ok(index >= 0)
  const before = visible.slice(Math.max(0, index - 10), index)
  assert.equal((before.match(/>/g) ?? []).length, 1)
})

test('settings: 标签聚焦时内容行完全失活，不再用加粗当第二个光标', () => {
  const theme = createTheme(true, CLAUDE_COLORS, true)
  const rows = selectRows(
    {
      options: [
        { label: '自动回顾', description: 'on' },
        { label: '回顾模型', description: 'current' },
      ],
      index: 0,
      showSelection: false,
      width: 40,
    },
    theme,
  )
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: rows.map((row) => row.text),
      selectCount: rows.length,
      tabs: ['通用', '回顾'],
      tabIndex: 1,
      tabFocus: 'tabs',
      search: '',
      searchActive: false,
      searchPlaceholder: '搜索设置',
      pinned: 3,
      reserve: 1,
    },
  })
  renderer.render(state)

  const output = terminal.output()
  assert.ok(!output.includes('\x1b[1m'))
  const visible = stripControl(output)
  const index = visible.indexOf('自动回顾')
  assert.ok(index >= 0)
  const before = visible.slice(Math.max(0, index - 10), index)
  assert.equal((before.match(/>/g) ?? []).length, 0)
})

test('modal: 弹窗打开时输入框不再绘制第二个光标', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: { title: '状态', lines: ['内容'], pinned: 1 },
  })
  renderer.render(state)

  assert.ok(!terminal.output().includes('\x1b[7m'))
  assert.ok(stripControl(terminal.output()).includes('— 状态 —'))
})

test('tabs: 内容聚焦时当前标签只保留强调色，不再出现第二个光标', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '状态',
      lines: ['内容'],
      tabs: ['概览', '版本'],
      tabIndex: 0,
      tabFocus: 'content',
      pinned: 2,
    },
  })
  renderer.render(state)

  const output = terminal.output()
  const marker = output.indexOf('\x1b[38;2;205;130;110m 概览 ')
  assert.ok(marker >= 0)
  const before = output.slice(Math.max(0, marker - 20), marker)
  assert.ok(!before.includes('\x1b[1m'))
  assert.ok(!before.includes('48;2;'))
  assert.ok(stripControl(output).includes('▸ — 状态 —'))
})

test('statusline: 整行使用 surface 底色', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: true })
  renderer.render(initialState('fullscreen'))
  assert.ok(terminal.output().includes('\x1b[48;2;32;24;21m'))
})

test('cards: 工具卡片使用左侧竖线与标题底色', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'tool', text: '输出', title: 'read' })
  renderer.render(state)
  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('│ read'))
  assert.ok(terminal.output().includes('\x1b[48;2;32;24;21m'))
})

test('cards: 卡片聚焦时不再同时显示输入框光标', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'tool', text: '输出', title: 'read' })
  state = applyEvent(state, { type: 'focus.card', index: 0 })
  renderer.render(state)

  assert.ok(terminal.output().includes('\x1b[48;2;48;34;29m'))
  assert.ok(!terminal.output().includes('\x1b[7m'))
})

test('messages: 错误与成功使用独立前缀颜色', () => {
  const errorTerminal = fakeTerminal(60, 18)
  const errorRenderer = createRenderer(errorTerminal, { color: true })
  let errorState = initialState('fullscreen')
  errorState = applyEvent(errorState, { type: 'block.append', kind: 'system', text: '出错了', tone: 'error' })
  errorRenderer.render(errorState)
  assert.ok(errorTerminal.output().includes('\x1b[38;2;224;108;117m! '))
  assert.ok(stripControl(errorTerminal.output()).includes('! 出错了'))

  const successTerminal = fakeTerminal(60, 18)
  const successRenderer = createRenderer(successTerminal, { color: true })
  let successState = initialState('fullscreen')
  successState = applyEvent(successState, { type: 'block.append', kind: 'system', text: '已完成', tone: 'success' })
  successRenderer.render(successState)
  assert.ok(successTerminal.output().includes('\x1b[38;2;126;198;153m✓ '))
  assert.ok(stripControl(successTerminal.output()).includes('✓ 已完成'))
})

test('modal: 日历单元格可以用鼠标命中', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '日历',
      lines: ['一  二  三', '01░ 02▒ 03▓', ''],
      pinned: 1,
      reserve: 1,
      cells: [
        { index: 7, row: 1, start: 2, end: 5 },
        { index: 8, row: 1, start: 6, end: 9 },
      ],
    },
  })
  renderer.render(state)

  let found: number | null = null
  for (let y = 1; y <= 18; y += 1) {
    const hit = renderer.hitCell(3, y)
    if (hit !== null) {
      found = hit
      break
    }
  }
  assert.equal(found, 7)
  assert.equal(renderer.hitCell(1, 1), null)
})

test('modal: 可返回弹窗的底部提示可以悬停并点击，普通弹窗不产生动作热区', () => {
  const terminal = fakeTerminal(60, 18)
  const renderer = createRenderer(terminal, { color: false })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '明细',
      lines: ['15 tok', 'Esc or click here to return'],
      pinned: 1,
      reserve: 1,
      dismissible: true,
    },
  })
  renderer.render(state)

  let actionRow = 0
  for (let y = 1; y <= 18; y += 1) {
    if (renderer.hitAction(1, y)) {
      actionRow = y
      break
    }
  }
  assert.ok(actionRow > 0)
  assert.ok(!renderer.hitAction(1, actionRow - 1))

  renderer.hover(1, actionRow)
  assert.ok(stripControl(terminal.output()).includes('▸ Esc or click here to return'))

  const plainTerminal = fakeTerminal(60, 18)
  const plainRenderer = createRenderer(plainTerminal, { color: false })
  plainRenderer.render(
    applyEvent(initialState('fullscreen'), {
      type: 'modal',
      modal: {
        title: '明细',
        lines: ['15 tok', 'Esc or click here to return'],
        pinned: 1,
        reserve: 1,
      },
    }),
  )
  assert.equal(plainRenderer.hitAction(1, actionRow), false)
})

test('ask 与 transcript: 底部取消/返回提示可以悬停并点击', () => {
  const askTerminal = fakeTerminal(70, 20)
  const askRenderer = createRenderer(askTerminal, {
    color: false,
    layout: { language: 'en' },
  })
  let askState = initialState('fullscreen')
  askState = applyEvent(askState, {
    type: 'ask',
    ask: {
      question: 'Choose',
      options: ['A', 'B'],
      allowInput: false,
      secret: false,
      value: '',
      cursor: 0,
      index: 0,
    },
  })
  askRenderer.render(askState)
  let askRow = 0
  for (let y = 1; y <= 20; y += 1) {
    if (askRenderer.hitAction(1, y)) {
      askRow = y
      break
    }
  }
  assert.ok(askRow > 0)
  askRenderer.hover(1, askRow)
  assert.ok(stripControl(askTerminal.output()).includes('▸ Enter Confirm · Esc / Ctrl+C Cancel'))

  const transcriptTerminal = fakeTerminal(80, 20)
  const transcriptRenderer = createRenderer(transcriptTerminal, {
    color: false,
    layout: { language: 'en' },
  })
  let transcriptState = initialState('fullscreen')
  transcriptState = applyEvent(transcriptState, { type: 'block.append', kind: 'user', text: 'hello' })
  transcriptState = applyEvent(transcriptState, { type: 'transcript', open: true })
  transcriptRenderer.render(transcriptState)
  let transcriptRow = 0
  for (let y = 1; y <= 20; y += 1) {
    if (transcriptRenderer.hitAction(1, y)) {
      transcriptRow = y
      break
    }
  }
  assert.ok(transcriptRow > 0)
  transcriptRenderer.hover(1, transcriptRow)
  assert.ok(stripControl(transcriptTerminal.output()).includes('▸ ↑↓ Scroll · PgUp/PgDn Page · Ctrl+O / Esc Back'))
})

test('hints: 底部提示不再出现“可用鼠标”', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'setup',
    setup: {
      phase: 'trust',
      presets: [],
      presetIndex: 0,
      fields: [],
      fieldIndex: 0,
      message: '/tmp/project',
    },
  })
  renderer.render(state)
  assert.ok(!stripControl(terminal.output()).includes('可用鼠标'))
})

for (const colors of [MARGIN_DARK_COLORS, MARGIN_LIGHT_COLORS]) {
  test(`timeline: ${colors.paper} hover, toggle and modal isolation`, () => {
    const terminal = fakeTerminal(88, 28)
    const renderer = createRenderer(terminal, { colors, layout: { language: 'en' } })
    let state = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: 'check' })
    state = applyEvent(state, { type: 'block.append', kind: 'tool', title: 'Read', text: 'detail' })
    state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'reply', text: 'Ready' })
    renderer.render(state)
    assert.ok(terminal.output().includes(`\x1b[${colors.paper}m`))
    assert.ok(stripControl(terminal.output()).includes('Agent'))
    assert.ok(stripControl(terminal.output()).includes('◆ Ready'))
    const row = Array.from({length: 28}, (_, i) => i + 1).find(y => renderer.hitCard(10, y) === 'tool-1')
    assert.ok(row)
    renderer.hover(10, row)
    assert.ok(terminal.output().includes(colors.surfaceStrong))
    state = applyEvent(state, { type: 'expand.tools', expanded: true })
    renderer.render(state)
    assert.ok(terminal.output().includes('detail'))
    const before = terminal.output().length
    state = applyEvent(state, { type: 'card.toggle', id: 'tool-1' })
    renderer.render(state)
    assert.ok(terminal.output().slice(before).includes('Click to expand'))
    renderer.render(applyEvent(state, { type: 'modal', modal: {title: 'Settings', lines: []} }))
    assert.equal(renderer.hitCard(10, row), null)
    renderer.close()
  })
}

test('timeline: 助手开头菱形固定在最上方，独立于思考和工具', () => {
  for (const colors of [MARGIN_DARK_COLORS, MARGIN_LIGHT_COLORS]) {
    const terminal = fakeTerminal(100, 32)
    const renderer = createRenderer(terminal, { colors, color: false, layout: { language: 'en' } })
    let state = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: 'check' })
    state = applyEvent(state, { type: 'block.append', kind: 'tool', title: 'ask', text: 'Question\nAnswer' })
    state = applyEvent(state, { type: 'block.delta', kind: 'thinking', skipEmptyStart: true, id: 't', text: 'Reasoning' })
    state = applyEvent(state, { type: 'block.end', id: 't' })
    state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a', text: 'Ready' })
    renderer.render(state)

    const rows = terminal.output().split(/\x1b\[\d+;1H\x1b\[K/).map((row) => row.trimEnd())
    const opener = rows.findIndex(
      (row) => row.trimStart().startsWith('Agent') && row.includes('◆') && !row.includes('Thinking'),
    )
    const ask = rows.findIndex((row) => row.includes('├ ask'))
    const thinking = rows.findIndex((row) => row.includes('◇ Thinking'))
    const answer = rows.findIndex((row) => row.includes('◆ Ready'))

    assert.ok(opener >= 0)
    assert.ok(ask > opener)
    assert.ok(thinking > opener)
    assert.ok(answer > thinking)
    renderer.close()
  }
})

test('Margin: real empty workspace and input baseline survive startup notices', () => {
  for (const colors of [MARGIN_LIGHT_COLORS, MARGIN_DARK_COLORS]) {
    const terminal = fakeTerminal(120, 40)
    const renderer = createRenderer(terminal, { colors, layout: { language: 'en', prompt: 'Enter >' } })
    let state = applyEvent(initialState('fullscreen'), { type: 'cwd', text: '/work/studio' })
    state = applyEvent(state, { type: 'block.append', kind: 'system', text: 'Notice' })
    renderer.render(state)
    const text = stripControl(terminal.output())
    for (const label of ['studio', 'Project', '/settings', 'Notice', 'Enter Send']) assert.ok(text.includes(label), label)
    assert.ok(!text.includes('Ready'))
    assert.ok(text.includes('/work/studio · off'))
    assert.ok(!text.includes('╭') && !text.includes('Enter >'))
    renderer.close()
  }
})

test('Margin: input starts at the rule inset without a role label in both states', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    for (const busy of [false, true]) {
      const terminal = fakeTerminal(100, 30)
      const renderer = createRenderer(terminal, {
        colors: MARGIN_DARK_COLORS, color: false, layout: { language, prompt: 'Enter >' },
      })
      renderer.render({ ...initialState('fullscreen'), input: 'draft', cursor: 5, busy })
      const row = terminal.output().split(/\x1b\[\d+;1H/).find(line => line.includes('draft'))
      assert.ok(row)
      assert.ok(stripControl(row).startsWith('   draft'), JSON.stringify(row))
      renderer.close()
    }
  }
})

test('Margin: input top and bottom rules both use the brand accent', () => {
  const terminal = fakeTerminal(100, 30)
  const renderer = createRenderer(terminal, {
    colors: MARGIN_DARK_COLORS,
    color: true,
    layout: { language: 'en', prompt: 'Enter >' },
  })
  renderer.render({ ...initialState('fullscreen'), input: 'draft', cursor: 5 })

  const measure = 100 - 1 - 2 * 3
  const accentRule = `\x1b[${MARGIN_DARK_COLORS.accent}m${'─'.repeat(measure)}`
  const faintRule = `\x1b[${MARGIN_DARK_COLORS.faint}m${'─'.repeat(measure)}`
  const output = terminal.output()
  const accentLead = `\x1b[${MARGIN_DARK_COLORS.accent}m${'─'.repeat(4)}`
  assert.equal(output.split(accentRule).length - 1, 1)
  assert.ok(output.includes(accentLead) && output.includes('voice'))
  assert.equal(output.split(faintRule).length - 1, 0)
  renderer.close()
})

test('fullscreen: 顶部工作区与就绪状态栏已移除', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'cwd', text: '/work/studio' })
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'hello' })
  renderer.render(state)

  const raw = terminal.output()
  const firstRow = [...raw.matchAll(/\x1b\[1;1H\x1b\[K([^\x1b]*)/g)][0]?.[1] ?? ''
  const visible = stripControl(raw)
  assert.equal(firstRow.trim(), '')
  assert.ok(!visible.includes('Ready'))
  assert.ok(visible.includes('/work/studio · off'))
  renderer.close()
})

test('statusbar: clicking the model hit targets the model control', () => {
  const terminal = fakeTerminal(100, 30)
  const renderer = createRenderer(terminal, { colors: MARGIN_DARK_COLORS, color: false })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'status', status: { model: 'deepseek-flash' } })
  renderer.render(state)
  // The welcome panel also shows the model. Only the status row is actionable.
  const rows = [...terminal.output().matchAll(/\x1b\[(\d+);1H\x1b\[K([^\x1b]*)/g)]
  const status = rows.find(row => row[2]?.includes('manual') && row[2].includes('deepseek-flash'))
  assert.ok(status?.[2])
  const y = Number(status[1])
  const x = status[2].indexOf('deepseek-flash') + 1
  assert.equal(renderer.hit(x, y), 'model')
  assert.equal(renderer.hit(x + 13, y), 'model')
  assert.equal(renderer.hit(x - 1, y), null)
  assert.equal(renderer.hit(90, y), 'model')
  renderer.close()
})

test('completion keeps the insertion cursor while browsing matches', () => {
  for (const colors of [MARGIN_LIGHT_COLORS, MARGIN_DARK_COLORS]) {
    for (const columns of [32, 100]) {
      const terminal = fakeTerminal(columns, 30)
      const renderer = createRenderer(terminal, { colors, color: true, fullRepaint: true })
      for (const input of ['/', '/m']) {
        for (const completionIndex of [0, 1]) {
          const before = terminal.output().length
          renderer.render({ ...initialState('fullscreen'), input, cursor: input.length, completionIndex })
          const frame = terminal.output().slice(before)
          assert.ok(stripControl(frame).includes('/model') || stripControl(frame).includes('/help'))
          assert.ok(frame.includes(input + '\x1b[7m '), JSON.stringify(frame.slice(-800)))
        }
      }
      renderer.close()
    }
  }
})

test('system notices align with You and Agent margin before or after an agent tree', () => {
  for (const colors of [MARGIN_DARK_COLORS, MARGIN_LIGHT_COLORS]) {
    const terminal = fakeTerminal(100, 32)
    const renderer = createRenderer(terminal, { colors, color: false, layout: { language: 'en' } })
    let state = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'system', text: 'Startup' })
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'check' })
    state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a', text: 'Answer' })
    state = applyEvent(state, { type: 'block.end', id: 'a' })
    state = applyEvent(state, { type: 'block.append', kind: 'worked', text: 'Worked for 1s, took 1 tok.' })
    state = applyEvent(state, { type: 'block.append', kind: 'system', text: 'Notice\ncontinued' })
    state = applyEvent(state, { type: 'block.append', kind: 'system', tone: 'success', text: 'Done' })
    state = applyEvent(state, { type: 'block.append', kind: 'system', tone: 'error', text: 'Failed' })
    renderer.render(state)
    const rows = terminal.output().split(/\x1b\[\d+;1H\x1b\[K/).map(row => row.trimEnd())
    for (const expected of [
      '   · Startup',
      '   · Notice',
      '     continued',
      '   ✓ Done',
      '   ! Failed',
    ]) {
      assert.ok(rows.includes(expected), expected)
    }
    assert.ok(rows.some(row => row.startsWith('   Agent') && row.includes('◆')))
    assert.ok(rows.some(row => row.includes('◆ Answer')))
    renderer.close()
  }
})

test('narrow layout removes indentation from You, Agent and system notices together', () => {
  const terminal = fakeTerminal(60, 24)
  const renderer = createRenderer(terminal, {
    colors: MARGIN_DARK_COLORS,
    color: false,
    layout: { language: 'en' },
  })
  let state = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'system', text: 'Startup' })
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'check' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a', text: 'Answer' })
  state = applyEvent(state, { type: 'block.end', id: 'a' })
  state = applyEvent(state, { type: 'block.append', kind: 'worked', text: 'Worked for 1s, took 1 tok.' })
  state = applyEvent(state, { type: 'block.append', kind: 'system', tone: 'error', text: 'Failed' })
  renderer.render(state)
  const rows = terminal.output().split(/\x1b\[\d+;1H\x1b\[K/).map(row => row.trimEnd())
  assert.ok(rows.includes('· Startup'))
  assert.ok(rows.includes('· Answer'))
  assert.ok(rows.includes('! Failed'))
  assert.ok(rows.some(row => row.startsWith('> check')))
  renderer.close()
})

test('system notices during an open agent tree stay inside without splitting it', () => {
  const terminal = fakeTerminal(100, 32)
  const renderer = createRenderer(terminal, {
    colors: MARGIN_DARK_COLORS,
    color: true,
    layout: { language: 'en' },
  })
  let state = applyEvent(initialState('fullscreen'), { type: 'block.append', kind: 'user', text: 'check' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: 'First' })
  state = applyEvent(state, { type: 'block.end', id: 'a1' })
  state = applyEvent(state, { type: 'block.append', kind: 'system', text: 'Notice\ncontinued' })
  state = applyEvent(state, { type: 'block.append', kind: 'system', tone: 'error', text: 'Failed' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a2', text: 'Second' })
  renderer.render(state)

  const rows = renderedRows(terminal)
  const openerCount = rows.filter(
    (row) => row.trimStart().startsWith('Agent') && row.includes('◆'),
  ).length
  const first = rows.findIndex((row) => row.includes('◆ First'))
  const notice = rows.findIndex((row) => row.includes('▪ Notice'))
  const continued = rows.findIndex((row) => row.includes('continued'))
  const failed = rows.findIndex((row) => row.includes('▪ Failed'))
  const second = rows.findIndex((row) => row.includes('◆ Second'))

  assert.equal(openerCount, 1)
  assert.ok(first >= 0 && notice > first && continued > notice)
  assert.ok(failed > continued && second > failed)
  assert.ok(rows[notice]?.startsWith('         ▪ Notice'))
  assert.ok(rows[continued]?.startsWith('         │ continued'))
  assert.ok(rows[second]?.startsWith('         ◆ Second'))
  assert.ok(terminal.output().includes('\x1b[38;2;159;173;193m▪ '))
  assert.ok(terminal.output().includes('\x1b[38;2;156;163;176mNotice'))
  assert.ok(terminal.output().includes('\x1b[38;2;255;144;150m▪ '))
  renderer.close()
})

test('fullscreen: 子代理显示名称、状态和最近进度', () => {
  const terminal = fakeTerminal(100, 30)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  let state = applyEvent(initialState('fullscreen'), {
    type: 'block.append', kind: 'agent', done: false, agentStatus: 'running',
    id: 'agent-1',
    title: 'reviewer',
    text: 'Inspect code',
  })
  state = applyEvent(state, {
    type: 'block.delta', kind: 'agent',
    id: 'agent-1',
    text: 'Reading files',
  })
  state = applyEvent(state, { type: 'block.delta', id: 'agent-1', kind: 'agent', text: '\n\n▸ read\na.ts' })
  state = applyEvent(state, { type: 'block.end', id: 'agent-1', agentStatus: 'done' })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('reviewer'))
  assert.ok(visible.includes('Done'))
  assert.ok(visible.includes('▸ read'))
  renderer.close()
})

test('panel: 小窗口保留最小消息区并自动压缩弹窗行数', () => {
  const terminal = fakeTerminal(80, 12)
  const renderer = createRenderer(terminal, { color: false, layout: { panelHeight: 8 } })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: '消息' })
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: Array.from({ length: 20 }, (_, index) => `row-${index}`),
      tabs: ['通用'],
      tabFocus: 'content',
      search: '',
      pinned: 3,
      reserve: 1,
      selectCount: 20,
      ensureVisible: 0,
    },
  })
  renderer.render(state)
  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('消息'))
  assert.ok(visible.includes('╭'))
  assert.ok(visible.includes('设置'))
  assert.ok(!visible.includes('row-8'))
})

test('terminal: 低于最小可用高度时提示放大窗口', () => {
  const terminal = fakeTerminal(80, 8)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'modal', modal: { title: '设置', lines: ['row-0'] } })
  renderer.render(state)
  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('Terminal too small'))
  assert.ok(visible.includes('minimum 10 rows'))
})

test('fullscreen: Working 流光只扫标签，不扫括号内统计', () => {
  for (const frame of [0, 1, 2, 3, 4, 5]) {
    const terminal = fakeTerminal(60, 16)
    const renderer = createRenderer(terminal, { color: true, layout: { language: 'en' } })
    let state = initialState('fullscreen')
    state = applyEvent(state, { type: 'busy', busy: true })
    state = applyEvent(state, { type: 'status', status: { elapsedMs: 63_000, tokens: 286 } })
    state = applyEvent(state, { type: 'animation.frame', frame })
    renderer.render(state)
    const output = terminal.output()
    assert.ok(stripControl(output).includes('Working… (1m 3s · 286 tok)'))
    const highlighted = [...output.matchAll(/\x1b\[38;2;255;193;107m(.)/g)].map(
      (match) => match[1] ?? '',
    )
    assert.ok(highlighted.length > 0)
    for (const character of highlighted) {
      assert.ok('Working…'.includes(character), `frame ${frame} highlighted ${character}`)
    }
    renderer.close()
  }
})

test('fullscreen: 输入框长内容按宽度换行，行尾补齐且不截断隐藏', () => {
  const terminal = fakeTerminal(40, 14)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  const input = 'abcdefghij'.repeat(8)
  renderer.render({ ...initialState('fullscreen'), input, cursor: input.length })
  const rawRows = terminal.output().split(/\x1b\[\d+;1H\x1b\[K/).slice(1)
  const bodyRows = rawRows.filter(
    (row) => row.startsWith('│') && row.includes('│') && !row.includes('╭') && !row.includes('╰'),
  )
  assert.ok(bodyRows.length >= 3, bodyRows.join('\n'))
  for (const row of bodyRows) {
    assert.equal(textWidth(row), 40)
  }
  const compact = stripControl(rawRows.join('\n')).replace(/[│╭╮╰╯>\s]/g, '')
  assert.ok(compact.includes(input))
  renderer.close()
})

test('fullscreen: 多行输入上下方向键按显示行移动光标，首行向上返回 null', () => {
  const terminal = fakeTerminal(40, 20)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  const input = 'abcdefghij'.repeat(8)
  const state = { ...initialState('fullscreen'), input, cursor: input.length }
  renderer.render(state)

  const up = renderer.moveInputCursor(state, 'up')
  assert.notEqual(up, null)
  assert.ok((up ?? 0) < input.length)
  const down = renderer.moveInputCursor({ ...state, cursor: up ?? 0 }, 'down')
  assert.equal(down, input.length)

  const atStart = { ...state, cursor: 0 }
  renderer.render(atStart)
  assert.equal(renderer.moveInputCursor(atStart, 'up'), null)
  assert.equal(renderer.moveInputCursor({ ...state, cursor: 0 }, 'up'), null)
  renderer.close()
})

test('fullscreen: 输入超过 8 行显示滚动条并保持 8 行高度', () => {
  const terminal = fakeTerminal(40, 24)
  const renderer = createRenderer(terminal, { color: false, layout: { language: 'en' } })
  const input = 'x'.repeat(400)
  renderer.render({ ...initialState('fullscreen'), input, cursor: input.length })
  const rawRows = terminal.output().split(/\x1b\[\d+;1H\x1b\[K/).slice(1)
  const bodyRows = rawRows.filter(
    (row) => row.startsWith('│') && row.includes('│') && !row.includes('╭') && !row.includes('╰'),
  )
  assert.equal(bodyRows.length, 8)
  const trimmed = bodyRows.map((row) => row.trimEnd())
  assert.ok(trimmed.some((row) => row.endsWith('█│')), trimmed.join('\n'))
  assert.ok(trimmed.some((row) => row.endsWith('││')), trimmed.join('\n'))
  renderer.close()
})

test('ask: 问题按 Markdown 渲染，粗体与代码不会被整体加粗掩埋', () => {
  const terminal = fakeTerminal(80, 20)
  const renderer = createRenderer(terminal, { color: true, colors: MARGIN_DARK_COLORS })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'ask',
    ask: {
      question: '准备调整 **状态栏** 和 `code` 吗？',
      options: ['是', '否'],
      allowInput: false,
      secret: false,
      value: '',
      cursor: 0,
      index: 0,
    },
  })
  renderer.render(state)
  const output = terminal.output()
  const plain = stripControl(output)
  assert.ok(!plain.includes('**'))
  assert.ok(plain.includes('准备调整 状态栏 和 code 吗？'))
  assert.ok(output.includes('\x1b[1m状态栏\x1b[22m'))
  assert.ok(output.includes(`\x1b[${MARGIN_DARK_COLORS.muted}m准备调整`))
  assert.ok(output.includes(`\x1b[${MARGIN_DARK_COLORS.cyan}mcode`))
  renderer.close()
})
