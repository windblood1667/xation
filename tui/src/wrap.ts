function widthOf(codePoint: number): number {
  if (codePoint === 0) return 0

  const isWide =
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe4f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1f64f) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)

  return isWide ? 2 : 1
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const complex = /[\p{Mark}\u200d\p{Emoji_Presentation}]/u

function* glyphs(text: string): Iterable<string> {
  if (!complex.test(text)) {
    yield* text
    return
  }
  for (const part of graphemes.segment(text)) yield part.segment
}

function glyphWidth(glyph: string): number {
  if (glyph.length === 1 && glyph.charCodeAt(0) < 128) return widthOf(glyph.charCodeAt(0))
  if (/\p{Emoji_Presentation}|\uFE0F/u.test(glyph)) return 2
  return widthOf(glyph.replace(/[\p{Mark}\u200d]/gu, '').codePointAt(0) ?? 0)
}

export function textWidth(text: string): number {
  let width = 0
  for (const character of glyphs(text)) {
    width += glyphWidth(character)
  }
  return width
}

export function wrapCells(text: string, width: number): string[] {
  const lines: string[] = []
  for (const raw of text.replace(/\t/g, '    ').split('\n')) {
    let line = ''
    let used = 0
    for (const glyph of glyphs(raw)) {
      const size = glyphWidth(glyph)
      if (used > 0 && used + size > width) {
        lines.push(line)
        line = ''
        used = 0
      }
      line += glyph
      used += size
    }
    lines.push(line)
  }
  return lines
}

export function wrap(text: string, width: number): string[] {
  if (width <= 0) return [text]

  const lines: string[] = []

  for (const paragraph of text.replace(/\t/g, '    ').split('\n')) {
    if (paragraph.length === 0) {
      lines.push('')
      continue
    }

    let line = ''
    let lineWidth = 0
    let lastSpace = -1

    for (const character of glyphs(paragraph)) {
      const characterWidth = glyphWidth(character)

      if (lineWidth + characterWidth > width && line.length > 0) {
        if (lastSpace > 0 && character !== ' ') {
          lines.push(line.slice(0, lastSpace))
          line = line.slice(lastSpace + 1)
          lineWidth = textWidth(line)
        } else {
          lines.push(line)
          line = ''
          lineWidth = 0
        }
        if (lineWidth + characterWidth > width && lineWidth > 0) {
          lines.push(line)
          line = ''
          lineWidth = 0
        }
        lastSpace = -1
      }

      line += character
      lineWidth += characterWidth
      if (character === ' ') lastSpace = line.length - 1
    }

    lines.push(line)
  }

  return lines
}

export function truncate(text: string, width: number): string {
  if (textWidth(text) <= width) return text

  let result = ''
  let used = 0

  for (const character of text) {
    const characterWidth = widthOf(character.codePointAt(0) ?? 0)
    if (used + characterWidth > width - 1) break
    result += character
    used += characterWidth
  }

  return `${result}…`
}

export function padToWidth(text: string, width: number): string {
  const missing = width - textWidth(text)
  return missing > 0 ? `${text}${' '.repeat(missing)}` : text
}

const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '')
}
