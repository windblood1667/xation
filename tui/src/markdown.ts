import type { Theme } from './theme.ts'
import { truncate, wrap } from './wrap.ts'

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
  output = output.replace(/(^|[^*])\*([^*]+)\*/g, (_all, before: string, italic: string) => `${before}${theme.dim(italic)}`)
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
    for (const line of code) out.push(theme.gray(`│ ${truncate(line, room - 2)}`))
    code = []
  }

  for (const raw of lines) {
    const fenceMatch = /^\s*```(.*)$/.exec(raw)
    if (fenceMatch !== null) {
      if (fence === null) {
        fence = fenceMatch[1]?.trim() ?? ''
        if (fence.length > 0) out.push(theme.dim(`  ${fence}`))
      } else {
        flushCode()
        fence = null
      }
      continue
    }

    if (fence !== null) {
      code.push(raw)
      continue
    }

    if (raw.trim().length === 0) {
      if (out.at(-1) !== '') out.push('')
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(raw)
    if (heading !== null) {
      out.push(theme.accent(theme.bold(truncate(heading[2] ?? '', room))))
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
      continue
    }

    for (const part of wrap(raw, room)) out.push(inline(part, theme))
  }

  flushCode()
  return out
}
