import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_THEME_LAYOUT,
  DEFAULT_TITLE_BAR_ICONS,
  DEFAULT_TITLE_SPINNER_FRAMES,
  encodeTerminalTitle,
  formatTerminalTitle,
  parseLayoutTheme,
  resetTerminalTitle,
  resolveTitleBarStyle,
  titleIconFor,
} from '../src/index.ts'

test('default title bar icons match existing UI glyphs and spinner frames', () => {
  const resolved = resolveTitleBarStyle(DEFAULT_THEME_LAYOUT.style)
  assert.equal(resolved.enabled, true)
  assert.equal(resolved.icons.idle, '◇')
  assert.equal(resolved.icons.waiting, '◆')
  assert.equal(resolved.icons.done, '✓')
  assert.equal(resolved.icons.error, '×')
  assert.deepEqual(resolved.spinnerFrames, DEFAULT_TITLE_SPINNER_FRAMES)
  assert.equal(titleIconFor('idle', resolved), DEFAULT_TITLE_BAR_ICONS.idle)
  assert.equal(titleIconFor('working', resolved, 0), '◇')
  assert.equal(titleIconFor('working', resolved, 2), '◇')
  assert.equal(titleIconFor('working', resolved, 3), '◈')
  assert.equal(titleIconFor('working', resolved, 4), '◆')
  assert.equal(titleIconFor('working', resolved, 6), '◇')
})

test('formatTerminalTitle fills placeholders and collapses empty segments', () => {
  assert.equal(
    formatTerminalTitle({ state: 'idle', app: 'xation', cwd: 'demo' }),
    '◇ xation · demo',
  )
  assert.equal(
    formatTerminalTitle({ state: 'done', app: 'xation', cwd: '' }),
    '✓ xation',
  )
  assert.equal(
    formatTerminalTitle(
      { state: 'waiting', cwd: 'repo', model: 'sonnet' },
      { titleBar: { template: '{icon} {model} · {cwd}' } },
    ),
    '◆ sonnet · repo',
  )
})

test('formatTerminalTitle inherits theme spinnerFrames when titleBar omits them', () => {
  const resolved = resolveTitleBarStyle({ spinnerFrames: ['-', '|'] })
  assert.deepEqual(resolved.spinnerFrames, ['-', '|'])
  assert.equal(titleIconFor('working', resolved, 1), '|')
})

test('encodeTerminalTitle strips control chars to prevent OSC injection', () => {
  const encoded = encodeTerminalTitle('ok\x07\x1b]2;evil\x07\n')
  assert.equal(encoded, '\x1b]2;ok]2;evil\x07')
  assert.equal(resetTerminalTitle(), '\x1b]2;\x07')
})

test('parseLayoutTheme accepts valid titleBar config and rejects invalid entries', () => {
  const parsed = parseLayoutTheme({
    version: 1,
    name: 'custom',
    style: {
      titleBar: {
        enabled: true,
        template: '{icon} {app}',
        icons: { idle: '○', error: '!' },
        spinnerFrames: ['◐', '◑'],
      },
    },
    root: { type: 'component', component: 'transcript', grow: 1 },
  })
  assert.equal(parsed.style?.titleBar?.enabled, true)
  assert.equal(parsed.style?.titleBar?.template, '{icon} {app}')
  assert.equal(parsed.style?.titleBar?.icons?.idle, '○')
  assert.deepEqual(parsed.style?.titleBar?.spinnerFrames, ['◐', '◑'])

  assert.throws(() =>
    parseLayoutTheme({
      version: 1,
      name: 'bad-key',
      style: { titleBar: { icons: { unknown: 'x' } } },
      root: { type: 'component', component: 'transcript', grow: 1 },
    }),
  )
  assert.throws(() =>
    parseLayoutTheme({
      version: 1,
      name: 'bad-template',
      style: { titleBar: { template: 'a\nb' } },
      root: { type: 'component', component: 'transcript', grow: 1 },
    }),
  )
  assert.throws(() =>
    parseLayoutTheme({
      version: 1,
      name: 'bad-frames',
      style: { titleBar: { spinnerFrames: [] } },
      root: { type: 'component', component: 'transcript', grow: 1 },
    }),
  )
})
