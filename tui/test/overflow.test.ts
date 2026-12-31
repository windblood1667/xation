import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clip,
  createRenderer,
  DEFAULT_THEME_LAYOUT,
  fitLines,
  hangingPrefixOf,
  initialState,
  parseLayoutTheme,
  stripAnsi,
  truncate,
  wrapHanging,
} from '../src/index.ts'

test('wrapHanging preserves exact hanging indent for list prefixes like "A.   "', () => {
  const lines = wrapHanging('A.   Content Line 1 Content Line 2', 20)
  assert.deepEqual(lines, ['A.   Content Line 1', '     Content Line 2'])
})

test('hangingPrefixOf handles ordered lists, bullets, and plain indentation', () => {
  assert.deepEqual(hangingPrefixOf('12.  hello world', 40), {
    prefix: '12.  ',
    body: 'hello world',
    indent: 5,
  })
  assert.deepEqual(hangingPrefixOf('  ▸ task title', 40), {
    prefix: '  ▸ ',
    body: 'task title',
    indent: 4,
  })
  assert.deepEqual(hangingPrefixOf('    indented body', 40), {
    prefix: '    ',
    body: 'indented body',
    indent: 4,
  })
  assert.equal(hangingPrefixOf('plain sentence', 40).indent, 0)
})

test('fitLines supports wrap, clip, and ellipsis modes', () => {
  const text = 'A.   alpha beta gamma'
  assert.deepEqual(fitLines(text, 12, 'wrap'), [
    'A.   alpha',
    '     beta',
    '     gamma',
  ])
  assert.deepEqual(fitLines(text, 12, 'clip'), [clip(text, 12)])
  assert.equal(fitLines(text, 12, 'clip')[0]?.includes('…'), false)
  assert.deepEqual(fitLines(text, 12, 'ellipsis'), [truncate(text, 12)])
  assert.equal(fitLines(text, 12, 'ellipsis')[0]?.endsWith('…'), true)
})

test('parseLayoutTheme validates textOverflow modes', () => {
  for (const mode of ['wrap', 'clip', 'ellipsis'] as const) {
    const parsed = parseLayoutTheme({
      version: 1,
      name: `mode-${mode}`,
      style: { textOverflow: mode },
      root: { type: 'component', component: 'transcript', grow: 1 },
    })
    assert.equal(parsed.style?.textOverflow, mode)
  }
  assert.throws(() =>
    parseLayoutTheme({
      version: 1,
      name: 'bad-overflow',
      style: { textOverflow: 'marquee' },
      root: { type: 'component', component: 'transcript', grow: 1 },
    }),
  )
})

test('modal lines honor theme textOverflow: wrap with hanging indent, clip, and ellipsis', () => {
  const run = (textOverflow: 'wrap' | 'clip' | 'ellipsis'): string => {
    const chunks: string[] = []
    const renderer = createRenderer(
      { write: (chunk) => chunks.push(chunk), columns: 30, rows: 14 },
      {
        color: false,
        themeLayout: {
          ...DEFAULT_THEME_LAYOUT,
          style: { ...DEFAULT_THEME_LAYOUT.style, textOverflow },
        },
      },
    )
    renderer.render({
      ...initialState('fullscreen'),
      modal: {
        title: 'Test',
        lines: ['A.   Content Line 1 Content Line 2'],
      },
    })
    return stripAnsi(chunks.join(''))
  }

  const wrapped = run('wrap')
  const line1Col = wrapped.indexOf('A.   Content Line 1')
  assert.ok(line1Col >= 0)
  const contentCol = wrapped.indexOf('Content Line 1') % 30
  const line2Col = wrapped.indexOf('Content Line 2') % 30
  assert.equal(line2Col, contentCol)

  const clipped = run('clip')
  assert.equal(clipped.includes('…'), false)

  const ellipsized = run('ellipsis')
  assert.equal(ellipsized.includes('…'), true)
})
