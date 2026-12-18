import { stripAnsi, textWidth } from './wrap.ts'

type Point = { readonly column: number; readonly row: number }
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function segment(line: string, left: number, right: number) {
  let column = 1
  let start = 0
  let text = ''
  for (const { segment: glyph } of graphemes.segment(line)) {
    if (column > right) break
    const width = /\p{Emoji_Presentation}|\uFE0F/u.test(glyph)
      ? 2 : textWidth(glyph.replace(/[\p{Mark}\u200d]/gu, ''))
    if (column + width > left) {
      if (!start) start = column
      text += glyph
    }
    column += width
  }
  return { start, text: text.trimEnd() }
}

export class TextSelection {
  readonly anchor: Point
  readonly lines: string[]
  readonly insets: readonly number[]
  readonly top: number
  readonly overlays = new Map<number, string>()
  text = ''
  dragging = true
  moved = false

  constructor(lines: readonly string[], insets: readonly number[], top: number, column: number, row: number) {
    this.lines = lines.map(line => stripAnsi(line).replace(/\p{Cc}/gu, '').trimEnd())
    const line = this.lines[row - top] ?? ''
    const inset = insets[row - top] ?? 0
    const onTree = column <= inset && /[│├└◇◆▪■]/u.test(segment(line, column, column).text)
    this.insets = onTree ? [] : insets
    this.top = top
    this.anchor = { column, row }
  }

  move(column: number, row: number): void {
    if (!this.dragging) return
    const anchor = this.anchor
    const end = { column, row: Math.max(this.top, Math.min(row, this.top + this.lines.length - 1)) }
    this.overlays.clear()
    this.text = ''
    if (end.row === anchor.row && column === anchor.column) return
    this.moved = true
    const backwards = end.row < anchor.row || (end.row === anchor.row && column < anchor.column)
    const [first, last] = backwards ? [end, anchor] : [anchor, end]
    const parts: string[] = []
    for (let current = first.row; current <= last.row; current++) {
      const line = this.lines[current - this.top] ?? ''
      const inset = this.insets[current - this.top] ?? 0
      if (inset === Infinity) continue
      const left = Math.max(inset + 1, current === first.row ? first.column : 1)
      const right = current === last.row ? last.column : Infinity
      if (right < left) continue
      const part = segment(line, left, right)
      parts.push(part.text)
      if (part.text) this.overlays.set(current, `\x1b[${part.start}G\x1b[7m${part.text}\x1b[27m`)
    }
    this.text = parts.join('\n').replace(/^\n+|\n+$/g, '')
  }
}
