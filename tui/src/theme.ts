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
  reversed(text: string): string
}

function wrap(enabled: boolean, code: string, text: string): string {
  if (!enabled || text.length === 0) return text
  return `\x1b[${code}m${text}\x1b[0m`
}

export function createTheme(enabled: boolean): Theme {
  return {
    enabled,
    accent: (text) => wrap(enabled, '38;5;209', text),
    dim: (text) => wrap(enabled, '2', text),
    bold: (text) => wrap(enabled, '1', text),
    cyan: (text) => wrap(enabled, '36', text),
    green: (text) => wrap(enabled, '32', text),
    yellow: (text) => wrap(enabled, '33', text),
    blue: (text) => wrap(enabled, '34', text),
    magenta: (text) => wrap(enabled, '35', text),
    red: (text) => wrap(enabled, '31', text),
    gray: (text) => wrap(enabled, '90', text),
    reversed: (text) => wrap(enabled, '7', text),
  }
}

export interface RendererOptions {
  readonly fullRepaint?: boolean
  readonly color?: boolean
}

export function colorEnabled(): boolean {
  if (process.env['NO_COLOR'] !== undefined) return false
  if (process.env['TERM'] === 'dumb') return false
  return process.stdout.isTTY === true
}
