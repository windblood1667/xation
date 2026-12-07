import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  DEFAULT_TUI_CONFIG,
  fillTemplate,
  loadTuiConfig,
  parseTuiConfig,
  saveTuiConfig,
  tuiConfigPath,
} from '../config.ts'

test('config.theme.claude: keeps the warm brand palette', () => {
  const { config } = parseTuiConfig({ theme: 'claude' })
  assert.equal(config.theme, 'claude')
})

test('config.theme.mono: switches to the monochrome palette', () => {
  const { config } = parseTuiConfig({ theme: 'mono' })
  assert.equal(config.theme, 'mono')
})

test('config.spacing.compact: messages have no blank line', () => {
  const { config } = parseTuiConfig({ spacing: 'compact' })
  assert.equal(config.spacing, 'compact')
})

test('config.spacing.comfortable: messages are separated', () => {
  const { config } = parseTuiConfig({ spacing: 'comfortable' })
  assert.equal(config.spacing, 'comfortable')
})

test('config.banner.on: empty conversation shows the banner', () => {
  const { config } = parseTuiConfig({ banner: 'on' })
  assert.equal(config.banner, 'on')
})

test('config.banner.off: empty conversation hides the banner', () => {
  const { config } = parseTuiConfig({ banner: 'off' })
  assert.equal(config.banner, 'off')
})

test('config.prompt.custom: accepts a custom prompt', () => {
  const { config } = parseTuiConfig({ prompt: 'λ ' })
  assert.equal(config.prompt, 'λ ')
})

test('config.prompt.default: empty prompt falls back with a warning', () => {
  const { config, warning } = parseTuiConfig({ prompt: '' })
  assert.equal(config.prompt, DEFAULT_TUI_CONFIG.prompt)
  assert.ok(warning?.includes('prompt'))
})

test('config.workingFormat.custom: template placeholders are kept', () => {
  const { config } = parseTuiConfig({ workingFormat: '{tokens} tok / {time}' })
  assert.equal(config.workingFormat, '{tokens} tok / {time}')
})

test('config.workingFormat.default: non-string falls back', () => {
  const { config, warning } = parseTuiConfig({ workingFormat: 42 })
  assert.equal(config.workingFormat, DEFAULT_TUI_CONFIG.workingFormat)
  assert.ok(warning?.includes('workingFormat'))
})

test('config.workedFormat.custom: summary text is configurable', () => {
  const { config } = parseTuiConfig({ workedFormat: '用了 {duration}，{tokens} tok。' })
  assert.equal(config.workedFormat, '用了 {duration}，{tokens} tok。')
})

test('config.workedFormat.default: unknown keys do not break the config', () => {
  const { config, warning } = parseTuiConfig({ workedFormat: null, extra: true })
  assert.equal(config.workedFormat, DEFAULT_TUI_CONFIG.workedFormat)
  assert.ok(warning?.includes('workedFormat'))
})

test('invalid JSON falls back to defaults and explains why', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-tui-config-'))
  const file = join(dir, 'tui.json')
  writeFileSync(file, '{ not json')

  try {
    const loaded = loadTuiConfig(pathToFileURL(file))
    assert.deepEqual(loaded.config, DEFAULT_TUI_CONFIG)
    assert.ok(loaded.warning?.includes('JSON'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('missing config file uses defaults without noise', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-tui-config-'))
  const file = join(dir, 'missing.json')

  try {
    const loaded = loadTuiConfig(pathToFileURL(file))
    assert.deepEqual(loaded.config, DEFAULT_TUI_CONFIG)
    assert.equal(loaded.warning, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('fillTemplate only replaces known placeholders', () => {
  assert.equal(fillTemplate('{duration} / {tokens} / {unknown}', { duration: '1m', tokens: '3' }), '1m / 3 / {unknown}')
})

test('tuiConfigPath points at the plugin-owned file', () => {
  assert.ok(tuiConfigPath().endsWith('tui.json'))
})

test('saveTuiConfig writes the patch and keeps unknown keys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-tui-save-'))
  const file = join(dir, 'tui.json')
  writeFileSync(file, JSON.stringify({ theme: 'claude', extra: 'keep-me' }))

  try {
    const saved = saveTuiConfig({ theme: 'mono' }, pathToFileURL(file))
    assert.equal(saved.theme, 'mono')

    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    assert.equal(raw['theme'], 'mono')
    assert.equal(raw['extra'], 'keep-me')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
