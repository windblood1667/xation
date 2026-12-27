import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRenderer, MARGIN_DARK_COLORS } from '../../../tui/src/index.ts'
import { initialState } from '../../../tui/src/store.ts'
import { loadResolvedTheme } from '../config.ts'

function output(columns: number, rows: number): {
  write(text: string): void
  text(): string
  readonly columns: number
  readonly rows: number
} {
  let buffer = ''
  return { write: (chunk) => { buffer += chunk }, text: () => buffer, columns, rows }
}

function rowsOf(text: string, count: number): string[] {
  const result = Array.from({ length: count }, () => '')
  const pattern = /\x1b\[(\d+);1H\x1b\[K([^\x1b]*)/g
  for (const match of text.matchAll(pattern)) {
    const row = Number(match[1]) - 1
    if (row >= 0 && row < count) result[row] = match[2] ?? ''
  }
  return result
}

test('bundled right-input theme keeps the composer inside the side column', () => {
  const theme = loadResolvedTheme('right-input', '')
  assert.ok(theme.layout)
  const terminal = output(110, 20)
  const renderer = createRenderer(terminal, {
    color: false,
    colors: MARGIN_DARK_COLORS,
    themeLayout: theme.layout,
    layout: { language: 'en' },
  })
  renderer.render(initialState('fullscreen'))
  const rows = rowsOf(terminal.text(), 20)
  const inputRule = rows.findIndex((row) => row.includes('─'))
  assert.ok(inputRule >= 0, rows.join('\n'))
  assert.ok((rows[inputRule]?.indexOf('─') ?? 0) > 65, rows.join('\n'))
})

test('bundled workspace theme renders registered plugin components and actions', () => {
  const theme = loadResolvedTheme('workspace', '')
  assert.ok(theme.layout)
  const terminal = output(110, 20)
  const renderer = createRenderer(terminal, {
    color: false,
    colors: MARGIN_DARK_COLORS,
    themeLayout: theme.layout,
  })
  renderer.setComponents([
    {
      id: 'usage-calendar.month',
      title: 'Usage this month',
      body: '3 active days',
      actions: [{ id: 'refresh', label: 'Refresh' }],
    },
    {
      id: 'job-runner.jobs',
      title: 'Background jobs',
      body: 'No jobs',
    },
  ])
  renderer.render(initialState('fullscreen'))
  const visible = terminal.text().replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
  assert.ok(visible.includes('Usage this month'))
  assert.ok(visible.includes('[Refresh]'))
  assert.ok(visible.includes('Background jobs'))
})
