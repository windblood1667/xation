import type { Theme } from './theme.ts'
import { textWidth, truncate } from './wrap.ts'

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
  // false 时选中项只保留数据位置，不绘制指针、加粗、底色或输入光标。
  readonly showSelection?: boolean
  readonly width?: number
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

function paintSelected(
  text: string,
  visibleWidth: number,
  width: number | undefined,
  paint: (value: string) => string,
  plain?: string,
): string {
  if (width === undefined) return text
  if (visibleWidth <= width) return paint(`${text}${' '.repeat(width - visibleWidth)}`)
  return paint(plain === undefined ? text : truncate(plain, width))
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
  const showSelection = view.showSelection !== false
  const rows: SelectRow[] = []

  for (let cursor = start; cursor < end; cursor += 1) {
    const selected = cursor === index

    if (cursor === inputIndex && view.input !== undefined) {
      const input = view.input
      const text = input.value.length > 0 ? input.value : input.placeholder
      const prefixText = input.prefix ?? ''
      const active = selected && showSelection
      const prefix = `${active ? theme.accent('> ') : '  '}${prefixText}`
      if (!active) {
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
      const visibleWidth = 2 + textWidth(prefixText) + textWidth(text)
      const body = `${prefix}${before}${theme.reversed(at)}${after}`
      rows.push({
        index: cursor,
        option: { label: text },
        text: paintSelected(body, visibleWidth, view.width, theme.selection),
      })
      continue
    }

    const option = view.options[cursor]
    if (option === undefined) continue
    const hovered = cursor === view.hoverIndex && !selected
    const emphasize = (selected || hovered) && showSelection
    const pointer = emphasize ? '> ' : '  '
    const prefix = emphasize ? theme.accent(pointer) : pointer
    const label = emphasize ? theme.bold(option.label) : option.label
    const descriptionText = option.description ?? ''
    const description =
      descriptionText.length === 0
        ? ''
        : `  ${emphasize && view.width !== undefined ? theme.muted(descriptionText) : theme.dim(descriptionText)}`
    const visibleWidth =
      2 +
      textWidth(option.label) +
      (descriptionText.length === 0 ? 0 : 2 + textWidth(descriptionText))
    const body = `${prefix}${label}${description}`
    const plain = `${pointer}${option.label}${descriptionText.length === 0 ? '' : `  ${descriptionText}`}`
    rows.push({
      index: cursor,
      option,
      text: emphasize
        ? paintSelected(
            body,
            visibleWidth,
            view.width,
            selected ? theme.selection : theme.hover,
            plain,
          )
        : body,
    })
  }

  return rows
}
