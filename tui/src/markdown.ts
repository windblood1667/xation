import type { Theme } from './theme.ts'
import { textWidth, wrap, wrapCells } from './wrap.ts'

function clean(text: string): string {
  return text.replace(/\x1b/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
}

export interface MarkdownOptions {
  readonly plain?: (text: string) => string
}

function inline(text: string, theme: Theme, options: MarkdownOptions = {}): string {
  let output = clean(text)
  const tokens: string[] = []
  const stash = (value: string): string => `\u0001${tokens.push(value) - 1}\u0002`
  output = output.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_all, label: string, url: string) => {
    const safe = url.replace(/\x07/g, '')
    return stash(`\x1b]8;;${safe}\x07${theme.cyan(label)}\x1b]8;;\x07`)
  })
  output = output.replace(/`([^`]+)`/g, (_all, code: string) => stash(theme.cyan(code)))
  output = output.replace(/\*\*([^*]+)\*\*/g, (_all, bold: string) => stash(theme.bold(bold)))
  output = output.replace(
    /(^|[^*])\*([^*]+)\*/g,
    (_all, before: string, italic: string) => `${before}${stash(theme.dim(italic))}`,
  )
  if (options.plain !== undefined) {
    const paint = options.plain
    output = output.replace(/\u0001\d+\u0002|[^\u0001\u0002]+/g, (run) =>
      run.startsWith('\u0001') ? run : paint(run),
    )
  }
  return output.replace(/\u0001(\d+)\u0002/g, (_all, index: string) => tokens[Number(index)] ?? '')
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
  const gap = Math.max(0, width - textWidth(text))
  if (align === 'right') return ' '.repeat(gap) + text
  if (align === 'center') {
    const left = Math.floor(gap / 2)
    return ' '.repeat(left) + text + ' '.repeat(gap - left)
  }
  return text + ' '.repeat(gap)
}

function renderTable(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  aligns: readonly ('left' | 'center' | 'right')[],
  room: number,
  theme: Theme,
): string[] {
  const all = [header, ...rows]
  const columns = all.reduce((count, row) => Math.max(count, row.length), 1)
  const budget = room - (3 * columns + 1)
  if (budget < columns * 2) {
    const stacked: string[] = []
    for (const line of wrapCells(header.join(' | '), room)) stacked.push(theme.bold(line))
    for (const row of rows) {
      row.forEach((cell, index) => {
        const label = header[index] ?? String(index + 1)
        for (const line of wrapCells(`${label}: ${cell}`, room)) stacked.push(theme.muted(line))
      })
    }
    return stacked
  }
  const natural = Array.from({ length: columns }, (_, index) =>
    all.reduce((max, row) => Math.max(max, textWidth(row[index] ?? '')), 2))
  const widths = natural.map(() => 2)
  let remaining = budget - 2 * columns
  for (let size = 3; remaining > 0 && natural.some(width => width >= size); size++) {
    for (const [index, width] of natural.entries()) {
      if (width >= size && remaining > 0) {
        widths[index] = size
        remaining--
      }
    }
  }
  const out: string[] = []
  all.forEach((row, rowIndex) => {
    const cells = widths.map((width, index) => wrapCells(row[index] ?? '', width))
    const height = cells.reduce((max, lines) => Math.max(max, lines.length), 1)
    for (let line = 0; line < height; line++) {
      const parts = widths.map((width, index) => padCell(cells[index]?.[line] ?? '', width, aligns[index] ?? 'left'))
      const value = `│ ${parts.join(' │ ')} │`
      out.push(rowIndex === 0 ? theme.bold(value) : theme.muted(value))
    }
    if (rowIndex === 0) out.push(theme.faint(`├${widths.map(width => '─'.repeat(width + 2)).join('┼')}┤`))
  })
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

export function renderMarkdown(
  text: string,
  width: number,
  theme: Theme,
  options: MarkdownOptions = {},
): string[] {
  const lines = clean(text).replace(/\t/g, '    ').replace(/\r/g, '').split('\n')
  const out: string[] = []
  const room = Math.max(2, width)
  let fence: string | null = null
  let code: string[] = []

  const flushCode = (): void => {
    if (code.length === 0) return
    const diff = fence !== null && /^(diff|patch)$/i.test(fence.trim())
    for (const line of code) {
      const prefix = room >= 4 ? '│ ' : ''
      const tone = diff
        ? line.startsWith('+')
          ? theme.green
          : line.startsWith('-')
            ? theme.red
            : line.startsWith('@@')
              ? theme.cyan
              : theme.gray
        : null
      for (const body of wrapCells(line, room - prefix.length)) {
        out.push(theme.faint(prefix) + (tone === null ? highlightCode(body, fence ?? '', theme) : tone(body)))
      }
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
        if (fence.length > 0) for (const line of wrapCells(`  ${fence}`, room)) out.push(theme.faint(line))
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
      for (const line of wrap(heading[2] ?? '', room)) out.push(theme.accent(theme.bold(line)))
      index += 1
      continue
    }

    const list = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(raw)
    if (list !== null) {
      const indent = list[1] ?? ''
      const marker = list[2] ?? '-'
      const body = list[3] ?? ''
      const remaining = room - indent.length - marker.length - 1
      if (remaining < 2) {
        for (const line of wrapCells(raw, room)) out.push(inline(line, theme, options))
        index++
        continue
      }
      let first = true
      for (const part of wrap(body, remaining)) {
        const lead = first
          ? `${indent}${marker} `
          : `${indent}${' '.repeat(marker.length + 1)}`
        out.push(`${lead}${inline(part, theme, options)}`)
        first = false
      }
      index += 1
      continue
    }

    for (const part of wrap(raw, room)) out.push(inline(part, theme, options))
    index += 1
  }

  flushCode()
  return out
}
