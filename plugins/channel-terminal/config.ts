import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { xationHome } from '../../sdk/src/index.ts'
import type { ThemeColors } from '../../tui/src/index.ts'

export type TuiTheme = 'margin-dark' | 'margin-light'
export type TuiSpacing = 'compact' | 'comfortable'
export type TuiBanner = 'on' | 'off'
export type TuiNotify = 'on' | 'off'
export type TuiScrollbar = 'always' | 'hidden' | 'overflow' | 'scrolling'

export interface TuiConfig {
  readonly language: 'en' | 'zh-CN'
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
  readonly notify: TuiNotify
  readonly scrollOnSend: TuiNotify
  readonly themeFile: string
  readonly bindings: Readonly<Record<string, string>>
}

export interface LoadedTuiConfig {
  readonly config: TuiConfig
  readonly warning: string | null
}

export const DEFAULT_TUI_CONFIG: TuiConfig = {
  language: 'en',
  theme: 'margin-dark',
  spacing: 'comfortable',
  banner: 'on',
  prompt: '> ',
  workingFormat: 'Working… ({time} · {tokens} tok)',
  workedFormat: 'Worked for {duration}, took {tokens} tok.',
  suggestionWidth: 36,
  suggestionLimit: 8,
  panelHeight: 8,
  scrollbar: 'overflow',
  notify: 'off',
  scrollOnSend: 'on',
  themeFile: '',
  bindings: {},
}

const THEMES: readonly TuiTheme[] = ['margin-dark', 'margin-light']
const SPACINGS: readonly TuiSpacing[] = ['compact', 'comfortable']
const BANNERS: readonly TuiBanner[] = ['on', 'off']
const NOTIFY: readonly TuiNotify[] = ['on', 'off']
const SCROLLBARS: readonly TuiScrollbar[] = ['always', 'hidden', 'overflow', 'scrolling']

export function tuiConfigPath(): string {
  return path.join(xationHome(), 'tui.json')
}

function pickEnum<Value extends string>(
  raw: Record<string, unknown>,
  key: string,
  allowed: readonly Value[],
  fallback: Value,
  warnings: string[],
): Value {
  const value = raw[key]
  if (value === undefined) return fallback

  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as Value
  }

  warnings.push(`${key} 只能是 ${allowed.join(' / ')}，已用默认值 ${fallback}`)
  return fallback
}

function pickText(
  raw: Record<string, unknown>,
  key: string,
  fallback: string,
  warnings: string[],
): string {
  const value = raw[key]
  if (value === undefined) return fallback

  if (typeof value === 'string' && value.length > 0) return value

  warnings.push(`${key} 必须是非空字符串，已用默认值`)
  return fallback
}

function pickOptionalText(
  raw: Record<string, unknown>,
  key: string,
  fallback: string,
  warnings: string[],
): string {
  const value = raw[key]
  if (value === undefined) return fallback
  if (typeof value === 'string') return value
  warnings.push(`${key} 必须是字符串，已用默认值`)
  return fallback
}

function pickPositiveInt(
  raw: Record<string, unknown>,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
  warnings: string[],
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
  warnings.push(`${key} 必须是 ${minimum}–${maximum} 的整数，已用默认值 ${fallback}`)
  return fallback
}

function pickBindings(
  raw: Record<string, unknown>,
  warnings: string[],
): Record<string, string> {
  const value = raw['bindings']
  if (value === undefined) return {}

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    warnings.push('bindings 必须是“按键: 命令”的对象，已忽略')
    return {}
  }

  const bindings: Record<string, string> = {}
  for (const [key, command] of Object.entries(value)) {
    if (typeof command === 'string' && command.length > 0) bindings[key] = command
  }
  return bindings
}

export function parseTuiConfig(raw: unknown): LoadedTuiConfig {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { config: DEFAULT_TUI_CONFIG, warning: 'tui.json 必须是对象，已用默认配置' }
  }

  const source = raw as Record<string, unknown>
  const warnings: string[] = []

  const config: TuiConfig = {
    language: pickEnum(source, 'language', ['en', 'zh-CN'] as const, 'en', warnings),
    theme: pickEnum(source, 'theme', THEMES, DEFAULT_TUI_CONFIG.theme, warnings),
    spacing: pickEnum(source, 'spacing', SPACINGS, DEFAULT_TUI_CONFIG.spacing, warnings),
    banner: pickEnum(source, 'banner', BANNERS, DEFAULT_TUI_CONFIG.banner, warnings),
    prompt: pickText(source, 'prompt', DEFAULT_TUI_CONFIG.prompt, warnings),
    workingFormat: pickText(source, 'workingFormat', DEFAULT_TUI_CONFIG.workingFormat, warnings),
    workedFormat: pickText(source, 'workedFormat', DEFAULT_TUI_CONFIG.workedFormat, warnings),
    suggestionWidth: pickPositiveInt(
      source,
      'suggestionWidth',
      DEFAULT_TUI_CONFIG.suggestionWidth,
      12,
      120,
      warnings,
    ),
    suggestionLimit: pickPositiveInt(
      source,
      'suggestionLimit',
      DEFAULT_TUI_CONFIG.suggestionLimit,
      1,
      20,
      warnings,
    ),
    panelHeight: pickPositiveInt(
      source,
      'panelHeight',
      DEFAULT_TUI_CONFIG.panelHeight,
      4,
      30,
      warnings,
    ),
    scrollbar: pickEnum(source, 'scrollbar', SCROLLBARS, DEFAULT_TUI_CONFIG.scrollbar, warnings),
    notify: pickEnum(source, 'notify', NOTIFY, DEFAULT_TUI_CONFIG.notify, warnings),
    scrollOnSend: pickEnum(
      source,
      'scrollOnSend',
      NOTIFY,
      DEFAULT_TUI_CONFIG.scrollOnSend,
      warnings,
    ),
    themeFile: pickOptionalText(source, 'themeFile', DEFAULT_TUI_CONFIG.themeFile, warnings),
    bindings: pickBindings(source, warnings),
  }

  return { config, warning: warnings.length === 0 ? null : warnings.join('；') }
}

export function loadTuiConfig(source: string | URL = tuiConfigPath()): LoadedTuiConfig {
  const file = typeof source === 'string' ? source : fileURLToPath(source)
  if (!existsSync(file)) {
    return { config: DEFAULT_TUI_CONFIG, warning: null }
  }

  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    return {
      config: DEFAULT_TUI_CONFIG,
      warning: `读不到 tui.json：${error instanceof Error ? error.message : String(error)}`,
    }
  }

  try {
    return parseTuiConfig(JSON.parse(text))
  } catch (error) {
    return {
      config: DEFAULT_TUI_CONFIG,
      warning: `tui.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (whole, key: string) => values[key] ?? whole)
}

const COLOR_KEYS: readonly (keyof ThemeColors)[] = [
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

export function loadThemeFile(file: string): {
  colors: Partial<ThemeColors> | null
  warning: string | null
} {
  if (file.length === 0) return { colors: null, warning: null }
  if (!existsSync(file)) return { colors: null, warning: `主题文件不存在：${file}` }

  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { colors: null, warning: `主题文件必须是对象：${file}` }
    }

    const record = parsed as Record<string, unknown>
    const colors: Partial<Record<keyof ThemeColors, string>> = {}
    const warnings: string[] = []

    for (const key of COLOR_KEYS) {
      const raw = record[key]
      if (raw === undefined) continue
      const background = BACKGROUND_KEYS.has(key)
      const code = typeof raw === 'string' ? colorCode(raw, background) : null
      if (code === null) {
        warnings.push(`${key} 需要 #RRGGBB 或 ANSI 代码`)
        continue
      }
      if (background && !code.startsWith('48')) {
        warnings.push(`${key} 是背景色，需要 #RRGGBB 或 48;… 代码`)
        continue
      }
      colors[key] = code
    }

    return {
      colors: colors as Partial<ThemeColors>,
      warning: warnings.length > 0 ? warnings.join('；') : null,
    }
  } catch (error) {
    return {
      colors: null,
      warning: `主题文件读不到或不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    }
  }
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
  if (warning !== null) throw new Error(`${warning}；下一步改回合法取值，或删掉 tui.json 用默认配置`)

  writeFileSync(
    file,
    `${JSON.stringify({ $schema: './tui.schema.json', ...merged }, null, 2)}\n`,
    'utf8',
  )

  return config
}
