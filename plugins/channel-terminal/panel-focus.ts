import type { Key } from '../../tui/src/index.ts'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'

export type PanelFocus = 'tabs' | 'search' | 'content'

export interface PanelKeyState {
  readonly focus: PanelFocus
  readonly index: number
  readonly count: number
  readonly scroll: number
  readonly maxScroll: number
  readonly hasSearch: boolean
}

export type PanelKeyAction =
  | { readonly type: 'none' }
  | { readonly type: 'close' }
  | { readonly type: 'focus'; readonly focus: PanelFocus }
  | { readonly type: 'index'; readonly index: number }
  | { readonly type: 'scroll'; readonly scroll: number }
  | { readonly type: 'refresh' }

function clampScroll(value: number, max: number): number {
  return Math.max(0, Math.min(value, Math.max(0, max)))
}

export function stepFocus<Focus extends PanelFocus>(
  order: readonly Focus[],
  current: Focus,
  direction: 'up' | 'down',
): Focus {
  const index = order.indexOf(current)
  if (index < 0) return current
  const next = index + (direction === 'down' ? 1 : -1)
  return order[Math.max(0, Math.min(order.length - 1, next))] ?? current
}

export function filterPanelLines(
  lines: readonly string[],
  query: string,
  language: TuiLanguage = 'en',
): string[] {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) return [...lines]
  const matched = lines.filter((line) => line.toLowerCase().includes(needle))
  return matched.length > 0 ? matched : [terminalCopy(language).panel.noMatches]
}

export function panelKeyAction(state: PanelKeyState, key: Key): PanelKeyAction {
  if (key.type === 'escape') return { type: 'close' }

  const count = Math.max(1, state.count)

  if (key.type === 'wheel') {
    if (state.focus !== 'content') return { type: 'none' }
    const delta = key.direction === 'up' ? -3 : 3
    return { type: 'scroll', scroll: clampScroll(state.scroll + delta, state.maxScroll) }
  }

  if (state.focus === 'tabs') {
    if (key.type === 'left') {
      return { type: 'index', index: (state.index + count - 1) % count }
    }
    if (key.type === 'right') {
      return { type: 'index', index: (state.index + 1) % count }
    }
    if (key.type === 'down') {
      return { type: 'focus', focus: state.hasSearch ? 'search' : 'content' }
    }
    if (key.type === 'enter' || key.type === 'shift-tab') {
      return { type: 'focus', focus: 'content' }
    }
    return { type: 'none' }
  }

  if (state.focus === 'search') {
    if (key.type === 'up') return { type: 'focus', focus: 'tabs' }
    if (key.type === 'down' || key.type === 'enter') {
      return { type: 'focus', focus: 'content' }
    }
    return { type: 'none' }
  }

  if (key.type === 'shift-tab') return { type: 'focus', focus: 'tabs' }
  if (key.type === 'up') {
    return state.scroll === 0
      ? { type: 'focus', focus: state.hasSearch ? 'search' : 'tabs' }
      : { type: 'scroll', scroll: clampScroll(state.scroll - 1, state.maxScroll) }
  }
  if (key.type === 'down') {
    return { type: 'scroll', scroll: clampScroll(state.scroll + 1, state.maxScroll) }
  }
  if (key.type === 'pageup') {
    return { type: 'scroll', scroll: clampScroll(state.scroll - 5, state.maxScroll) }
  }
  if (key.type === 'pagedown') {
    return { type: 'scroll', scroll: clampScroll(state.scroll + 5, state.maxScroll) }
  }
  if (key.type === 'enter') return { type: 'refresh' }
  return { type: 'none' }
}
