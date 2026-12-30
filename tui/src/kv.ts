import type { KvAlign, LayoutStyle, TextRole } from './layout.ts'
import type { Theme } from './theme.ts'
import { padToWidth, textWidth, truncate } from './wrap.ts'

export interface KvItem {
  readonly key: string
  readonly value: string
  readonly toggle?: boolean
}

export interface KvRow {
  readonly index: number
  readonly text: string
}

export interface ResolvedKvStyle {
  readonly screenMargin: number
  readonly margin: number
  readonly pad: string
  readonly innerWidth: number
  readonly kvGap: number
  readonly kvMaxGap: number
  readonly kvAlign: KvAlign
  readonly kvToggleLeft: string
  readonly kvToggleRight: string
  readonly kvActiveKeyRole: TextRole
  readonly kvActiveValueRole: TextRole
  readonly kvInactiveKeyRole: TextRole
  readonly kvInactiveValueRole: TextRole
  readonly kvMarkerRole: TextRole
  readonly kvCompactHeight: number
  readonly kvTinyHeight: number
  readonly kvShortHint: string
}

export function applyTextRole(theme: Theme, role: TextRole, text: string): string {
  if (role === 'accent') return theme.accent(text)
  if (role === 'muted') return theme.muted(text)
  if (role === 'faint') return theme.faint(text)
  if (role === 'bold') return theme.bold(text)
  if (role === 'green') return theme.green(text)
  if (role === 'red') return theme.red(text)
  if (role === 'cyan') return theme.cyan(text)
  return text
}

export function resolveKvStyle(
  style: LayoutStyle | undefined,
  width: number,
): ResolvedKvStyle {
  const screenMargin = style?.screenMargin ?? 2
  const narrowWidth = style?.kvMarginNarrowWidth ?? 28
  const tinyWidth = style?.kvMarginTinyWidth ?? 18
  const margin = width >= narrowWidth ? screenMargin : width >= tinyWidth ? Math.min(1, screenMargin) : 0
  const kvGap = Math.max(1, style?.kvGap ?? 2)
  const kvMaxGap = Math.max(kvGap, style?.kvMaxGap ?? Math.max(kvGap, 4))
  return {
    screenMargin,
    margin,
    pad: ' '.repeat(margin),
    innerWidth: Math.max(1, width - margin * 2),
    kvGap,
    kvMaxGap,
    kvAlign: style?.kvAlign ?? 'column',
    kvToggleLeft: style?.kvToggleLeft ?? '< ',
    kvToggleRight: style?.kvToggleRight ?? ' >',
    kvActiveKeyRole: style?.kvActiveKeyRole ?? 'bold',
    kvActiveValueRole: style?.kvActiveValueRole ?? 'bold',
    kvInactiveKeyRole: style?.kvInactiveKeyRole ?? 'muted',
    kvInactiveValueRole: style?.kvInactiveValueRole ?? 'faint',
    kvMarkerRole: style?.kvMarkerRole ?? 'accent',
    kvCompactHeight: style?.kvCompactHeight ?? 13,
    kvTinyHeight: style?.kvTinyHeight ?? 9,
    kvShortHint: style?.kvShortHint ?? '↑↓ · ←→ · Enter',
  }
}

export function formatKvRows(
  items: readonly KvItem[],
  activeIndex: number,
  width: number,
  style: LayoutStyle | undefined,
  theme: Theme,
): KvRow[] {
  const resolved = resolveKvStyle(style, width)
  const {
    pad,
    innerWidth,
    kvGap,
    kvMaxGap,
    kvAlign,
    kvToggleLeft,
    kvToggleRight,
    kvActiveKeyRole,
    kvActiveValueRole,
    kvInactiveKeyRole,
    kvInactiveValueRole,
    kvMarkerRole,
  } = resolved

  const hasToggle = items.some((item) => item.toggle !== false)
  const leftWidth = hasToggle ? textWidth(kvToggleLeft) : 0
  const rightWidth = hasToggle ? textWidth(kvToggleRight) : 0
  const arrowChrome = leftWidth + rightWidth
  const rawLabelWidth = Math.max(0, ...items.map((item) => textWidth(item.key)))
  const rawValueWidth = Math.max(0, ...items.map((item) => textWidth(item.value)))
  const pointerWidth = 2
  const sideBySide =
    innerWidth >= pointerWidth + rawLabelWidth + kvGap + Math.min(rawValueWidth + arrowChrome, 10)
  const rows: KvRow[] = []

  if (sideBySide) {
    const extra = innerWidth - pointerWidth - rawLabelWidth - (rawValueWidth + arrowChrome)
    const gap =
      kvAlign === 'spread'
        ? Math.max(kvGap, extra)
        : Math.max(kvGap, Math.min(kvMaxGap, extra >= kvGap ? extra : kvGap))
    const valueBudget = Math.max(1, innerWidth - pointerWidth - rawLabelWidth - gap - arrowChrome)
    const alignedValueWidth = Math.min(rawValueWidth, valueBudget)
    const spacer = ' '.repeat(gap)
    const leftBlank = ' '.repeat(leftWidth)
    const rightBlank = ' '.repeat(rightWidth)

    items.forEach((item, index) => {
      const current = index === activeIndex
      const toggle = item.toggle !== false
      const label = padToWidth(item.key, rawLabelWidth)
      const valueText = padToWidth(truncate(item.value, valueBudget), alignedValueWidth)
      if (current) {
        const marker = applyTextRole(theme, kvMarkerRole, '> ')
        const keyPart = applyTextRole(theme, kvActiveKeyRole, label)
        const valPart = applyTextRole(theme, kvActiveValueRole, valueText)
        const leftPart = toggle ? applyTextRole(theme, kvMarkerRole, kvToggleLeft) : leftBlank
        const rightPart = toggle ? applyTextRole(theme, kvMarkerRole, kvToggleRight) : rightBlank
        rows.push({ index, text: `${pad}${marker}${keyPart}${spacer}${leftPart}${valPart}${rightPart}` })
      } else {
        const keyPart = applyTextRole(theme, kvInactiveKeyRole, label)
        const valPart = applyTextRole(theme, kvInactiveValueRole, valueText)
        rows.push({ index, text: `${pad}  ${keyPart}${spacer}${leftBlank}${valPart}${rightBlank}` })
      }
    })
    return rows
  }

  const valueBudget = Math.max(1, innerWidth - 2 - arrowChrome)
  const leftBlank = ' '.repeat(leftWidth)
  items.forEach((item, index) => {
    const current = index === activeIndex
    const toggle = item.toggle !== false
    const labelText = truncate(item.key, Math.max(1, innerWidth - pointerWidth))
    const valueText = truncate(item.value, valueBudget)
    if (current) {
      const marker = applyTextRole(theme, kvMarkerRole, '> ')
      const keyPart = applyTextRole(theme, kvActiveKeyRole, labelText)
      const valPart = applyTextRole(theme, kvActiveValueRole, valueText)
      const leftPart = toggle ? applyTextRole(theme, kvMarkerRole, kvToggleLeft) : leftBlank
      const rightPart = toggle ? applyTextRole(theme, kvMarkerRole, kvToggleRight) : ''
      rows.push({ index, text: `${pad}${marker}${keyPart}` })
      rows.push({ index, text: `${pad}  ${leftPart}${valPart}${rightPart}` })
    } else {
      const keyPart = applyTextRole(theme, kvInactiveKeyRole, labelText)
      const valPart = applyTextRole(theme, kvInactiveValueRole, valueText)
      rows.push({ index, text: `${pad}  ${keyPart}` })
      rows.push({ index, text: `${pad}  ${leftBlank}${valPart}` })
    }
  })
  return rows
}
