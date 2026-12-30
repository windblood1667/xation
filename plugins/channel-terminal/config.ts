import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { xationHome } from '../../sdk/src/index.ts'
import {
  DEFAULT_STATUS_LINE,
  parseLayoutTheme,
  type LayoutTheme,
  type StatusLineConfig,
  type StatusLineItemKey,
  type ThemeColors,
  type TuiLanguage,
} from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'
import type { TerminalCopy } from './copy.ts'
import { canonicalBindingKey } from './keybindings.ts'
import { UserFacingError } from './message.ts'

export type TuiTheme = string
export type TuiSpacing = 'compact' | 'comfortable'
export type TuiBanner = 'on' | 'off'
export type TuiNotify = 'on' | 'off'
export type TuiScrollbar = 'always' | 'hidden' | 'overflow' | 'scrolling'
export type TuiHiddenModels = 'strict' | 'tabs'

export interface TuiConfig {
  readonly language: TuiLanguage
  readonly theme: TuiTheme
  readonly spacing: TuiSpacing
  readonly banner: TuiBanner
  readonly prompt: string
  readonly workingFormat: string
  readonly workedFormat: string
  readonly suggestionWidth: number
  readonly suggestionLimit: number
  readonly panelHeight: number
  readonly scrollbar: TuiScrollbar
  readonly hiddenModels: TuiHiddenModels
  readonly voiceButton: TuiNotify
  readonly notify: TuiNotify
  readonly copyOnSelect: TuiNotify
  readonly scrollOnSend: TuiNotify
  readonly themeFile: string
  readonly bindings: Readonly<Record<string, string>>
  readonly statusLine: StatusLineConfig
}

export interface LoadedTuiConfig {
  readonly config: TuiConfig
  readonly warning: string | null
}

function bundledValue(key: string): string | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(new URL('./tui.json', import.meta.url), 'utf8'))
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
    const value = (raw as Record<string, unknown>)[key]
    return typeof value === 'string' ? value : null
  } catch {
    // A missing bundled template is a packaging error; callers fall back to
    // the explicit defaults below.
    return null
  }
}

export const DEFAULT_TUI_CONFIG: TuiConfig = {
  language: 'en',
  theme: bundledValue('theme') ?? '',
  spacing: 'comfortable',
  banner: 'on',
  prompt: '> ',
  workingFormat: 'Working… ({time} · {tokens} tok)',
  workedFormat: 'Worked for {duration}, took {tokens} tok.',
  suggestionWidth: 36,
  suggestionLimit: 8,
  panelHeight: 8,
  scrollbar: 'overflow',
  hiddenModels: 'strict',
  voiceButton: 'on',
  notify: 'off',
  copyOnSelect: 'off',
  scrollOnSend: 'on',
  themeFile: '',
  bindings: {},
  statusLine: DEFAULT_STATUS_LINE,
}

const THEME_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
const SPACINGS: readonly TuiSpacing[] = ['compact', 'comfortable']
const BANNERS: readonly TuiBanner[] = ['on', 'off']
const NOTIFY: readonly TuiNotify[] = ['on', 'off']
const SCROLLBARS: readonly TuiScrollbar[] = ['always', 'hidden', 'overflow', 'scrolling']
const HIDDEN_MODELS: readonly TuiHiddenModels[] = ['strict', 'tabs']

export function tuiConfigPath(): string {
  return path.join(xationHome(), 'tui.json')
}

function pickTheme(
  raw: Record<string, unknown>,
  fallback: TuiTheme,
  warnings: string[],
  copy: TerminalCopy,
): TuiTheme {
  const value = raw['theme']
  if (value === undefined) return fallback
  if (typeof value === 'string' && THEME_NAME.test(value)) return value
  warnings.push(
    copy.config.invalidChoice('theme', 'theme name', fallback),
  )
  return fallback
}

function pickEnum<Value extends string>(
  raw: Record<string, unknown>,
  key: string,
  allowed: readonly Value[],
  fallback: Value,
  warnings: string[],
  copy: TerminalCopy,
): Value {
  const value = raw[key]
  if (value === undefined) return fallback

  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as Value
  }

  warnings.push(copy.config.invalidChoice(key, allowed.join(' / '), fallback))
  return fallback
}

function pickText(
  raw: Record<string, unknown>,
  key: string,
  fallback: string,
  warnings: string[],
  copy: TerminalCopy,
): string {
  const value = raw[key]
  if (value === undefined) return fallback

  if (typeof value === 'string' && value.length > 0) return value

  warnings.push(copy.config.nonEmptyString(key))
  return fallback
}

function pickOptionalText(
  raw: Record<string, unknown>,
  key: string,
  fallback: string,
  warnings: string[],
  copy: TerminalCopy,
): string {
  const value = raw[key]
  if (value === undefined) return fallback
  if (typeof value === 'string') return value
  warnings.push(copy.config.stringValue(key))
  return fallback
}

function pickPositiveInt(
  raw: Record<string, unknown>,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
  warnings: string[],
  copy: TerminalCopy,
): number {
  const value = raw[key]
  if (value === undefined) return fallback
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= minimum &&
    value <= maximum
  ) {
    return value
  }
  warnings.push(copy.config.integerRange(key, minimum, maximum, fallback))
  return fallback
}

function pickBindings(
  raw: Record<string, unknown>,
  warnings: string[],
  copy: TerminalCopy,
): Record<string, string> {
  const value = raw['bindings']
  if (value === undefined) return {}

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    warnings.push(copy.config.bindingsObject)
    return {}
  }

  const bindings: Record<string, string> = {}
  for (const [key, command] of Object.entries(value)) {
    if (typeof command !== 'string' || command.trim().length === 0) continue
    const canonical = canonicalBindingKey(key)
    if (canonical === null) {
      warnings.push(copy.config.bindingKey(key))
      continue
    }
    bindings[canonical] = command.trim()
  }
  return bindings
}

export function parseTuiConfig(raw: unknown): LoadedTuiConfig {
  const fallbackCopy = terminalCopy('en')
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { config: DEFAULT_TUI_CONFIG, warning: fallbackCopy.config.configObject }
  }

  const source = raw as Record<string, unknown>
  const initialLanguage: TuiLanguage = source['language'] === 'zh-CN' ? 'zh-CN' : 'en'
  const copy = terminalCopy(initialLanguage)
  const warnings: string[] = []

  const config: TuiConfig = {
    language: pickEnum(source, 'language', ['en', 'zh-CN'] as const, 'en', warnings, copy),
    theme: pickTheme(source, DEFAULT_TUI_CONFIG.theme, warnings, copy),
    spacing: pickEnum(source, 'spacing', SPACINGS, DEFAULT_TUI_CONFIG.spacing, warnings, copy),
    banner: pickEnum(source, 'banner', BANNERS, DEFAULT_TUI_CONFIG.banner, warnings, copy),
    prompt: pickText(source, 'prompt', DEFAULT_TUI_CONFIG.prompt, warnings, copy),
    workingFormat: pickText(
      source,
      'workingFormat',
      DEFAULT_TUI_CONFIG.workingFormat,
      warnings,
      copy,
    ),
    workedFormat: pickText(
      source,
      'workedFormat',
      DEFAULT_TUI_CONFIG.workedFormat,
      warnings,
      copy,
    ),
    suggestionWidth: pickPositiveInt(
      source,
      'suggestionWidth',
      DEFAULT_TUI_CONFIG.suggestionWidth,
      12,
      120,
      warnings,
      copy,
    ),
    suggestionLimit: pickPositiveInt(
      source,
      'suggestionLimit',
      DEFAULT_TUI_CONFIG.suggestionLimit,
      1,
      20,
      warnings,
      copy,
    ),
    panelHeight: pickPositiveInt(
      source,
      'panelHeight',
      DEFAULT_TUI_CONFIG.panelHeight,
      4,
      30,
      warnings,
      copy,
    ),
    scrollbar: pickEnum(
      source,
      'scrollbar',
      SCROLLBARS,
      DEFAULT_TUI_CONFIG.scrollbar,
      warnings,
      copy,
    ),
    hiddenModels: pickEnum(
      source,
      'hiddenModels',
      HIDDEN_MODELS,
      DEFAULT_TUI_CONFIG.hiddenModels,
      warnings,
      copy,
    ),
    voiceButton: pickEnum(
      source,
      'voiceButton',
      NOTIFY,
      DEFAULT_TUI_CONFIG.voiceButton,
      warnings,
      copy,
    ),
    notify: pickEnum(source, 'notify', NOTIFY, DEFAULT_TUI_CONFIG.notify, warnings, copy),
    copyOnSelect: pickEnum(source, 'copyOnSelect', NOTIFY, DEFAULT_TUI_CONFIG.copyOnSelect, warnings, copy),
    scrollOnSend: pickEnum(
      source,
      'scrollOnSend',
      NOTIFY,
      DEFAULT_TUI_CONFIG.scrollOnSend,
      warnings,
      copy,
    ),
    themeFile: pickOptionalText(
      source,
      'themeFile',
      DEFAULT_TUI_CONFIG.themeFile,
      warnings,
      copy,
    ),
    bindings: pickBindings(source, warnings, copy),
    statusLine: pickStatusLine(source, warnings, copy),
  }

  return { config, warning: warnings.length === 0 ? null : warnings.join(copy.common.clause) }
}

const STATUS_LINE_KEYS = new Set<StatusLineItemKey>(['cwd', 'context', 'effort', 'tokens', 'model'])

function pickStatusLine(
  raw: Record<string, unknown>,
  warnings: string[],
  copy: TerminalCopy,
): StatusLineConfig {
  const value = raw['statusLine']
  if (value === undefined) return DEFAULT_STATUS_LINE
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    warnings.push(copy.config.invalidChoice('statusLine', 'object', 'default'))
    return DEFAULT_STATUS_LINE
  }
  const record = value as Record<string, unknown>
  let items: StatusLineItemKey[] = [...DEFAULT_STATUS_LINE.items]
  if (record['items'] !== undefined) {
    if (
      Array.isArray(record['items']) &&
      record['items'].every((entry): entry is StatusLineItemKey =>
        typeof entry === 'string' && STATUS_LINE_KEYS.has(entry as StatusLineItemKey),
      )
    ) {
      items = record['items']
    } else {
      warnings.push(copy.config.invalidChoice('statusLine.items', 'cwd|context|effort|tokens|model', 'default'))
    }
  }
  const separator =
    typeof record['separator'] === 'string' &&
    record['separator'].length <= 8 &&
    !/[\u0000-\u001f\u007f]/.test(record['separator'])
      ? record['separator']
      : DEFAULT_STATUS_LINE.separator
  const showMode =
    typeof record['showMode'] === 'boolean' ? record['showMode'] : DEFAULT_STATUS_LINE.showMode
  return { items, separator, showMode }
}

export function loadTuiConfig(source: string | URL = tuiConfigPath()): LoadedTuiConfig {
  const file = typeof source === 'string' ? source : fileURLToPath(source)
  const copy = terminalCopy('en')
  if (!existsSync(file)) {
    return { config: DEFAULT_TUI_CONFIG, warning: null }
  }

  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    return {
      config: DEFAULT_TUI_CONFIG,
      warning: copy.config.readFailed(error instanceof Error ? error.message : String(error)),
    }
  }

  try {
    return parseTuiConfig(JSON.parse(text))
  } catch (error) {
    return {
      config: DEFAULT_TUI_CONFIG,
      warning: copy.config.invalidJson(error instanceof Error ? error.message : String(error)),
    }
  }
}

export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (whole, key: string) => values[key] ?? whole)
}

const COLOR_KEYS: readonly (keyof ThemeColors)[] = [
  'paper',
  'ink',
  'accent',
  'dim',
  'bold',
  'cyan',
  'green',
  'yellow',
  'blue',
  'magenta',
  'red',
  'gray',
  'orange',
  'greencyan',
  'purple',
  'sky',
  'highlight',
  'splash',
  'muted',
  'faint',
  'reversed',
  'surface',
  'surfaceStrong',
  'cell1',
  'cell2',
  'cell3',
  'cell4',
]

const BACKGROUND_KEYS: ReadonlySet<keyof ThemeColors> = new Set([
  'paper',
  'surface',
  'surfaceStrong',
  'cell1',
  'cell2',
  'cell3',
  'cell4',
])

function colorCode(value: string, background: boolean): string | null {
  if (/^#[0-9a-fA-F]{6}$/.test(value)) {
    const red = Number.parseInt(value.slice(1, 3), 16)
    const green = Number.parseInt(value.slice(3, 5), 16)
    const blue = Number.parseInt(value.slice(5, 7), 16)
    return `${background ? '48' : '38'};2;${red};${green};${blue}`
  }
  if (/^[0-9;]+$/.test(value)) return value
  return null
}

export function loadThemeFile(
  file: string,
  language: TuiLanguage = 'en',
): {
  layout: LayoutTheme | null
  colors: Partial<ThemeColors> | null
  palette: string | null
  warning: string | null
} {
  if (file.length === 0) return { colors: null, layout: null, palette: null, warning: null }
  const copy = terminalCopy(language)
  if (!existsSync(file)) {
    return { colors: null, layout: null, palette: null, warning: copy.config.themeMissing(file) }
  }

  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { colors: null, layout: null, palette: null, warning: copy.config.themeObject(file) }
    }

    const record = parsed as Record<string, unknown>
    const colors: Partial<Record<keyof ThemeColors, string>> = {}
    const warnings: string[] = []

    const hasLayout = 'root' in record || 'version' in record
    const layout = hasLayout ? parseLayoutTheme(record, language) : null
    const paletteName = typeof record['palette'] === 'string' && THEME_NAME.test(record['palette'])
      ? record['palette']
      : null
    const explicitColors = record['colors']
    const palette = hasLayout ? explicitColors : (explicitColors ?? record)
    if (palette !== undefined && (palette === null || typeof palette !== 'object' || Array.isArray(palette))) {
      return { colors: null, layout, palette: paletteName, warning: copy.config.themeObject(file) }
    }
    for (const key of COLOR_KEYS) {
      const raw: unknown = palette !== undefined && Object.hasOwn(palette, key)
        ? Reflect.get(palette, key)
        : undefined
      if (raw === undefined) continue
      const background = BACKGROUND_KEYS.has(key)
      const code = typeof raw === 'string' ? colorCode(raw, background) : null
      if (code === null) {
        warnings.push(copy.config.colorValue(key))
        continue
      }
      if (background && !code.startsWith('48')) {
        warnings.push(copy.config.backgroundValue(key))
        continue
      }
      colors[key] = code
    }

    return {
      colors,
      layout,
      palette: paletteName,
      warning: warnings.length > 0 ? warnings.join(copy.common.clause) : null,
    }
  } catch (error) {
    return {
      colors: null,
      layout: null,
      palette: null,
      warning: copy.config.themeReadFailed(
        error instanceof Error ? error.message : String(error),
      ),
    }
  }
}

function bundledThemePath(name: string): string {
  return fileURLToPath(new URL(`./themes/${name}.json`, import.meta.url))
}

export function resolveThemePath(theme: string, themeFile: string): string | null {
  if (themeFile.length > 0) return themeFile
  if (!THEME_NAME.test(theme)) return null
  const custom = path.join(xationHome(), 'themes', `${theme}.json`)
  if (existsSync(custom)) return custom
  const bundled = bundledThemePath(theme)
  return existsSync(bundled) ? bundled : null
}

export function loadResolvedTheme(
  theme: string,
  themeFile: string,
  language: TuiLanguage = 'en',
): {
  layout: LayoutTheme | null
  colors: Partial<ThemeColors> | null
  palette: string | null
  warning: string | null
} {
  const file = resolveThemePath(theme, themeFile)
  if (file === null) {
    return {
      layout: null,
      colors: null,
      palette: null,
      warning: terminalCopy(language).config.themeMissing(
        path.join(xationHome(), 'themes', `${theme}.json`),
      ),
    }
  }
  const loaded = loadThemeFile(file, language)
  if (loaded.palette === null || Object.keys(loaded.colors ?? {}).length > 0) return loaded
  const paletteFile = resolveThemePath(loaded.palette, '')
  if (paletteFile === null || paletteFile === file) return loaded
  const palette = loadThemeFile(paletteFile, language)
  return {
    ...loaded,
    colors: palette.colors,
    warning: loaded.warning ?? palette.warning,
  }
}

export function listThemeNames(): string[] {
  const names = new Set<string>()
  const add = (directory: string): void => {
    if (!existsSync(directory)) return
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      const name = entry.name.slice(0, -'.json'.length)
      if (THEME_NAME.test(name)) names.add(name)
    }
  }
  add(path.join(xationHome(), 'themes'))
  add(fileURLToPath(new URL('./themes', import.meta.url)))
  return [...names].sort()
}

export function saveTuiConfig(
  patch: Partial<TuiConfig>,
  source: string | URL = tuiConfigPath(),
): TuiConfig {
  const file = typeof source === 'string' ? source : fileURLToPath(source)
  let raw: Record<string, unknown> = {}

  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        raw = parsed as Record<string, unknown>
      }
    } catch {
      // 原文件坏了也允许从默认值重建，下面会用新内容覆盖。
    }
  }

  const merged = { ...raw, ...patch }
  const { config, warning } = parseTuiConfig(merged)
  if (warning !== null) {
    throw new UserFacingError(terminalCopy(config.language).config.nextStep(warning))
  }

  writeFileSync(
    file,
    `${JSON.stringify({ $schema: './tui.schema.json', ...merged }, null, 2)}\n`,
    'utf8',
  )

  return config
}
