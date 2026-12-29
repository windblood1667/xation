import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createRenderer } from '../src/render.ts'
import { applyEvent, initialState } from '../src/store.ts'
import type { ViewState } from '../src/store.ts'

interface Screen {
  readonly write: (text: string) => void
  readonly columns: number
  readonly rows: number
  grid: () => string[]
  scrollback: () => string[]
  cursor: () => readonly [number, number]
  raw: () => string
}

function createScreen(rows: number, columns: number): Screen {
  const cells = Array.from({ length: rows }, () => Array<string>(columns).fill(' '))
  const history: string[] = []
  let row = 0
  let column = 0
  let rawOutput = ''
  const rowText = (line: string[]): string => line.join('').replace(/\s+$/u, '')
  const scrollUp = (count = 1): void => {
    for (let index = 0; index < count; index += 1) {
      const removed = cells.shift()
      if (removed !== undefined) history.push(rowText(removed))
      cells.push(Array<string>(columns).fill(' '))
    }
  }
  const write = (text: string): void => {
    rawOutput += text
    let index = 0
    while (index < text.length) {
      const character = text[index]
      if (character === '\x1b') {
        if (text[index + 1] === '[') {
          let end = index + 2
          while (end < text.length && !/[A-Za-z]/.test(text[end] ?? '')) end += 1
          const final = text[end] ?? ''
          const params = text.slice(index + 2, end)
          if (params.startsWith('?') || params.startsWith('>')) {
            index = end + 1
            continue
          }
          if (final === 'H' || final === 'f') {
            const [nextRow, nextColumn] = params.split(';').map((value) => Number(value) || 1)
            row = Math.min(rows - 1, Math.max(0, (nextRow ?? 1) - 1))
            column = Math.min(columns - 1, Math.max(0, (nextColumn ?? 1) - 1))
          } else if (final === 'A') {
            row = Math.max(0, row - (Number(params) || 1))
          } else if (final === 'B') {
            row = Math.min(rows - 1, row + (Number(params) || 1))
          } else if (final === 'G') {
            column = Math.min(columns - 1, Math.max(0, (Number(params) || 1) - 1))
          } else if (final === 'K') {
            for (let col = params === '2' ? 0 : column; col < columns; col += 1) {
              const line = cells[row]
              if (line !== undefined) line[col] = ' '
            }
          } else if (final === 'J') {
            if (params === '2') {
              for (const line of cells) line.fill(' ')
            } else {
              for (let col = column; col < columns; col += 1) {
                const line = cells[row]
                if (line !== undefined) line[col] = ' '
              }
              for (let next = row + 1; next < rows; next += 1) {
                cells[next]?.fill(' ')
              }
            }
          }
          index = end + 1
          continue
        }
        if (text[index + 1] === ']') {
          const bell = text.indexOf('\x07', index)
          const terminator = text.indexOf('\x1b\\', index)
          const ends = [bell, terminator].filter((position) => position >= 0)
          if (ends.length === 0) break
          const end = Math.min(...ends)
          index = end + (text.startsWith('\x1b\\', end) ? 2 : 1)
          continue
        }
        index += 2
        continue
      }
      if (character === '\r') {
        column = 0
        index += 1
        continue
      }
      if (character === '\n') {
        if (row === rows - 1) scrollUp(1)
        else row += 1
        index += 1
        continue
      }
      if (character === '\x07') {
        index += 1
        continue
      }
      const line = cells[row]
      if (line !== undefined) line[column] = character ?? ' '
      if (column < columns - 1) column += 1
      index += 1
    }
  }
  return {
    write,
    columns,
    rows,
    grid: () => cells.map(rowText),
    scrollback: () => [...history],
    cursor: () => [row, column],
    raw: () => rawOutput,
  }
}

function setup(rows = 16, columns = 60): {
  screen: Screen
  renderer: ReturnType<typeof createRenderer>
  base: () => ViewState
} {
  const screen = createScreen(rows, columns)
  const renderer = createRenderer(
    { write: screen.write, columns: screen.columns, rows: screen.rows },
    { color: false, layout: { language: 'en' } },
  )
  const base = (): ViewState =>
    applyEvent(initialState('inline'), { type: 'status', status: { model: 'echo' } })
  return { screen, renderer, base }
}

function filledConversation(count = 5): {
  screen: Screen
  renderer: ReturnType<typeof createRenderer>
  state: ViewState
} {
  const { screen, renderer, base } = setup()
  let state = base()
  for (let index = 0; index < count; index += 1) {
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: `msg ${index}` })
    renderer.render(state)
  }
  return { screen, renderer, state }
}

const nonEmpty = (lines: readonly string[]): string[] => lines.filter((line) => line.length > 0)

test('classic: 弹窗开关恢复原画面与原滚动位置，不把历史推入滚动区', () => {
  const { screen, renderer, state } = filledConversation()
  const beforeGrid = screen.grid()
  const beforeScrollback = screen.scrollback()
  const beforeCursor = screen.cursor()
  const modal = {
    type: 'modal' as const,
    modal: {
      title: 'Models',
      lines: ['a', 'b', 'c', 'd', 'e', 'f'],
      selected: 0,
      selectCount: 6,
      pinned: 1,
      reserve: 1,
      dismissible: true,
    },
  }
  for (let cycle = 0; cycle < 3; cycle += 1) {
    let open = applyEvent(state, modal)
    renderer.render(open)
    assert.ok(screen.grid().join('\n').includes('Models'))
    assert.deepEqual(screen.scrollback(), beforeScrollback)
    open = applyEvent(open, { type: 'modal', modal: null })
    renderer.render(open)
    assert.deepEqual(screen.grid(), beforeGrid)
    assert.deepEqual(screen.scrollback(), beforeScrollback)
    assert.deepEqual(screen.cursor(), beforeCursor)
  }
  assert.ok(!screen.raw().includes('\x1b[?1049h'))
  assert.ok(!screen.raw().includes('\x1b[?1003h'))
  assert.ok(!screen.raw().includes('\x1b[2J'))
  renderer.close()
})

test('classic: 流式回答完成后进入滚动区，历史顺序完整且不重复', () => {
  const { screen, renderer, base } = setup()
  let state = base()
  for (let index = 0; index < 3; index += 1) {
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: `msg ${index}` })
    renderer.render(state)
  }
  for (let index = 1; index <= 25; index += 1) {
    state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: `line-${index}\n` })
    renderer.render(state)
  }
  state = applyEvent(state, { type: 'block.end', id: 'a1' })
  renderer.render(state)

  const combined = [...screen.scrollback(), ...screen.grid()].map((line) => line.trimEnd())
  for (let index = 0; index < 3; index += 1) {
    assert.equal(combined.filter((line) => line.includes(`> msg ${index}`)).length, 1)
  }
  for (let index = 1; index <= 25; index += 1) {
    const token = `line-${index}`
    assert.equal(
      combined.filter((line) => line.trim().split(/\s+/u).pop() === token).length,
      1,
      `expected one ${token}`,
    )
  }
  assert.ok(nonEmpty(screen.grid()).some((line) => line.includes('╭')))
  renderer.close()
})

test('classic: 弹窗期间完成的新消息在关闭后按顺序出现，不丢历史', () => {
  const { screen, renderer, state } = filledConversation()
  let current = applyEvent(state, {
    type: 'modal',
    modal: {
      title: 'Models',
      lines: ['a', 'b', 'c', 'd', 'e', 'f'],
      selected: 0,
      selectCount: 6,
      pinned: 1,
      reserve: 1,
      dismissible: true,
    },
  })
  renderer.render(current)
  const scrollbackDuring = screen.scrollback()
  current = applyEvent(current, { type: 'block.append', kind: 'user', text: 'arrived during modal' })
  renderer.render(current)
  assert.deepEqual(screen.scrollback(), scrollbackDuring)
  assert.ok(!screen.grid().join('\n').includes('arrived during modal'))

  current = applyEvent(current, { type: 'modal', modal: null })
  renderer.render(current)
  const combined = [...screen.scrollback(), ...screen.grid()].map((line) => line.trimEnd())
  const order = [
    ...Array.from({ length: 5 }, (_, index) => `> msg ${index}`),
    '> arrived during modal',
  ]
  let cursor = 0
  for (const expected of order) {
    const position = combined.findIndex((line, index) => index >= cursor && line.includes(expected))
    assert.ok(position >= cursor, `missing or out of order: ${expected}`)
    cursor = position + 1
  }
  for (const expected of order) {
    assert.equal(combined.filter((line) => line.includes(expected)).length, 1)
  }
  assert.ok(screen.cursor()[0] < screen.rows)
  renderer.close()
})

test('classic: 设置类面板更新界面语言或换行设置时保留历史与滚动区', () => {
  const { screen, renderer, state } = filledConversation(5)
  let current = applyEvent(state, {
    type: 'modal',
    modal: {
      title: 'Settings',
      lines: ['General  en', 'Theme  margin-dark'],
      tabs: ['General', 'Recap'],
      tabIndex: 0,
      tabFocus: 'tabs',
      search: '',
      searchActive: false,
      selectCount: 2,
      pinned: 3,
      reserve: 1,
      dismissible: true,
    },
  })
  renderer.render(current)
  const scrollbackDuring = screen.scrollback()
  assert.ok(screen.grid().join('\n').includes('Settings'))
  renderer.update({ layout: { language: 'zh-CN' } })
  assert.deepEqual(screen.scrollback(), scrollbackDuring)
  assert.ok(screen.grid().join('\n').includes('Settings'))
  current = applyEvent(current, { type: 'modal', modal: null })
  renderer.render(current)
  assert.deepEqual(screen.scrollback(), scrollbackDuring)
  const combined = [...screen.scrollback(), ...screen.grid()]
  for (let index = 0; index < 5; index += 1) {
    assert.equal(combined.filter((line) => line.includes(`> msg ${index}`)).length, 1)
  }
  assert.ok(screen.grid().some((line) => line.includes('╭')))
  renderer.close()
})

test('classic: 标签面板、日历明细与确认弹窗在 classic 内切换并恢复原画面', () => {
  const { screen, renderer, state } = filledConversation(4)
  const beforeGrid = screen.grid()
  const beforeScrollback = screen.scrollback()
  let current = applyEvent(state, {
    type: 'modal',
    modal: {
      title: 'Status',
      tabs: ['Overview', 'Version'],
      tabIndex: 0,
      tabFocus: 'tabs',
      search: '',
      searchActive: false,
      searchPlaceholder: 'Search',
      lines: Array.from({ length: 12 }, (_, index) => `row-${index}`),
      selectCount: 12,
      pinned: 3,
      reserve: 1,
      dismissible: true,
    },
  })
  renderer.render(current)
  assert.ok(screen.grid().join('\n').includes('Overview'))
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  const beforeScroll = screen.grid()
  current = applyEvent(current, { type: 'scroll', scroll: 4 })
  renderer.render(current)
  assert.notDeepEqual(screen.grid(), beforeScroll)
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  current = applyEvent(current, { type: 'scroll', scroll: 0 })
  current = applyEvent(current, {
    type: 'modal',
    modal: {
      title: 'Usage · 2026-12-19',
      lines: ['Detail line 1', 'Detail line 2', 'Esc Back'],
      pinned: 1,
      reserve: 1,
      dismissible: true,
    },
  })
  renderer.render(current)
  assert.ok(screen.grid().join('\n').includes('Detail line 1'))
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  current = applyEvent(current, {
    type: 'modal',
    modal: {
      title: 'Remove plugin',
      lines: ['danger line', 'Press Enter 3 times'],
      selected: 1,
      dangerLines: [1],
      pinned: 1,
      reserve: 1,
      dismissible: true,
    },
  })
  renderer.render(current)
  assert.ok(screen.grid().join('\n').includes('danger line'))
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  current = applyEvent(current, { type: 'modal', modal: null })
  renderer.render(current)
  assert.deepEqual(screen.grid(), beforeGrid)
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  renderer.close()
})

test('classic: 引导表单与转录页开关恢复原画面，滚动区不变', () => {
  const { screen, renderer, state } = filledConversation(4)
  const beforeGrid = screen.grid()
  const beforeScrollback = screen.scrollback()
  let current = applyEvent(state, {
    type: 'setup',
    setup: {
      phase: 'credentials',
      presets: [],
      presetIndex: 0,
      fields: [
        { key: 'name', label: 'Name', value: 'OpenAI', secret: false },
        { key: 'url', label: 'API endpoint', value: 'https://example.test/v1', secret: false },
        { key: 'key', label: 'API key', value: 'secret', secret: true },
      ],
      fieldIndex: 2,
      message: null,
    },
  })
  renderer.render(current)
  assert.ok(screen.grid().join('\n').includes('API key'))
  assert.ok(!screen.grid().join('\n').includes('secret'))
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  current = applyEvent(current, { type: 'setup', setup: null })
  renderer.render(current)
  assert.deepEqual(screen.grid(), beforeGrid)
  assert.deepEqual(screen.scrollback(), beforeScrollback)

  current = applyEvent(current, { type: 'transcript', open: true })
  renderer.render(current)
  assert.ok(screen.grid().join('\n').includes('msg 3'))
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  current = applyEvent(current, { type: 'transcript.scroll', scroll: 3 })
  renderer.render(current)
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  current = applyEvent(current, { type: 'transcript', open: false })
  renderer.render(current)
  assert.deepEqual(screen.grid(), beforeGrid)
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  renderer.close()
})

test('classic: 手动重绘与保留输入的选择器恢复原画面与滚动区', () => {
  const { screen, renderer, state } = filledConversation(5)
  const beforeGrid = screen.grid()
  const beforeScrollback = screen.scrollback()
  renderer.redraw()
  assert.deepEqual(screen.grid(), beforeGrid)
  assert.deepEqual(screen.scrollback(), beforeScrollback)

  const input = applyEvent(
    applyEvent(state, { type: 'input', text: '/mode' }),
    { type: 'cursor', cursor: 5 },
  )
  renderer.render(input)
  const selected = applyEvent(input, {
    type: 'ask',
    ask: {
      question: 'Mode',
      options: ['manual', 'plan'],
      allowInput: false,
      secret: false,
      value: '',
      cursor: 0,
      index: 1,
      keepInput: true,
    },
  })
  renderer.render(selected)
  assert.ok(screen.grid().join('\n').includes('> /mode'))
  assert.ok(screen.grid().join('\n').includes('Mode'))
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  const closed = applyEvent(selected, { type: 'ask', ask: null })
  renderer.render(closed)
  assert.ok(screen.grid().some((line) => line.includes('> /mode')))
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  renderer.close()
})

test('classic: 建议列表与询问框开关恢复原画面，滚动区不变', () => {
  const { screen, renderer, state } = filledConversation(3)
  const beforeGrid = screen.grid()
  const beforeScrollback = screen.scrollback()
  let current = state
  for (const text of ['/', '/mode']) {
    current = applyEvent(current, { type: 'input', text })
    renderer.render(current)
  }
  assert.notDeepEqual(screen.grid(), beforeGrid)
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  current = applyEvent(current, { type: 'input', text: '' })
  renderer.render(current)
  assert.deepEqual(screen.grid(), beforeGrid)
  assert.deepEqual(screen.scrollback(), beforeScrollback)

  current = applyEvent(current, {
    type: 'ask',
    ask: {
      question: 'Pick?',
      options: ['A', 'B'],
      allowInput: true,
      secret: false,
      value: '',
      cursor: 0,
      index: 0,
    },
  })
  renderer.render(current)
  assert.ok(screen.grid().join('\n').includes('Pick?'))
  current = applyEvent(current, { type: 'ask', ask: null })
  renderer.render(current)
  assert.deepEqual(screen.grid(), beforeGrid)
  assert.deepEqual(screen.scrollback(), beforeScrollback)
  renderer.close()
})
