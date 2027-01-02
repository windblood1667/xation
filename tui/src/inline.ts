import type { Key } from './keys.ts'
import { applyKey } from './editor.ts'
import type { Theme } from './theme.ts'

export interface InlineInput {
  readonly value: string
  readonly cursor: number
  readonly mask?: boolean
}

export interface InlineResult {
  readonly input: InlineInput
  readonly submit?: string
  readonly cancel?: boolean
}

export function createInlineInput(
  value = '',
  cursor = value.length,
  mask = false,
): InlineInput {
  const clamped = Math.max(0, Math.min(cursor, value.length))
  return mask ? { value, cursor: clamped, mask: true } : { value, cursor: clamped }
}

export function inlineInputKey(input: InlineInput, key: Key): InlineResult {
  if (key.type === 'escape' || key.type === 'ctrl-c') return { input, cancel: true }
  if (key.type === 'enter') return { input, submit: input.value.trim() }
  if (key.type === 'up' || key.type === 'down') return { input }

  const result = applyKey(
    { text: input.value, cursor: input.cursor, history: [], historyIndex: -1, draft: null },
    key,
  )
  return {
    input: { ...input, value: result.editor.text, cursor: result.editor.cursor },
  }
}

export function renderInlineInput(
  input: InlineInput,
  theme: Theme,
  selected = true,
): string {
  const text = input.mask === true ? '*'.repeat(input.value.length) : input.value
  const cursor = Math.max(0, Math.min(input.cursor, text.length))
  const before = text.slice(0, cursor)
  const at = text.slice(cursor, cursor + 1) || ' '
  const after = text.slice(cursor + 1)
  return `${before}${selected ? theme.reversed(at) : at}${after}`
}
