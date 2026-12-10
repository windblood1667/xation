import type { Theme } from './theme.ts'

export interface SelectOption {
  readonly label: string
  readonly description?: string
}

export interface SelectInput {
  readonly value: string
  readonly cursor: number
  readonly placeholder: string
  readonly prefix?: string
}

export interface SelectView {
  readonly options: readonly SelectOption[]
  readonly index: number
  readonly height?: number
  readonly input?: SelectInput
  readonly inputIndex?: number
  readonly hoverIndex?: number | undefined
  readonly showSelection?: boolean
}

export interface SelectRow {
  readonly index: number
  readonly option: SelectOption
  readonly text: string
}

export function clampSelect(index: number, count: number): number {
  if (count <= 0) return 0
  return Math.max(0, Math.min(index, count - 1))
}

export function moveSelect(index: number, delta: number, count: number): number {
  return clampSelect(index + delta, count)
}

export function selectWindow(
  index: number,
  count: number,
  height: number,
): { readonly start: number; readonly end: number } {
  const visible = Math.max(1, Math.min(height, count))
  const start = Math.max(0, Math.min(index - Math.floor(visible / 2), count - visible))
  return { start, end: Math.min(count, start + visible) }
}

export function selectRows(view: SelectView, theme: Theme): SelectRow[] {
  const inputIndex = Math.min(
    view.inputIndex ?? view.options.length,
    view.options.length,
  )
  const replacesOption =
    view.input !== undefined &&
    view.inputIndex !== undefined &&
    view.inputIndex < view.options.length
  const count = view.options.length + (view.input === undefined || replacesOption ? 0 : 1)
  if (count === 0) return []

  const index = clampSelect(view.index, count)
  const { start, end } = selectWindow(index, count, view.height ?? count)
  const rows: SelectRow[] = []

  for (let cursor = start; cursor < end; cursor += 1) {
    const selected = cursor === index

    if (cursor === inputIndex && view.input !== undefined) {
      const input = view.input
      const text = input.value.length > 0 ? input.value : input.placeholder
      const prefix = `${selected ? theme.accent('> ') : '  '}${input.prefix ?? ''}`
      if (!selected) {
        rows.push({
          index: cursor,
          option: { label: text },
          text: `${prefix}${theme.dim(text)}`,
        })
        continue
      }
      const clamped = Math.max(0, Math.min(input.cursor, text.length))
      const before = text.slice(0, clamped)
      const at = text.slice(clamped, clamped + 1) || ' '
      const after = text.slice(clamped + 1)
      rows.push({
        index: cursor,
        option: { label: text },
        text: `${prefix}${before}${theme.reversed(at)}${after}`,
      })
      continue
    }

    const option = view.options[cursor]
    if (option === undefined) continue
    const hovered = cursor === view.hoverIndex && !selected
    const showSelection = view.showSelection !== false
    const prefix = selected && showSelection ? theme.accent('> ') : hovered ? theme.accent('> ') : '  '
    const label = selected || hovered ? theme.bold(option.label) : option.label
    const description =
      option.description === undefined || option.description.length === 0
        ? ''
        : `  ${theme.dim(option.description)}`
    rows.push({ index: cursor, option, text: `${prefix}${label}${description}` })
  }

  return rows
}
