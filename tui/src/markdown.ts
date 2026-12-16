import type { Theme } from './theme.ts'
import { textWidth, truncate, wrap } from './wrap.ts'

function clean(text: string): string {
  return text.replace(/\x1b/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
}

function inline(text: string, theme: Theme): string {
  let output = clean(text)
  output = output.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_all, label: string, url: string) => {
    const safe = url.replace(/\x07/g, '')
    return `\x1b]8;;${safe}\x07${theme.cyan(label)}\x1b]8;;\x07`
  })
  output = output.replace(/`([^`]+)`/g, (_all, code: string) => theme.cyan(code))
  output = output.replace(/\*\*([^*]+)\*\*/g, (_all, bold: string) => theme.bold(bold))
  output = output.replace(
    /(^|[^*])\*([^*]+)\*/g,
    (_all, before: string, italic: string) => `${before}${theme.dim(italic)}`,
  )
  return output
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

function isSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line)
}

function alignment(separator: string): Array<'left' | 'center' | 'right'> {
  return splitRow(separator).map((cell) => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    return 'left'
  })
}

function padCell(text: string, width: number, align: 'left' | 'center' | 'right'): string {
  const clipped = truncate(text, width)
  const gap = Math.max(0, width - textWidth(clipped))
  if (align === 'right') return ' '.repeat(gap) + clipped
  if (align === 'center') {
    const left = Math.floor(gap / 2)
    return ' '.repeat(left) + clipped + ' '.repeat(gap - left)
  }
  return clipped + ' '.repeat(gap)
}

function renderTable(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  aligns: readonly ('left' | 'center' | 'right')[],
  room: number,
  theme: Theme,
): string[] {
  const columns = Math.max(1, header.length)
  const width = Math.max(3, Math.floor((room - (columns - 1) * 3 - 2) / columns))
  const line = (cells: readonly string[]): string => {
    const parts: string[] = []
    for (let index = 0; index < columns; index += 1) {
      const align = aligns[index] ?? 'left'
      parts.push(padCell(cells[index] ?? '', width, align))
    }
    return truncate(`│ ${parts.join(' │ ')} │`, room)
  }

  const out = [theme.bold(line(header))]
  out.push(theme.faint(`├${Array.from({ length: columns }, () => '─'.repeat(width + 2)).join('┼')}┤`))
  for (const row of rows) out.push(theme.muted(line(row)))
  return out
}

const KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'function',
  'return',
  'if',
  'else',
  'for',
  'while',
  'import',
  'from',
  'export',
  'class',
  'interface',
  'type',
  'async',
  'await',
  'try',
  'catch',
  'throw',
  'new',
  'this',
  'null',
  'undefined',
  'true',
  'false',
  'def',
  'lambda',
  'pass',
  'raise',
  'with',
  'as',
  'package',
  'func',
  'struct',
  'range',
  'select',
  'case',
])

function highlightCode(line: string, language: string, theme: Theme): string {
  const lang = language.toLowerCase()
  if (!['ts', 'tsx', 'js', 'jsx', 'json', 'go', 'py', 'python', 'sh', 'bash'].includes(lang)) {
    return theme.gray(line)
  }

  const comment = lang === 'py' || lang === 'python' || lang === 'sh' || lang === 'bash' ? '#' : '//'
  let output = ''
  let index = 0

  while (index < line.length) {
    const rest = line.slice(index)

    if (rest.startsWith(comment)) {
      output += theme.gray(rest)
      break
    }

    const character = line[index] ?? ''
    if (character === '"' || character === "'" || character === '`') {
      let end = index + 1
      while (end < line.length && line[end] !== character) end += 1
      const token = line.slice(index, Math.min(line.length, end + 1))
      output += theme.cyan(token)
      index = Math.min(line.length, end + 1)
      continue
    }

    if (/[0-9]/.test(character)) {
      const match = /^[0-9][0-9._]*/.exec(rest)
      const token = match?.[0] ?? character
      output += theme.yellow(token)
      index += token.length
      continue
    }

    if (/[A-Za-z_$]/.test(character)) {
      const match = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(rest)
      const token = match?.[0] ?? character
      output += KEYWORDS.has(token) ? theme.magenta(token) : token
      index += token.length
      continue
    }

    output += /[^\w\s]/.test(character) ? theme.gray(character) : character
    index += 1
  }

  return output
}

export function renderMarkdown(text: string, width: number, theme: Theme): string[] {
  const lines = clean(text).split('\n')
  const out: string[] = []
  const room = Math.max(4, width)
  let fence: string | null = null
  let code: string[] = []

  const flushCode = (): void => {
    if (code.length === 0) return
    const diff = fence !== null && /^(diff|patch)$/i.test(fence.trim())
    for (const line of code) {
      const body = truncate(line, room - 2)
      const tone = diff
        ? line.startsWith('+')
          ? theme.green
          : line.startsWith('-')
            ? theme.red
            : line.startsWith('@@')
              ? theme.cyan
              : theme.gray
        : null
      out.push(tone === null
        ? `${theme.faint('│ ')}${highlightCode(body, fence ?? '', theme)}`
        : `${theme.faint('│ ')}${tone(body)}`)
    }
    code = []
  }

  let index = 0
  while (index < lines.length) {
    const raw = lines[index] ?? ''
    const fenceMatch = /^\s*```(.*)$/.exec(raw)

    if (fenceMatch !== null) {
      if (fence === null) {
        fence = fenceMatch[1]?.trim() ?? ''
        if (fence.length > 0) out.push(theme.faint(`  ${fence}`))
      } else {
        flushCode()
        fence = null
      }
      index += 1
      continue
    }

    if (fence !== null) {
      code.push(raw)
      index += 1
      continue
    }

    if (/^\s*\|/.test(raw) && isSeparator(lines[index + 1] ?? '')) {
      const header = splitRow(raw)
      const separator = lines[index + 1] ?? ''
      const aligns = alignment(separator)
      const rows: string[][] = []
      index += 2
      while (index < lines.length && /^\s*\|/.test(lines[index] ?? '')) {
        rows.push(splitRow(lines[index] ?? ''))
        index += 1
      }
      out.push(...renderTable(header, rows, aligns, room, theme))
      continue
    }

    if (raw.trim().length === 0) {
      if (out.at(-1) !== '') out.push('')
      index += 1
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(raw)
    if (heading !== null) {
      out.push(theme.accent(theme.bold(truncate(heading[2] ?? '', room))))
      index += 1
      continue
    }

    const list = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(raw)
    if (list !== null) {
      const indent = list[1] ?? ''
      const marker = list[2] ?? '-'
      const body = list[3] ?? ''
      let first = true
      for (const part of wrap(body, Math.max(4, room - indent.length - marker.length - 1))) {
        const lead = first
          ? `${indent}${marker} `
          : `${indent}${' '.repeat(marker.length + 1)}`
        out.push(`${lead}${inline(part, theme)}`)
        first = false
      }
      index += 1
      continue
    }

    for (const part of wrap(raw, room)) out.push(inline(part, theme))
    index += 1
  }

  flushCode()
  return out
}
