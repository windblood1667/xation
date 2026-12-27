import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyEvent, createRenderer, initialState, stripAnsi } from '../../../tui/src/index.ts'
import type { Key, ViewState } from '../../../tui/src/index.ts'
import { filterPanelLines, panelKeyAction } from '../panel-focus.ts'
import type { PanelKeyState } from '../panel-focus.ts'

function terminal(columns: number, rows: number) {
  let buffer = ''
  return {
    columns,
    rows,
    write(text: string) {
      buffer += text
    },
    output: () => buffer,
    clear() {
      buffer = ''
    },
  }
}

function key(type: string, extra: Record<string, unknown> = {}): Key {
  return { type, ...extra } as Key
}

const PANELS = [
  { title: 'Settings', tabs: ['General', 'Recap'], hasSearch: true },
  { title: 'Status', tabs: ['Overview', 'Plugins', 'MCP'], hasSearch: true },
  { title: 'Plugins', tabs: ['Installed', 'Running'], hasSearch: true },
  { title: 'MCP', tabs: ['Servers', 'Tools'], hasSearch: true },
  { title: 'Context', tabs: ['Usage', 'Details'], hasSearch: true },
] as const

test('e2e panel: 五个面板都支持标签、搜索、过滤、滚动与 Esc 退出', () => {
  for (const panel of PANELS) {
    const out = terminal(80, 24)
    const renderer = createRenderer(out, { color: false, layout: { language: 'en', panelHeight: 6 } })
    const lines = Array.from({ length: 20 }, (_, index) => `row-${index}`)
    let focus: PanelKeyState['focus'] = 'tabs'
    let tab = 0
    let scroll = 0
    let query = ''

    const render = (): void => {
      const visible = filterPanelLines(lines, query, 'en')
      const modalLines = [...visible, '↑↓ Scroll · Esc Close']
      let state = initialState('fullscreen')
      state = applyEvent(state, {
        type: 'modal',
        modal: {
          title: panel.title,
          tabs: panel.tabs,
          tabIndex: tab,
          tabFocus: focus,
          search: query,
          searchActive: focus === 'search',
          searchPlaceholder: 'Search',
          lines: modalLines,
          pinned: 3,
          reserve: 1,
          selectCount: lines.length,
          ensureVisible: scroll,
        },
      })
      out.clear()
      renderer.render(state)
    }

    const apply = (input: Key): void => {
      const action = panelKeyAction(
        {
          focus,
          index: tab,
          count: panel.tabs.length,
          scroll,
          maxScroll: Math.max(0, filterPanelLines(lines, query, 'en').length - 6),
          hasSearch: panel.hasSearch,
        },
        input,
      )
      if (action.type === 'index') tab = action.index
      if (action.type === 'focus') focus = action.focus
      if (action.type === 'scroll') scroll = action.scroll
      if (action.type === 'close') return
      render()
    }

    render()
    const first = stripAnsi(out.output())
    assert.ok(first.includes(panel.title))

    apply(key('right'))
    assert.equal(tab, 1 % panel.tabs.length)
    apply(key('down'))
    assert.equal(focus, 'search')
    assert.equal(searchHitRow(renderer, out.rows) >= 0, true)

    query = 'row-1'
    render()
    assert.ok(stripAnsi(out.output()).includes('row-1'))
    assert.ok(!stripAnsi(out.output()).includes('row-2'))

    query = 'no-match'
    render()
    assert.ok(stripAnsi(out.output()).includes('(No matches)'))

    query = ''
    apply(key('enter'))
    assert.equal(focus, 'content')
    apply(key('down'))
    apply(key('down'))
    assert.ok(scroll >= 1)
    apply(key('shift-tab'))
    assert.equal(focus, 'tabs')
  }
})

function searchHitRow(
  renderer: ReturnType<typeof createRenderer>,
  rows: number,
): number {
  for (let y = 1; y <= rows; y++) {
    if (renderer.hitSearch(5, y)) return y
  }
  return -1
}

test('e2e panel: 搜索框鼠标命中与滚动位置保持可见', () => {
  const out = terminal(80, 24)
  const renderer = createRenderer(out, { color: false, layout: { language: 'en', panelHeight: 4 } })
  let state = initialState('fullscreen') as ViewState
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: 'Status',
      tabs: ['Overview', 'Plugins'],
      tabIndex: 0,
      tabFocus: 'tabs',
      search: '',
      searchActive: false,
      searchPlaceholder: 'Search',
      lines: [...Array.from({ length: 20 }, (_, index) => `row-${index}`), 'Esc Close'],
      pinned: 3,
      reserve: 1,
      selectCount: 20,
      ensureVisible: 15,
    },
  })
  renderer.render(state)
  assert.ok(searchHitRow(renderer, out.rows) >= 1)
  const visible = stripAnsi(out.output())
  assert.ok(visible.includes('row-14') || visible.includes('row-15'))
})
