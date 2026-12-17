import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { Key } from '../../../tui/src/index.ts'
import { filterPanelLines, panelKeyAction, stepFocus } from '../panel-focus.ts'

function key(type: string, extra: Record<string, unknown> = {}): Key {
  return { type, ...extra } as Key
}

const tabs = {
  focus: 'tabs' as const,
  index: 0,
  count: 3,
  scroll: 0,
  maxScroll: 10,
  hasSearch: true,
}

const content = {
  ...tabs,
  focus: 'content' as const,
  scroll: 3,
}

test('panel-focus: 标签区左右循环，下面进搜索；没有搜索时进内容', () => {
  assert.deepEqual(panelKeyAction(tabs, key('left')), { type: 'index', index: 2 })
  assert.deepEqual(panelKeyAction(tabs, key('right')), { type: 'index', index: 1 })
  assert.deepEqual(panelKeyAction(tabs, key('down')), { type: 'focus', focus: 'search' })
  assert.deepEqual(panelKeyAction({ ...tabs, hasSearch: false }, key('down')), {
    type: 'focus',
    focus: 'content',
  })
  assert.deepEqual(panelKeyAction(tabs, key('enter')), { type: 'focus', focus: 'content' })
  assert.deepEqual(panelKeyAction(tabs, key('up')), { type: 'none' })
})

test('panel-focus: 搜索区上回标签、下进内容', () => {
  const search = { ...tabs, focus: 'search' as const }
  assert.deepEqual(panelKeyAction(search, key('up')), { type: 'focus', focus: 'tabs' })
  assert.deepEqual(panelKeyAction(search, key('down')), { type: 'focus', focus: 'content' })
  assert.deepEqual(panelKeyAction(search, key('enter')), { type: 'focus', focus: 'content' })
  assert.deepEqual(panelKeyAction(search, key('wheel', { direction: 'up' })), {
    type: 'none',
  })
})

test('panel-focus: 内容区上下滚动，顶部上键回搜索；没有搜索时回标签', () => {
  assert.deepEqual(panelKeyAction(content, key('up')), { type: 'scroll', scroll: 2 })
  assert.deepEqual(panelKeyAction({ ...content, scroll: 0 }, key('up')), {
    type: 'focus',
    focus: 'search',
  })
  assert.deepEqual(panelKeyAction({ ...content, scroll: 0, hasSearch: false }, key('up')), {
    type: 'focus',
    focus: 'tabs',
  })
  assert.deepEqual(panelKeyAction(content, key('down')), { type: 'scroll', scroll: 4 })
  assert.deepEqual(panelKeyAction(content, key('left')), { type: 'none' })
  assert.deepEqual(panelKeyAction(content, key('right')), { type: 'none' })
})

test('panel-focus: 滚轮与翻页方向跟上下键一致', () => {
  assert.deepEqual(panelKeyAction(content, key('wheel', { direction: 'up' })), {
    type: 'scroll',
    scroll: 0,
  })
  assert.deepEqual(panelKeyAction(content, key('wheel', { direction: 'down' })), {
    type: 'scroll',
    scroll: 6,
  })
  assert.deepEqual(panelKeyAction(content, key('pageup')), { type: 'scroll', scroll: 0 })
  assert.deepEqual(panelKeyAction(content, key('pagedown')), { type: 'scroll', scroll: 8 })
})

test('panel-focus: 滚动不越过内容底部', () => {
  const bottom = { ...content, scroll: 9, maxScroll: 10 }
  assert.deepEqual(panelKeyAction(bottom, key('down')), { type: 'scroll', scroll: 10 })
  assert.deepEqual(panelKeyAction(bottom, key('pagedown')), { type: 'scroll', scroll: 10 })
  assert.deepEqual(panelKeyAction(bottom, key('wheel', { direction: 'down' })), {
    type: 'scroll',
    scroll: 10,
  })
})

test('focus chain: 设置页标签→搜索→内容，反向对称', () => {
  const order = ['tabs', 'search', 'content'] as const
  assert.equal(stepFocus(order, 'tabs', 'down'), 'search')
  assert.equal(stepFocus(order, 'search', 'down'), 'content')
  assert.equal(stepFocus(order, 'content', 'up'), 'search')
  assert.equal(stepFocus(order, 'search', 'up'), 'tabs')
  assert.equal(stepFocus(order, 'tabs', 'up'), 'tabs')
  assert.equal(stepFocus(order, 'content', 'down'), 'content')
})

test('focus chain: 会话页搜索↔列表', () => {
  const order = ['search', 'content'] as const
  assert.equal(stepFocus(order, 'search', 'down'), 'content')
  assert.equal(stepFocus(order, 'content', 'up'), 'search')
  assert.equal(stepFocus(order, 'search', 'up'), 'search')
  assert.equal(stepFocus(order, 'content', 'down'), 'content')
})

test('filter: 空查询返回全部，命中只保留匹配行，无结果给明确空状态', () => {
  const lines = ['alpha', 'Beta', 'gamma']
  assert.deepEqual(filterPanelLines(lines, ''), lines)
  assert.deepEqual(filterPanelLines(lines, 'bet'), ['Beta'])
  assert.deepEqual(filterPanelLines(lines, 'zzz', 'zh-CN'), ['（没有匹配项）'])
  assert.deepEqual(filterPanelLines(lines, 'zzz', 'en'), ['(No matches)'])
})

test('panel-focus: Esc 关闭，Enter 刷新，Shift+Tab 回标签', () => {
  assert.deepEqual(panelKeyAction(tabs, key('escape')), { type: 'close' })
  assert.deepEqual(panelKeyAction(content, key('enter')), { type: 'refresh' })
  assert.deepEqual(panelKeyAction(content, key('shift-tab')), {
    type: 'focus',
    focus: 'tabs',
  })
})
