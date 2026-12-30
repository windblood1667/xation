export interface Theme {
  readonly enabled: boolean
  readonly editorial: boolean
  page(line: string): string
  accent(text: string): string
  dim(text: string): string
  bold(text: string): string
  cyan(text: string): string
  green(text: string): string
  yellow(text: string): string
  blue(text: string): string
  magenta(text: string): string
  red(text: string): string
  gray(text: string): string
  orange(text: string): string
  greencyan(text: string): string
  purple(text: string): string
  sky(text: string): string
  highlight(text: string): string
  splash(text: string): string
  muted(text: string): string
  faint(text: string): string
  reversed(text: string): string
  surface(text: string): string
  selection(text: string): string
  hover(text: string): string
  cell(level: CalendarLevel, text: string): string
}

import type { TuiLanguage } from './copy.ts'
import type { LayoutTheme } from './layout.ts'

export type CalendarLevel = 0 | 1 | 2 | 3 | 4

export interface ThemeColors {
  readonly paper?: string
  readonly ink?: string
  readonly accent: string
  readonly dim: string
  readonly bold: string
  readonly cyan: string
  readonly green: string
  readonly yellow: string
  readonly blue: string
  readonly magenta: string
  readonly red: string
  readonly gray: string
  readonly orange: string
  readonly greencyan: string
  readonly purple: string
  readonly sky: string
  readonly highlight: string
  readonly splash: string
  readonly muted: string
  readonly faint: string
  readonly reversed: string
  readonly surface: string
  readonly surfaceStrong: string
  readonly cell1: string
  readonly cell2: string
  readonly cell3: string
  readonly cell4: string
}

export const CLAUDE_COLORS: ThemeColors = {
  accent: '38;2;205;130;110',
  dim: '2',
  bold: '1',
  cyan: '38;2;86;182;194',
  green: '38;2;126;198;153',
  yellow: '38;2;229;192;123',
  blue: '38;2;97;175;239',
  magenta: '38;2;198;120;221',
  red: '38;2;224;108;117',
  gray: '38;2;122;122;122',
  orange: '38;2;229;123;32',
  greencyan: '38;2;126;198;153',
  purple: '38;2;198;120;221',
  sky: '38;2;158;203;255',
  highlight: '38;2;255;193;107',
  splash: '38;2;255;228;181',
  muted: '38;2;160;160;160',
  faint: '38;2;110;110;110',
  reversed: '7',
  surface: '48;2;32;24;21',
  surfaceStrong: '48;2;48;34;29',
  cell1: '48;2;42;30;26',
  cell2: '48;2;56;39;33',
  cell3: '48;2;72;48;39',
  cell4: '48;2;90;58;46',
}

export const MONO_COLORS: ThemeColors = {
  accent: '97',
  dim: '2',
  bold: '1',
  cyan: '37',
  green: '37',
  yellow: '37',
  blue: '37',
  magenta: '37',
  red: '37',
  gray: '90',
  orange: '37',
  greencyan: '37',
  purple: '37',
  sky: '37',
  highlight: '97',
  splash: '97',
  muted: '90',
  faint: '90',
  reversed: '7',
  surface: '48;5;236',
  surfaceStrong: '48;5;238',
  cell1: '48;5;236',
  cell2: '48;5;238',
  cell3: '48;5;240',
  cell4: '48;5;242',
}

export const MARGIN_DARK_COLORS: ThemeColors = {
  paper: '48;2;21;21;25', ink: '38;2;244;244;252',
  accent: '38;2;165;168;255',
  dim: '2', bold: '1', cyan: '38;2;165;168;255', green: '38;2;107;213;174',
  yellow: '38;2;237;202;123', blue: '38;2;165;168;255', magenta: '38;2;196;166;242',
  red: '38;2;255;144;150', gray: '38;2;159;173;193', orange: '38;2;240;170;106',
  greencyan: '38;2;107;213;174', purple: '38;2;196;166;242', sky: '38;2;185;190;255',
  highlight: '38;2;165;168;255', splash: '38;2;238;240;255',
  muted: '38;2;185;192;207', faint: '38;2;156;163;176',
  reversed: '7', surface: '48;2;29;29;40', surfaceStrong: '48;2;43;43;64',
  cell1: '48;2;29;29;40', cell2: '48;2;38;38;56', cell3: '48;2;49;49;76', cell4: '48;2;64;64;102',
}

export const MARGIN_LIGHT_COLORS: ThemeColors = {
  paper: '48;2;248;248;250', ink: '38;2;33;33;52',
  accent: '38;2;80;84;216',
  dim: '2', bold: '1', cyan: '38;2;80;84;216', green: '38;2;24;115;89',
  yellow: '38;2;146;99;0', blue: '38;2;80;84;216', magenta: '38;2;111;78;145',
  red: '38;2;155;65;75', gray: '38;2;90;98;108', orange: '38;2;161;92;0',
  greencyan: '38;2;24;115;89', purple: '38;2;111;78;145', sky: '38;2;107;111;230',
  highlight: '38;2;80;84;216', splash: '38;2;123;127;242',
  muted: '38;2;96;98;119', faint: '38;2;125;128;148',
  reversed: '7', surface: '48;2;238;238;248', surfaceStrong: '48;2;225;226;248',
  cell1: '48;2;244;244;250', cell2: '48;2;236;236;249', cell3: '48;2;223;224;246', cell4: '48;2;203;205;240',
}

function supportsTruecolor(): boolean {
  const colorterm = (process.env['COLORTERM'] ?? '').toLowerCase()
  if (colorterm.includes('truecolor') || colorterm.includes('24bit')) return true
  return (process.env['TERM'] ?? '').toLowerCase().includes('truecolor')
}

// xterm 256-color approximation, matching Pi's fallback for terminals that
// advertise xterm-256color but ignore 24-bit SGR sequences (macOS Terminal.app).
const CUBE = [0, 95, 135, 175, 215, 255]

function nearest256(red: number, green: number, blue: number): number {
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  for (let index = 0; index < 256; index += 1) {
    const [cr, cg, cb] =
      index < 16
        ? [index === 0 ? 0 : 128, index === 0 ? 0 : 128, index === 0 ? 0 : 128]
        : index < 232
          ? [
              CUBE[Math.floor((index - 16) / 36)] ?? 0,
              CUBE[Math.floor(((index - 16) % 36) / 6)] ?? 0,
              CUBE[(index - 16) % 6] ?? 0,
            ]
          : [8 + (index - 232) * 10, 8 + (index - 232) * 10, 8 + (index - 232) * 10]
    const distance = (cr - red) ** 2 + (cg - green) ** 2 + (cb - blue) ** 2
    if (distance < bestDistance) {
      bestDistance = distance
      best = index
    }
  }
  return best
}

function downgrade(code: string): string {
  const match = /^(38|48);2;(\d+);(\d+);(\d+)$/.exec(code)
  if (match === null) return code
  const color = nearest256(Number(match[2]), Number(match[3]), Number(match[4]))
  return `${match[1]};5;${color}`
}

function normalizeColors(colors: ThemeColors, truecolor: boolean): ThemeColors {
  if (truecolor) return colors
  const output: Partial<Record<keyof ThemeColors, string>> = { ...colors }
  for (const key of Object.keys(output) as Array<keyof ThemeColors>) {
    const code = output[key]
    if (code !== undefined) output[key] = downgrade(code)
  }
  return { ...colors, ...output }
}

function resetCode(code: string): string {
  if (code === '0') return '0'
  if (code === '1' || code === '2' || code === '22') return '22'
  if (code === '4' || code === '24') return '24'
  if (code === '7' || code === '27') return '27'
  if (code === '39') return '39'
  if (code === '49') return '49'

  const first = Number(code.split(';')[0] ?? '')
  if (first === 38) return '39'
  if (first === 48) return '49'
  if (first >= 30 && first <= 37) return '39'
  if (first >= 90 && first <= 97) return '39'
  if (first >= 40 && first <= 47) return '49'
  if (first >= 100 && first <= 107) return '49'
  return '0'
}

function wrap(enabled: boolean, code: string, text: string): string {
  if (!enabled || text.length === 0) return text
  return `\x1b[${code}m${text}\x1b[${resetCode(code)}m`
}

export function createTheme(
  enabled: boolean,
  colors: ThemeColors = CLAUDE_COLORS,
  truecolor: boolean = supportsTruecolor(),
): Theme {
  const palette = normalizeColors(colors, truecolor)
  const cellCodes: readonly string[] = [palette.cell1, palette.cell2, palette.cell3, palette.cell4]
  return {
    enabled,
    editorial: palette.paper !== undefined,
    page(line) {
      if (!enabled || !palette.paper || !palette.ink) return line
      const bg = `\x1b[${palette.paper}m`
      const fg = `\x1b[${palette.ink}m`
      return bg + fg + line.replaceAll('\x1b[39m', fg).replaceAll('\x1b[49m', bg).replaceAll('\x1b[0m', bg + fg) + '\x1b[0m'
    },
    accent: (text) => wrap(enabled, palette.accent, text),
    dim: (text) => wrap(enabled, palette.dim, text),
    bold: (text) => wrap(enabled, palette.bold, text),
    cyan: (text) => wrap(enabled, palette.cyan, text),
    green: (text) => wrap(enabled, palette.green, text),
    yellow: (text) => wrap(enabled, palette.yellow, text),
    blue: (text) => wrap(enabled, palette.blue, text),
    magenta: (text) => wrap(enabled, palette.magenta, text),
    red: (text) => wrap(enabled, palette.red, text),
    gray: (text) => wrap(enabled, palette.gray, text),
    orange: (text) => wrap(enabled, palette.orange, text),
    greencyan: (text) => wrap(enabled, palette.greencyan, text),
    purple: (text) => wrap(enabled, palette.purple, text),
    sky: (text) => wrap(enabled, palette.sky, text),
    highlight: (text) => wrap(enabled, palette.highlight, text),
    splash: (text) => wrap(enabled, palette.splash, text),
    muted: (text) => wrap(enabled, palette.muted, text),
    faint: (text) => wrap(enabled, palette.faint, text),
    reversed: (text) => wrap(enabled, palette.reversed, text),
    surface: (text) => wrap(enabled, palette.surface, text),
    selection: (text) => wrap(enabled, palette.surfaceStrong, text),
    hover: (text) => wrap(enabled, palette.surface, text),
    cell: (level, text) => {
      if (level === 0) return text
      const code = cellCodes[level - 1]
      return code === undefined ? text : wrap(enabled, code, text)
    },
  }
}

export interface RendererOptions {
  readonly fullRepaint?: boolean
  readonly color?: boolean
  readonly colors?: ThemeColors
  readonly layout?: Partial<LayoutOptions>
  readonly themeLayout?: LayoutTheme
}

export type StatusLineItemKey = 'cwd' | 'context' | 'effort' | 'tokens' | 'model'

export interface StatusLineConfig {
  readonly items: readonly StatusLineItemKey[]
  readonly separator: string
  readonly showMode: boolean
}

export const DEFAULT_STATUS_LINE: StatusLineConfig = {
  items: ['cwd', 'context', 'effort', 'tokens', 'model'],
  separator: ' · ',
  showMode: true,
}

export interface LayoutOptions {
  readonly spacing: 0 | 1
  readonly banner: boolean
  readonly prompt: string
  readonly workingFormat: string
  readonly suggestionWidth: number
  readonly suggestionLimit: number
  readonly panelHeight: number
  readonly scrollbar: ScrollbarMode
  readonly language: TuiLanguage
  readonly mouse: boolean
  readonly statusLine: StatusLineConfig
  readonly voiceButton?: boolean
}

export type ScrollbarMode = 'always' | 'hidden' | 'overflow' | 'scrolling'

export const DEFAULT_LAYOUT: LayoutOptions = {
  spacing: 1,
  banner: true,
  prompt: '> ',
  workingFormat: 'Working… ({time} · {tokens} tok)',
  suggestionWidth: 36,
  suggestionLimit: 8,
  panelHeight: 8,
  scrollbar: 'overflow',
  language: 'zh-CN',
  mouse: true,
  statusLine: DEFAULT_STATUS_LINE,
  voiceButton: false,
}

export function colorEnabled(): boolean {
  if (process.env['NO_COLOR'] !== undefined) return false
  if (process.env['TERM'] === 'dumb') return false
  return process.stdout.isTTY === true
}
