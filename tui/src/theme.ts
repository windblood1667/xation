export interface Theme {
  readonly enabled: boolean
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
  muted(text: string): string
  reversed(text: string): string
}

export interface ThemeColors {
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
  readonly muted: string
  readonly reversed: string
}

export const CLAUDE_COLORS: ThemeColors = {
  accent: '38;2;217;119;87',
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
  muted: '38;2;160;160;160',
  reversed: '7',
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
  muted: '90',
  reversed: '7',
}

function wrap(enabled: boolean, code: string, text: string): string {
  if (!enabled || text.length === 0) return text
  return `\x1b[${code}m${text}\x1b[0m`
}

export function createTheme(enabled: boolean, colors: ThemeColors = CLAUDE_COLORS): Theme {
  return {
    enabled,
    accent: (text) => wrap(enabled, colors.accent, text),
    dim: (text) => wrap(enabled, colors.dim, text),
    bold: (text) => wrap(enabled, colors.bold, text),
    cyan: (text) => wrap(enabled, colors.cyan, text),
    green: (text) => wrap(enabled, colors.green, text),
    yellow: (text) => wrap(enabled, colors.yellow, text),
    blue: (text) => wrap(enabled, colors.blue, text),
    magenta: (text) => wrap(enabled, colors.magenta, text),
    red: (text) => wrap(enabled, colors.red, text),
    gray: (text) => wrap(enabled, colors.gray, text),
    orange: (text) => wrap(enabled, colors.orange, text),
    greencyan: (text) => wrap(enabled, colors.greencyan, text),
    purple: (text) => wrap(enabled, colors.purple, text),
    sky: (text) => wrap(enabled, colors.sky, text),
    muted: (text) => wrap(enabled, colors.muted, text),
    reversed: (text) => wrap(enabled, colors.reversed, text),
  }
}

export interface RendererOptions {
  readonly fullRepaint?: boolean
  readonly color?: boolean
  readonly colors?: ThemeColors
  readonly layout?: Partial<LayoutOptions>
}

export interface LayoutOptions {
  readonly spacing: 0 | 1
  readonly banner: boolean
  readonly prompt: string
  readonly workingFormat: string
  readonly suggestionWidth: number
  readonly suggestionLimit: number
  readonly mouse: boolean
}

export const DEFAULT_LAYOUT: LayoutOptions = {
  spacing: 1,
  banner: true,
  prompt: '> ',
  workingFormat: 'Working… ({time} · {tokens} tok)',
  suggestionWidth: 36,
  suggestionLimit: 8,
  mouse: true,
}

export function colorEnabled(): boolean {
  if (process.env['NO_COLOR'] !== undefined) return false
  if (process.env['TERM'] === 'dumb') return false
  return process.stdout.isTTY === true
}
