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

export function textWidth(text: string): number {
  let width = 0
  for (const character of text) {
    width += widthOf(character.codePointAt(0) ?? 0)
  }
  return width
}

export function wrap(text: string, width: number): string[] {
  if (width <= 0) return [text]

  const lines: string[] = []

  for (const paragraph of text.split('\n')) {
    if (paragraph.length === 0) {
      lines.push('')
      continue
    }

    let line = ''
    let lineWidth = 0
    let lastSpace = -1

    for (const character of paragraph) {
      const characterWidth = widthOf(character.codePointAt(0) ?? 0)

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
