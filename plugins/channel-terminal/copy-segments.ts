export type CopySegmentKind = 'answer' | 'code' | 'quote'

export interface CopySegment {
  readonly index: number
  readonly kind: CopySegmentKind
  readonly text: string
  readonly language?: string
}

export type CopyArgs =
  | { readonly kind: 'default' }
  | { readonly kind: 'list' }
  | { readonly kind: 'copy'; readonly index: number }
  | { readonly kind: 'write'; readonly index: number; readonly path: string }
  | { readonly kind: 'invalid' }

export function extractCopySegments(answer: string): CopySegment[] {
  const trimmed = answer.trim()
  if (trimmed.length === 0) return []

  const segments: CopySegment[] = [{ index: 1, kind: 'answer', text: trimmed }]
  const lines = trimmed.split(/\r?\n/)
  let inCode = false
  let codeLanguage = ''
  let codeLines: string[] = []
  let quoteLines: string[] = []

  const flushQuote = (): void => {
    const text = quoteLines.join('\n').trim()
    if (text.length > 0) {
      segments.push({ index: segments.length + 1, kind: 'quote', text })
    }
    quoteLines = []
  }

  for (const line of lines) {
    const fence = /^\s*```([^\s`]*)\s*$/.exec(line)
    if (fence !== null) {
      flushQuote()
      if (inCode) {
        const text = codeLines.join('\n').replace(/\s+$/, '')
        segments.push({
          index: segments.length + 1,
          kind: 'code',
          text,
          ...(codeLanguage.length > 0 ? { language: codeLanguage } : {}),
        })
        inCode = false
        codeLanguage = ''
        codeLines = []
      } else {
        inCode = true
        codeLanguage = fence[1] ?? ''
      }
      continue
    }

    if (inCode) {
      codeLines.push(line)
      continue
    }

    const quote = /^\s*>\s?(.*)$/.exec(line)
    if (quote !== null) {
      quoteLines.push(quote[1] ?? '')
    } else {
      flushQuote()
    }
  }

  if (inCode) {
    const text = codeLines.join('\n').replace(/\s+$/, '')
    segments.push({
      index: segments.length + 1,
      kind: 'code',
      text,
      ...(codeLanguage.length > 0 ? { language: codeLanguage } : {}),
    })
  }
  flushQuote()
  return segments
}

export function parseCopyArgs(rest: string): CopyArgs {
  const value = rest.trim()
  if (value.length === 0) return { kind: 'default' }
  if (value === 'list') return { kind: 'list' }

  const match = /^(\d+)(?:\s+([\s\S]+))?$/.exec(value)
  if (match === null) return { kind: 'invalid' }
  const index = Number(match[1])
  if (!Number.isSafeInteger(index) || index <= 0) return { kind: 'invalid' }
  const target = (match[2] ?? '').trim()
  return target.length > 0
    ? { kind: 'write', index, path: target }
    : { kind: 'copy', index }
}
