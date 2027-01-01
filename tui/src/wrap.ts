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
  if (width <= 0) return ''
  if (textWidth(text) <= width) return text

  let result = ''
  let used = 0

  for (const character of glyphs(text)) {
    const characterWidth = glyphWidth(character)
    if (used + characterWidth > width - 1) break
    result += character
    used += characterWidth
  }

  return `${result}…`
}

export function clip(text: string, width: number): string {
  if (width <= 0) return ''
  if (textWidth(text) <= width) return text

  let result = ''
  let used = 0

  for (const character of glyphs(text)) {
    const characterWidth = glyphWidth(character)
    if (used + characterWidth > width) break
    result += character
    used += characterWidth
  }

  return result
}

const HANGING_LIST_PREFIX = /^( *)((?:[A-Za-z0-9]{1,3}[.)]|\([A-Za-z0-9]{1,3}\)|[\p{P}\p{S}]{1,2}) +)/u
const LEADING_SPACES = /^( +)/

export function hangingPrefixOf(
  line: string,
  width: number,
): { readonly prefix: string; readonly body: string; readonly indent: number } {
  const maxIndent = Math.max(0, Math.floor(width / 2))
  const listMatch = HANGING_LIST_PREFIX.exec(line)
  if (listMatch !== null) {
    const full = listMatch[0]
    const indent = textWidth(full)
    if (indent > 0 && indent < maxIndent && full.length < line.length) {
      return { prefix: full, body: line.slice(full.length), indent }
    }
  }
  const spaceMatch = LEADING_SPACES.exec(line)
  if (spaceMatch !== null) {
    const full = spaceMatch[0]
    const indent = textWidth(full)
    if (indent > 0 && indent < maxIndent && full.length < line.length) {
      return { prefix: full, body: line.slice(full.length), indent }
    }
  }
  return { prefix: '', body: line, indent: 0 }
}

export function wrapHanging(
  text: string,
  width: number,
  explicitPrefix?: string,
): string[] {
  if (width <= 0) return [explicitPrefix ? `${explicitPrefix}${text}` : text]
  const lines: string[] = []
  for (const paragraph of text.replace(/\t/g, '    ').split('\n')) {
    if (explicitPrefix !== undefined && explicitPrefix.length > 0) {
      const indent = textWidth(explicitPrefix)
      const room = Math.max(1, width - indent)
      const pad = ' '.repeat(indent)
      const parts = wrap(paragraph, room)
      parts.forEach((part, index) => {
        lines.push(`${index === 0 ? explicitPrefix : pad}${part}`)
      })
      continue
    }
    if (paragraph.length === 0) {
      lines.push('')
      continue
    }
    const { prefix, body, indent } = hangingPrefixOf(paragraph, width)
    if (indent === 0) {
      lines.push(...wrap(paragraph, width))
      continue
    }
    const room = Math.max(1, width - indent)
    const pad = ' '.repeat(indent)
    const parts = wrap(body, room)
    parts.forEach((part, index) => {
      lines.push(`${index === 0 ? prefix : pad}${part}`)
    })
  }
  return lines
}

export function fitLines(
  text: string,
  width: number,
  mode: 'wrap' | 'clip' | 'ellipsis' = 'wrap',
  explicitPrefix?: string,
): string[] {
  if (mode === 'wrap') return wrapHanging(text, width, explicitPrefix)
  const formatter = mode === 'clip' ? clip : truncate
  const prefix = explicitPrefix ?? ''
  return text
    .replace(/\t/g, '    ')
    .split('\n')
    .map((line) => formatter(`${prefix}${line}`, width))
}

export function padToWidth(text: string, width: number): string {
  const missing = width - textWidth(text)
  return missing > 0 ? `${text}${' '.repeat(missing)}` : text
}

const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '')
}
