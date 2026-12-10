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
  highlight(text: string): string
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
  readonly highlight: string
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
  highlight: '38;2;255;193;107',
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
  highlight: '97',
  muted: '90',
  reversed: '7',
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
  const output: Record<keyof ThemeColors, string> = { ...colors }
  for (const key of Object.keys(output) as Array<keyof ThemeColors>) {
    output[key] = downgrade(output[key])
  }
  return output
}

function wrap(enabled: boolean, code: string, text: string): string {
  if (!enabled || text.length === 0) return text
  return `\x1b[${code}m${text}\x1b[0m`
}

export function createTheme(
  enabled: boolean,
  colors: ThemeColors = CLAUDE_COLORS,
  truecolor: boolean = supportsTruecolor(),
): Theme {
  const palette = normalizeColors(colors, truecolor)
  return {
    enabled,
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
    muted: (text) => wrap(enabled, palette.muted, text),
    reversed: (text) => wrap(enabled, palette.reversed, text),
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
  readonly panelHeight: number
  readonly scrollbar: ScrollbarMode
  readonly mouse: boolean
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
  mouse: true,
}

export function colorEnabled(): boolean {
  if (process.env['NO_COLOR'] !== undefined) return false
  if (process.env['TERM'] === 'dumb') return false
  return process.stdout.isTTY === true
}
