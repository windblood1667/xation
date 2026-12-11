import { mock, test } from 'node:test'
import assert from 'node:assert/strict'

import { createRenderer } from '../src/render.ts'
import { CLAUDE_COLORS, MONO_COLORS } from '../src/theme.ts'
import { applyEvent, initialState } from '../src/store.ts'
import { wrap } from '../src/wrap.ts'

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
  assert.ok(output.includes('> 你好'))
  assert.ok(output.includes('· 你好'))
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
  state = applyEvent(state, { type: 'user', text: '你好' })
  state = applyEvent(state, { type: 'assistant.delta', id: 'a1', text: '在的' })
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
  state = applyEvent(state, { type: 'user', text: '第一句' })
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
  state = applyEvent(state, { type: 'user', text: 'hello' })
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
    ['auto', '\x1b[38;2;217;119;87m'],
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

test('statusline: pi 的 effort 颜色', () => {
  const cases: Array<[string, string]> = [
    ['low', '\x1b[38;2;158;203;255m'],
    ['medium', '\x1b[38;2;229;192;123m'],
    ['high', '\x1b[38;2;229;123;32m'],
  ]

  for (const [effort, code] of cases) {
    const terminal = fakeTerminal(80, 18)
    const renderer = createRenderer(terminal, { color: true })
    let state = initialState('fullscreen')
    state = applyEvent(state, { type: 'effort', effort })
    renderer.render(state)
    assert.ok(terminal.output().includes(code), `${effort} 缺少 ${code}`)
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

test('statusline: xhigh 与 max effort 使用独立颜色', () => {
  const cases: Array<[string, string]> = [
    ['xhigh', '\x1b[38;2;198;120;221m'],
    ['max', '\x1b[38;2;224;108;117m'],
  ]
  for (const [effort, code] of cases) {
    const terminal = fakeTerminal(80, 18)
    const renderer = createRenderer(terminal, { color: true })
    let state = initialState('fullscreen')
    state = applyEvent(state, { type: 'effort', effort })
    renderer.render(state)
    assert.ok(terminal.output().includes(code), `${effort} 缺少 ${code}`)
  }
})

test('statusline: high effort 的扫描高亮随帧移动', () => {
  const terminal = resizableTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'effort', effort: 'high' })
  renderer.render(state)

  terminal.reset()
  state = applyEvent(state, { type: 'animation.frame', frame: 1 })
  renderer.render(state)
  const output = terminal.output()
  assert.ok(output.includes('\x1b[38;2;229;123;32m'))
  assert.ok(output.includes('\x1b[38;2;255;193;107m'))
})

test('fullscreen: Working 行有流光高亮', () => {
  const terminal = resizableTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: true })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'busy', busy: true })
  renderer.render(state)

  terminal.reset()
  state = applyEvent(state, { type: 'animation.frame', frame: 2 })
  renderer.render(state)
  const output = terminal.output()
  assert.ok(stripControl(output).includes('Working'))
  assert.ok(output.includes('\x1b[38;2;255;193;107m'))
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

test('modal: 行内打开弹窗也使用全屏面板', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)
  renderer.render(initialState())
  let state = applyEvent(initialState(), {
    type: 'modal',
    modal: { title: '设置', lines: ['A'] },
  })
  renderer.render(state)
  assert.ok(terminal.output().includes('\x1b[?1049h'))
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
  state = applyEvent(state, { type: 'user', text: '上面的消息' })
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

  assert.ok(terminal.output().includes('\x1b[38;2;217;119;87m'))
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
  state = applyEvent(state, { type: 'user', text: '第一句' })
  state = applyEvent(state, { type: 'assistant.delta', id: 'a1', text: '第二句' })
  renderer.render(state)

  const raw = terminal.output()
  const rowOf = (text: string): number => {
    const index = raw.indexOf(text)
    const matches = [...raw.slice(0, index).matchAll(/\x1b\[(\d+);1H/g)]
    return Number(matches.at(-1)?.[1] ?? 0)
  }

  assert.equal(rowOf('第二句') - rowOf('第一句'), 2)
})

test('fullscreen: finished turn appends a worked summary line', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'user', text: '你好' })
  state = applyEvent(state, { type: 'system', text: 'Worked for 3m 4s, took 3465 tok.' })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('- Worked for 3m 4s, took 3465 tok.'))
  assert.ok(terminal.output().includes('\x1b[2mWorked for 3m 4s, took 3465 tok.\x1b[0m'))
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
  state = applyEvent(state, { type: 'user', text: '第一句' })
  state = applyEvent(state, { type: 'assistant.delta', id: 'a1', text: '第二句' })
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

test('settings: 选中行带指针与反色', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: { title: '设置', lines: ['主题  claude', '间距  comfortable'], selected: 1 },
  })
  renderer.render(state)

  const raw = terminal.output()
  assert.ok(raw.includes('\x1b[7m'))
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
  assert.ok(raw.includes('\x1b[?1049h'))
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
})

test('link hit: 点击 Markdown 链接返回 URL', () => {
  const terminal = fakeTerminal(60, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'assistant.delta', id: 'a1', text: '[文档](https://example.com)' })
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
  state = applyEvent(state, { type: 'tool', title: 'read', text: '文件内容\n第二行' })
  renderer.render(state)
  let visible = stripControl(terminal.output())
  assert.ok(visible.includes('read'))
  assert.ok(visible.includes('点击或 Ctrl+E 展开'))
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
  state = applyEvent(state, { type: 'tool', title: 'read', text: '文件内容' })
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

test('transcript: 全屏显示历史消息并支持滚动', () => {  const terminal = fakeTerminal(50, 10)
  const renderer = createRenderer(terminal)

  let state = initialState('inline')
  for (let index = 0; index < 20; index += 1) {
    state = applyEvent(state, { type: 'user', text: `第 ${index} 条` })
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
      message: '401 密钥无效。下一步：检查密钥',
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

test('fullscreen: 内容从顶部开始向下排列，不贴底', () => {
  const terminal = fakeTerminal(50, 16)
  const renderer = createRenderer(terminal)

  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'user', text: '你好' })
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
    state = applyEvent(state, { type: 'user', text: `第 ${index} 条` })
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
  assert.ok(visible.includes('_Write your answer here...'))

  const hits = []
  for (let y = 1; y <= 18; y += 1) {
    const hit = renderer.hitList(5, y)
    if (hit !== null && hit.area === 'ask') hits.push(hit.index)
  }
  assert.deepEqual(hits, [0, 1, 2])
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
  state = applyEvent(state, { type: 'user', text: '消息' })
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

test('panel: 内容聚焦时标题显示 ▸，标签聚焦时不显示', () => {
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
  assert.ok(stripControl(content.output()).includes('▸ — 状态 —'))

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
    state = applyEvent(state, { type: 'user', text: '早先的消息' })
    for (let index = 0; index < 20; index += 1) {
      state = applyEvent(state, { type: 'system', text: `line-${index}` })
    }
    renderer.render(state)

    state = applyEvent(state, { type: 'scroll', scroll: 3 })
    terminal.reset()
    renderer.render(state)
    assert.ok(terminal.output().includes('█') || terminal.output().includes('│'))

    terminal.reset()
    mock.timers.tick(5_100)
    assert.ok(!terminal.output().includes('█'))
    assert.ok(!terminal.output().includes('│'))
  } finally {
    mock.timers.reset()
  }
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
