import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  DEFAULT_TUI_CONFIG,
  fillTemplate,
  listThemeNames,
  loadResolvedTheme,
  loadThemeFile,
  loadTuiConfig,
  parseTuiConfig,
  saveTuiConfig,
  tuiConfigPath,
} from '../config.ts'
import { DEFAULT_THEME_LAYOUT } from '../../../tui/src/index.ts'

test('config.theme.margin-dark: keeps the dark editorial palette', () => {
  const { config } = parseTuiConfig({ theme: 'margin-dark' })
  assert.equal(config.theme, 'margin-dark')
})

test('config.theme.margin-light: switches to the light editorial palette', () => {
  const { config } = parseTuiConfig({ theme: 'margin-light' })
  assert.equal(config.theme, 'margin-light')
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

test('config.scrollOnSend.on: 发送后回到底部', () => {
  const { config } = parseTuiConfig({ scrollOnSend: 'on' })
  assert.equal(config.scrollOnSend, 'on')
})

test('config.scrollOnSend.off: 保留当前滚动位置', () => {
  const { config } = parseTuiConfig({ scrollOnSend: 'off' })
  assert.equal(config.scrollOnSend, 'off')
})

test('config.panelHeight.6: 小窗口弹窗行数', () => {
  const { config } = parseTuiConfig({ panelHeight: 6 })
  assert.equal(config.panelHeight, 6)
})

test('config.panelHeight.8: 弹窗固定八行', () => {
  const { config } = parseTuiConfig({ panelHeight: 8 })
  assert.equal(config.panelHeight, 8)
})

test('config.panelHeight.12: 弹窗行数可调', () => {
  const { config } = parseTuiConfig({ panelHeight: 12 })
  assert.equal(config.panelHeight, 12)
})

test('config.panelHeight.16: 大窗口弹窗行数', () => {
  const { config } = parseTuiConfig({ panelHeight: 16 })
  assert.equal(config.panelHeight, 16)
})

test('config.scrollbar.overflow: 内容超出时显示', () => {
  const { config } = parseTuiConfig({ scrollbar: 'overflow' })
  assert.equal(config.scrollbar, 'overflow')
})

test('config.scrollbar.scrolling: 滚动中显示', () => {
  const { config } = parseTuiConfig({ scrollbar: 'scrolling' })
  assert.equal(config.scrollbar, 'scrolling')
})

test('config.scrollbar.always: 始终显示', () => {
  const { config } = parseTuiConfig({ scrollbar: 'always' })
  assert.equal(config.scrollbar, 'always')
})

test('config.scrollbar.hidden: 始终隐藏', () => {
  const { config } = parseTuiConfig({ scrollbar: 'hidden' })
  assert.equal(config.scrollbar, 'hidden')
})

test('config.hiddenModels.strict: 默认严格隐藏', () => {
  assert.equal(parseTuiConfig({}).config.hiddenModels, 'strict')
  assert.equal(parseTuiConfig({ hiddenModels: 'strict' }).config.hiddenModels, 'strict')
  assert.ok(parseTuiConfig({ hiddenModels: 'invalid' }).warning)
})

test('config.hiddenModels.tabs: 允许选择器显示切换标签', () => {
  const { config, warning } = parseTuiConfig({ hiddenModels: 'tabs' })
  assert.equal(config.hiddenModels, 'tabs')
  assert.equal(warning, null)
})

test('config.voiceButton.on: 默认在输入框上边框显示语音按钮', () => {
  assert.equal(parseTuiConfig({}).config.voiceButton, 'on')
  assert.equal(parseTuiConfig({ voiceButton: 'on' }).config.voiceButton, 'on')
  assert.ok(parseTuiConfig({ voiceButton: 'invalid' }).warning)
})

test('config.voiceButton.off: 关闭上边框语音按钮', () => {
  const { config, warning } = parseTuiConfig({ voiceButton: 'off' })
  assert.equal(config.voiceButton, 'off')
  assert.equal(warning, null)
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

test('config.copyOnSelect.off: 默认拖选不改剪贴板', () => {
  assert.equal(parseTuiConfig({}).config.copyOnSelect, 'off')
  assert.equal(parseTuiConfig({ copyOnSelect: 'off' }).config.copyOnSelect, 'off')
  assert.ok(parseTuiConfig({ copyOnSelect: 'other' }).warning)
})

test('config.copyOnSelect.on: 设置随重启保留', (context) => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-selection-'))
  context.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'tui.json')
  saveTuiConfig({ copyOnSelect: 'on' }, file)
  assert.equal(loadTuiConfig(file).config.copyOnSelect, 'on')
})

test('config.notify.on: 一轮结束会响铃', () => {
  const { config } = parseTuiConfig({ notify: 'on' })
  assert.equal(config.notify, 'on')
})

test('config.notify.off: 默认不响铃', () => {
  const { config } = parseTuiConfig({ notify: 'off' })
  assert.equal(config.notify, 'off')
})

test('config.themeFile.custom: 读取十六进制颜色', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-theme-'))
  const file = join(dir, 'theme.json')
  writeFileSync(
    file,
    JSON.stringify({
      accent: '#112233',
      dim: '2',
      orange: '#f76500',
      greencyan: '#00bd5b',
      purple: '#a175ff',
      muted: '#8798a1',
    }),
  )

  try {
    const { config } = parseTuiConfig({ themeFile: file })
    assert.equal(config.themeFile, file)
    const theme = loadThemeFile(config.themeFile)
    assert.equal(theme.colors?.accent, '38;2;17;34;51')
    assert.equal(theme.colors?.dim, '2')
    assert.equal(theme.colors?.orange, '38;2;247;101;0')
    assert.equal(theme.colors?.greencyan, '38;2;0;189;91')
    assert.equal(theme.colors?.purple, '38;2;161;117;255')
    assert.equal(theme.colors?.muted, '38;2;135;152;161')
    assert.equal(theme.warning, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('config.themeFile.background: 背景键转成底色序列并拒绝前景码', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-theme-bg-'))
  const file = join(dir, 'theme.json')
  writeFileSync(
    file,
    JSON.stringify({
      surface: '#112233',
      surfaceStrong: '#445566',
      cell1: '48;5;236',
      cell2: '38;2;1;2;3',
      faint: '#6e6e6e',
    }),
  )

  try {
    const theme = loadThemeFile(file)
    assert.equal(theme.colors?.surface, '48;2;17;34;51')
    assert.equal(theme.colors?.surfaceStrong, '48;2;68;85;102')
    assert.equal(theme.colors?.cell1, '48;5;236')
    assert.equal(theme.colors?.cell2, undefined)
    assert.equal(theme.colors?.faint, '38;2;110;110;110')
    assert.ok(theme.warning?.includes('cell2'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('config.themeFile.empty: 默认使用内置主题', () => {
  const { config } = parseTuiConfig({})
  assert.equal(config.themeFile, '')
  assert.equal(loadThemeFile(config.themeFile).colors, null)
})

test('config.themeFile.layout: 主题文件同时提供布局和颜色', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-layout-theme-'))
  const file = join(dir, 'custom.json')
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      name: 'custom',
      colors: { accent: '#112233' },
      root: {
        type: 'column',
        children: [
          { type: 'component', component: 'composer', height: 'auto' },
          { type: 'component', component: 'transcript', grow: 1 },
        ],
      },
    }),
  )
  try {
    const loaded = loadResolvedTheme('custom', file)
    assert.equal(loaded.warning, null)
    assert.equal(loaded.layout?.name, 'custom')
    assert.equal(loaded.colors?.accent, '38;2;17;34;51')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('config.theme.name: 按主题名加载用户主题，不写死主题列表', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xation-theme-home-'))
  const previous = process.env['XATION_HOME']
  process.env['XATION_HOME'] = dir
  const themes = join(dir, 'themes')
  mkdirSync(themes, { recursive: true })
  writeFileSync(
    join(themes, 'my-theme.json'),
    JSON.stringify({
      version: 1,
      name: 'my-theme',
      root: { type: 'component', component: 'transcript', grow: 1 },
    }),
  )
  try {
    const loaded = loadResolvedTheme('my-theme', '')
    assert.equal(loaded.layout?.name, 'my-theme')
    assert.ok(listThemeNames().includes('my-theme'))
    assert.ok(listThemeNames().includes('margin-dark'))
  } finally {
    if (previous === undefined) delete process.env['XATION_HOME']
    else process.env['XATION_HOME'] = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('config.theme.palette: 主题可以从另一份主题数据取配色', () => {
  const loaded = loadResolvedTheme('top-input', '')
  assert.equal(loaded.layout?.name, 'top-input')
  assert.equal(loaded.colors?.accent, '38;2;165;168;255')
})

test('config.theme.bundled: 自带的每份主题都能解析布局', () => {
  for (const name of listThemeNames()) {
    const loaded = loadResolvedTheme(name, '')
    assert.ok(loaded.layout !== null, `${name}: ${loaded.warning ?? ''}`)
    assert.equal(loaded.warning, null, `${name}: ${loaded.warning ?? ''}`)
  }
})

test('config.theme.default: 默认主题数据与渲染器兼容布局一致', () => {
  const loaded = loadResolvedTheme('margin-dark', '')
  assert.deepEqual(loaded.layout?.root, DEFAULT_THEME_LAYOUT.root)
})

test('config.bindings.custom: 读取按键映射', () => {
  const { config } = parseTuiConfig({ bindings: { 'ctrl-t': '/settings' } })
  assert.deepEqual(config.bindings, { 'ctrl-t': '/settings' })
})

test('config.bindings.empty: 默认没有自定义键位', () => {
  const { config } = parseTuiConfig({})
  assert.deepEqual(config.bindings, {})
})

test('config.bindings.actions: 规范按键名并支持动作映射', () => {
  const { config, warning } = parseTuiConfig({
    bindings: {
      'Ctrl+X': 'cancel',
      ESC: 'none',
      tab: 'complete',
    },
  })
  assert.equal(warning, null)
  assert.deepEqual(config.bindings, {
    'ctrl-x': 'cancel',
    escape: 'none',
    'ctrl-i': 'complete',
  })
})

test('config.bindings.invalid: 不支持的按键名会被忽略并提示', () => {
  const { config, warning } = parseTuiConfig({
    bindings: { f12: '/settings', 'ctrl-g': 'interrupt' },
  })
  assert.deepEqual(config.bindings, { 'ctrl-g': 'interrupt' })
  assert.match(warning ?? '', /bindings\.f12/)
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
  writeFileSync(file, JSON.stringify({ theme: 'margin-dark', extra: 'keep-me' }))

  try {
    const saved = saveTuiConfig({ theme: 'margin-light' }, pathToFileURL(file))
    assert.equal(saved.theme, 'margin-light')

    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    assert.equal(raw['theme'], 'margin-light')
    assert.equal(raw['extra'], 'keep-me')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('config.suggestionWidth.short: 命令补全描述可以调短', () => {
  const { config } = parseTuiConfig({ suggestionWidth: 20 })
  assert.equal(config.suggestionWidth, 20)
})

test('config.suggestionWidth.long: 命令补全描述可以调长', () => {
  const { config } = parseTuiConfig({ suggestionWidth: 80 })
  assert.equal(config.suggestionWidth, 80)
})

test('config.suggestionLimit.short: 命令补全一次少显示几条', () => {
  const { config } = parseTuiConfig({ suggestionLimit: 4 })
  assert.equal(config.suggestionLimit, 4)
})

test('config.suggestionLimit.long: 命令补全一次多显示几条', () => {
  const { config } = parseTuiConfig({ suggestionLimit: 16 })
  assert.equal(config.suggestionLimit, 16)
})

test('config.language.en: English and dark by default', () => {
  const { config } = parseTuiConfig({})
  assert.equal(config.language, 'en')
  assert.equal(config.theme, 'margin-dark')
})
test('config.language.zh-CN: invalid theme is rejected', () => {
  const { config, warning } = parseTuiConfig({ language: 'zh-CN', theme: 'Bad Theme' })
  assert.equal(config.language, 'zh-CN')
  assert.equal(config.theme, 'margin-dark')
  assert.ok(warning?.includes('theme'))
  assert.ok(warning?.includes('只能是'))
})

test('config.language.en: warnings use the selected language', () => {
  const { config, warning } = parseTuiConfig({ language: 'en', theme: 'Bad Theme' })
  assert.equal(config.language, 'en')
  assert.ok(warning?.includes('must be one of'))
  assert.doesNotMatch(warning ?? '', /\p{Script=Han}/u)
})
