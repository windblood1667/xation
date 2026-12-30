import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createRenderer } from '../src/render.ts'
import { MARGIN_DARK_COLORS } from '../src/theme.ts'
import { applyEvent, initialState } from '../src/store.ts'
import { parseLayoutTheme } from '../src/layout.ts'
import { stripAnsi } from '../src/wrap.ts'

function terminal(columns: number, rows: number): {
  write(text: string): void
  output(): string
  readonly columns: number
  readonly rows: number
} {
  let buffer = ''
  return {
    write(text: string) { buffer += text },
    output: () => buffer,
    columns,
    rows,
  }
}

function rowsOf(output: string, count: number): string[] {
  const result = Array.from({ length: count }, () => '')
  const pattern = /\x1b\[(\d+);1H\x1b\[K([^\x1b]*)/g
  for (const match of output.matchAll(pattern)) {
    const row = Number(match[1]) - 1
    if (row >= 0 && row < count) result[row] = stripAnsi(match[2] ?? '')
  }
  return result
}

const COLS = {
  width: 100,
  rows: 20,
}

test('layout theme can place the composer above the transcript', () => {
  const out = terminal(COLS.width, COLS.rows)
  const renderer = createRenderer(out, {
    color: false,
    colors: MARGIN_DARK_COLORS,
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'top',
      root: {
        type: 'column',
        children: [
          { type: 'component', component: 'composer', height: 'auto' },
          { type: 'component', component: 'transcript', grow: 1 },
          { type: 'component', component: 'statusline', height: 1 },
        ],
      },
    }),
  })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'hello' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a', text: 'world' })
  renderer.render(state)
  const rows = rowsOf(out.output(), COLS.rows)
  assert.ok(rows.slice(0, 3).some((row) => row.includes('─')), rows.slice(0, 4).join('\n'))
  const messageRow = rows.findIndex((row) => row.includes('hello'))
  assert.ok(messageRow >= 3, rows.join('\n'))
})

test('layout theme can place the composer in a right column', () => {
  const out = terminal(COLS.width, COLS.rows)
  const renderer = createRenderer(out, {
    color: false,
    colors: MARGIN_DARK_COLORS,
    layout: { language: 'en' },
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'right',
      root: {
        type: 'row',
        children: [
          {
            type: 'column',
            grow: 1,
            children: [
              { type: 'component', component: 'transcript', grow: 1 },
              { type: 'component', component: 'statusline', height: 1 },
            ],
          },
          { type: 'component', component: 'composer', width: 30, height: 'auto' },
        ],
      },
    }),
  })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'left side message' })
  state = applyEvent(state, { type: 'status', status: { mode: 'auto', model: 'm' } })
  renderer.render(state)
  const rows = rowsOf(out.output(), COLS.rows)
  const inputRow = rows.findIndex((row) => row.slice(70).includes('>'))
  assert.ok(inputRow >= 0, rows.join('\n'))
  const statusRow = rows.findIndex((row) => row.includes('auto'))
  assert.ok(statusRow >= 0)
  assert.equal(renderer.hit(2, statusRow + 1), 'mode')
})

test('layout lines resolve session and plugin variables with fill', () => {
  const out = terminal(60, 6)
  const renderer = createRenderer(out, {
    color: false,
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'line',
      root: {
        type: 'column',
        children: [
          { type: 'line', template: '{session} {fill} {jobs.running}', height: 1 },
          { type: 'component', component: 'composer', grow: 1 },
        ],
      },
    }),
  })
  renderer.setVariables({ 'jobs.running': '2 running' })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'session', name: 'Storage review' })
  renderer.render(state)
  const first = rowsOf(out.output(), 6)[0] ?? ''
  assert.ok(first.startsWith('Storage review'))
  assert.ok(first.trimEnd().endsWith('2 running'))
})

test('layout split switches the composition when the terminal is narrow', () => {
  const layout = parseLayoutTheme({
    version: 1,
    name: 'responsive',
    root: {
      type: 'split',
      when: { minWidth: 90 },
      wide: {
        type: 'row',
        children: [
          { type: 'component', component: 'transcript', grow: 1 },
          { type: 'component', component: 'composer', width: 30 },
        ],
      },
      narrow: {
        type: 'column',
        children: [
          { type: 'component', component: 'composer', height: 'auto' },
          { type: 'component', component: 'transcript', grow: 1 },
        ],
      },
    },
  })
  for (const [columns, rightSide] of [[100, true], [70, false]] as const) {
    const out = terminal(columns, 12)
    const renderer = createRenderer(out, { color: false, layout: { language: 'en' }, themeLayout: layout })
    let state = initialState('fullscreen')
    state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'message' })
    renderer.render(state)
    const rows = rowsOf(out.output(), 12)
    const inputRow = rows.findIndex((row) => row.includes('│>'))
    assert.ok(inputRow >= 0, rows.join('\n'))
    assert.equal((rows[inputRow]?.indexOf('│>') ?? 0) > 50, rightSide, rows.join('\n'))
  }
})

test('transcript direction reverse puts the newest turn at the top', () => {
  const out = terminal(80, 18)
  const renderer = createRenderer(out, {
    color: false,
    colors: MARGIN_DARK_COLORS,
    layout: { language: 'en' },
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'reverse',
      root: {
        type: 'column',
        children: [
          { type: 'component', component: 'transcript', grow: 1, direction: 'reverse' },
          { type: 'component', component: 'composer', height: 'auto' },
        ],
      },
    }),
  })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'FIRST-TURN' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: 'first answer' })
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'SECOND-TURN' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a2', text: 'second answer' })
  renderer.render(state)
  const content = rowsOf(out.output(), 18).join('\n')
  assert.ok(content.indexOf('SECOND-TURN') < content.indexOf('FIRST-TURN'), content)
})

test('registered components render their own content and action hit regions', () => {
  const out = terminal(70, 12)
  const renderer = createRenderer(out, {
    color: false,
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'contribution',
      root: {
        type: 'column',
        children: [
          { type: 'component', component: 'demo.jobs', height: 'auto' },
          { type: 'component', component: 'composer', grow: 1 },
        ],
      },
    }),
  })
  renderer.setComponents([{
    id: 'demo.jobs',
    title: 'Jobs',
    body: 'one task running',
    actions: [{ id: 'stop', label: 'Stop' }],
  }])
  renderer.render(initialState('fullscreen'))
  const rows = rowsOf(out.output(), 12)
  const actionRow = rows.findIndex((row) => row.includes('[Stop]')) + 1
  assert.ok(actionRow > 0, rows.join('\n'))
  const column = (rows[actionRow - 1]?.indexOf('[Stop]') ?? 0) + 1
  assert.deepEqual(renderer.hitComponent(column, actionRow), {
    componentId: 'demo.jobs',
    actionId: 'stop',
  })
})

test('plugin-contributed text and variables cannot inject terminal control sequences', () => {
  const out = terminal(70, 8)
  const renderer = createRenderer(out, {
    color: false,
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'safe',
      root: {
        type: 'column',
        children: [
          { type: 'line', template: '{demo.value} {fill}', height: 1 },
          { type: 'component', component: 'demo.panel', height: 'auto' },
          { type: 'component', component: 'composer', grow: 1 },
        ],
      },
    }),
  })
  renderer.setVariables({ 'demo.value': 'safe\x1b[31mred' })
  renderer.setComponents([{
    id: 'demo.panel',
    title: '\x1b[31mTitle',
    body: 'body\x1b[32mgreen',
    actions: [{ id: 'run', label: '\x1b[31mRun' }],
  }])
  renderer.render(initialState('fullscreen'))
  const rendered = out.output()
  assert.ok(!rendered.includes('\x1b[31m'))
  assert.ok(!rendered.includes('\x1b[32m'))
  assert.ok(stripAnsi(rendered).includes('[Run]'))
})

test('theme notification component replaces the legacy overlay position', () => {
  const out = terminal(60, 8)
  const renderer = createRenderer(out, {
    color: false,
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'notice',
      root: {
        type: 'column',
        children: [
          { type: 'component', component: 'notification', height: 'auto' },
          { type: 'component', component: 'composer', grow: 1 },
        ],
      },
    }),
  })
  renderer.render(initialState('fullscreen'))
  renderer.notify('saved to disk', 'status')
  assert.equal((out.output().match(/✓ saved to disk/g) ?? []).length, 1)
})

test('theme style tokens render box composer, card banner, and stream prefixes', () => {
  const out = terminal(80, 18)
  const renderer = createRenderer(out, {
    color: false,
    colors: MARGIN_DARK_COLORS,
    layout: { language: 'en', banner: true },
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'claude-style',
      style: {
        composer: 'box',
        prompt: '❯ ',
        banner: 'card',
        bannerTitle: 'Claude Code',
        timelineStyle: 'stream',
        userPrefix: '❯ ',
        assistantPrefix: '● ',
        workedPrefix: '✻ ',
      },
      root: {
        type: 'column',
        children: [
          { type: 'component', component: 'transcript', grow: 1 },
          { type: 'component', component: 'composer', height: 'auto' },
        ],
      },
    }),
  })
  let state = initialState('fullscreen')
  renderer.render(state)
  const emptyText = rowsOf(out.output(), 18).join('\n')
  assert.match(emptyText, /╭─ Claude Code/)
  assert.match(emptyText, /╰─+╯/)
  assert.match(emptyText, /│❯/)

  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'hello' })
  state = applyEvent(state, { type: 'block.delta', kind: 'assistant', skipEmptyStart: true, id: 'a1', text: 'world' })
  renderer.render(state)
  const chatText = rowsOf(out.output(), 18).join('\n')
  assert.match(chatText, /❯ hello/)
  assert.match(chatText, /● world/)
})

test('theme style rejects invalid composer value', () => {
  assert.throws(
    () =>
      parseLayoutTheme({
        version: 1,
        name: 'bad-style',
        style: { composer: 'invalid' },
        root: {
          type: 'column',
          children: [{ type: 'component', component: 'composer', grow: 1 }],
        },
      }),
    /Invalid theme layout/,
  )
})

test('theme style enforces kvGap >= 1, kvMaxGap >= kvGap, and renders column/spread KV rows', () => {
  assert.throws(
    () =>
      parseLayoutTheme({
        version: 1,
        name: 'bad-gap',
        style: { kvGap: 0 },
        root: {
          type: 'column',
          children: [{ type: 'component', component: 'composer', grow: 1 }],
        },
      }),
    /Invalid theme layout/,
  )
  assert.throws(
    () =>
      parseLayoutTheme({
        version: 1,
        name: 'bad-max-gap',
        style: { kvGap: 4, kvMaxGap: 2 },
        root: {
          type: 'column',
          children: [{ type: 'component', component: 'composer', grow: 1 }],
        },
      }),
    /Invalid theme layout/,
  )

  const makePreferences = (align: 'column' | 'spread', cols: number) => {
    const out = terminal(cols, 14)
    const renderer = createRenderer(out, {
      color: false,
      themeLayout: parseLayoutTheme({
        version: 1,
        name: `prefs-${align}`,
        style: {
          screenMargin: 2,
          kvGap: 1,
          kvMaxGap: 3,
          kvToggleLeft: '[ ',
          kvToggleRight: ' ]',
          kvAlign: align,
          kvActiveKeyRole: 'bold',
          kvActiveValueRole: 'bold',
          kvInactiveKeyRole: 'muted',
          kvInactiveValueRole: 'faint',
          kvMarkerRole: 'accent',
          kvCompactHeight: 13,
          kvTinyHeight: 9,
          kvMarginNarrowWidth: 28,
          kvMarginTinyWidth: 18,
          kvShortHint: '↑↓ · ←→',
        },
        root: {
          type: 'column',
          children: [{ type: 'component', component: 'composer', grow: 1 }],
        },
      }),
    })
    const state = applyEvent(initialState('fullscreen'), {
      type: 'setup',
      setup: {
        phase: 'preferences',
        presets: [],
        presetIndex: 0,
        fieldIndex: 0,
        message: null,
        fields: [
          { key: 'updateCheck', label: 'Update check', value: 'On (default)', secret: false },
          { key: 'sessionStorage', label: 'Default storage', value: 'Linear', secret: false },
        ],
      },
    })
    renderer.render(state)
    return rowsOf(out.output(), 14)
  }

  const colRows = makePreferences('column', 60)
  const colLine = colRows.find((r) => r.includes('Update check')) ?? ''
  assert.match(colLine, /Update check\s+\[ On \(default\) \]/)

  const spreadRows = makePreferences('spread', 60)
  const spreadLine = spreadRows.find((r) => r.includes('Update check')) ?? ''
  assert.ok(spreadLine.indexOf('[ On (default) ]') > colLine.indexOf('[ On (default) ]'))

  const tightRows = makePreferences('column', 36)
  const tightLine = tightRows.find((r) => r.includes('Update check')) ?? ''
  assert.match(tightLine, /Update check\s+\[/)
})

test('theme style.blocks hides thinking at display layer without losing state', () => {
  const baseRoot = {
    type: 'column' as const,
    children: [
      { type: 'component' as const, component: 'transcript', grow: 1 },
      { type: 'component' as const, component: 'composer', height: 'auto' as const },
    ],
  }
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'block.append', kind: 'user', text: 'hi' })
  state = applyEvent(state, {
    type: 'block.delta',
    id: 't1',
    kind: 'thinking',
    text: 'secret reasoning',
    skipEmptyStart: true,
  })
  state = applyEvent(state, { type: 'block.end', id: 't1' })
  state = applyEvent(state, { type: 'expand.tools', expanded: true })
  state = applyEvent(state, {
    type: 'block.delta',
    id: 'a1',
    kind: 'assistant',
    text: 'hello!',
    skipEmptyStart: true,
  })

  const hiddenOut = terminal(80, 16)
  const hiddenRenderer = createRenderer(hiddenOut, {
    color: false,
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'hide-thinking',
      style: {
        timelineStyle: 'stream',
        blocks: { thinking: { visible: false } },
      },
      root: baseRoot,
    }),
  })
  hiddenRenderer.render(state)
  const hiddenText = rowsOf(hiddenOut.output(), 16).join('\n')
  assert.ok(!hiddenText.includes('secret reasoning'), hiddenText)
  assert.ok(hiddenText.includes('hello!'), hiddenText)
  // State still holds the thinking block so switching themes restores it.
  assert.equal(state.messages.some((m) => m.kind === 'thinking'), true)

  const shownOut = terminal(80, 16)
  const shownRenderer = createRenderer(shownOut, {
    color: false,
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'show-thinking',
      style: { timelineStyle: 'stream' },
      root: baseRoot,
    }),
  })
  shownRenderer.render(state)
  const shownText = rowsOf(shownOut.output(), 16).join('\n')
  assert.ok(shownText.includes('secret reasoning'), shownText)
})

test('custom block kind renders with declared behavior and theme style.blocks override', () => {
  const out = terminal(80, 16)
  const renderer = createRenderer(out, {
    color: false,
    themeLayout: parseLayoutTheme({
      version: 1,
      name: 'custom-block',
      style: {
        timelineStyle: 'stream',
        blocks: {
          diagnostic: { prefix: '★ ', color: 'green' },
        },
      },
      root: {
        type: 'column',
        children: [
          { type: 'component', component: 'transcript', grow: 1 },
          { type: 'component', component: 'composer', height: 'auto' },
        ],
      },
    }),
  })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'block.append',
    id: 'd1',
    kind: 'diagnostic',
    title: 'env-check',
    text: 'all systems green',
    behavior: { role: 'notice', collapsible: false },
  })
  renderer.render(state)
  const text = rowsOf(out.output(), 16).join('\n')
  assert.ok(text.includes('★ all systems green'), text)
})

test('theme style.blocks rejects invalid entries', () => {
  assert.throws(
    () =>
      parseLayoutTheme({
        version: 1,
        name: 'bad-block-color',
        style: { blocks: { thinking: { color: 'neon' } } },
        root: {
          type: 'column',
          children: [{ type: 'component', component: 'composer', grow: 1 }],
        },
      }),
    /Invalid theme layout/,
  )
  assert.throws(
    () =>
      parseLayoutTheme({
        version: 1,
        name: 'bad-block-visible',
        style: { blocks: { thinking: { visible: 'no' } } },
        root: {
          type: 'column',
          children: [{ type: 'component', component: 'composer', grow: 1 }],
        },
      }),
    /Invalid theme layout/,
  )
})
