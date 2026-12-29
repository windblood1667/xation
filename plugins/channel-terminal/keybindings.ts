import type { Key } from '../../tui/src/index.ts'

export const KEYBINDING_ACTIONS = [
  'cancel',
  'interrupt',
  'none',
  'quit',
  'redraw',
  'transcript',
  'toggle-tools',
  'toggle-tasks',
  'next-card',
  'previous-card',
  'complete',
  'cycle-mode',
] as const

export type KeybindingAction = (typeof KEYBINDING_ACTIONS)[number]

export type ResolvedKeybinding =
  | { readonly type: 'action'; readonly action: KeybindingAction }
  | { readonly type: 'command'; readonly command: string }

const SPECIAL_KEYS: ReadonlySet<string> = new Set([
  'escape',
  'enter',
  'backspace',
  'delete',
  'left',
  'right',
  'up',
  'down',
  'pageup',
  'pagedown',
  'home',
  'end',
  'ctrl-home',
  'ctrl-end',
  'shift-tab',
])

const DEFAULT_ACTIONS: Readonly<Record<string, KeybindingAction>> = {
  escape: 'cancel',
  'ctrl-c': 'cancel',
  'ctrl-d': 'quit',
  'ctrl-l': 'redraw',
  'ctrl-o': 'transcript',
  'ctrl-e': 'toggle-tools',
  'ctrl-t': 'toggle-tasks',
  'ctrl-j': 'next-card',
  'ctrl-k': 'previous-card',
  'ctrl-i': 'complete',
  'shift-tab': 'cycle-mode',
}

export function keyName(key: Key): string | null {
  switch (key.type) {
    case 'escape':
    case 'enter':
    case 'backspace':
    case 'delete':
    case 'left':
    case 'right':
    case 'up':
    case 'down':
    case 'pageup':
    case 'pagedown':
    case 'home':
    case 'end':
    case 'ctrl-home':
    case 'ctrl-end':
    case 'ctrl-c':
    case 'ctrl-d':
    case 'ctrl-l':
    case 'shift-tab':
      return key.type
    case 'ctrl':
      return /^[a-z]$/.test(key.key) ? `ctrl-${key.key}` : null
    default:
      return null
  }
}

export function canonicalBindingKey(name: string): string | null {
  const normalized = name.trim().toLowerCase().replace(/^ctrl\+/, 'ctrl-')
  if (normalized === 'esc') return 'escape'
  if (normalized === 'tab') return 'ctrl-i'
  if (SPECIAL_KEYS.has(normalized) || /^ctrl-[a-z]$/.test(normalized)) return normalized
  return null
}

export function parseBindingValue(value: string): ResolvedKeybinding {
  const trimmed = value.trim()
  const action = KEYBINDING_ACTIONS.find((candidate) => candidate === trimmed)
  if (action !== undefined) return { type: 'action', action }
  return { type: 'command', command: trimmed }
}

export function resolveKeybinding(
  bindings: Readonly<Record<string, string>>,
  key: Key,
): ResolvedKeybinding | null {
  const name = keyName(key)
  if (name === null) return null

  const configured = bindings[name]
  if (configured !== undefined) return parseBindingValue(configured)

  const action = DEFAULT_ACTIONS[name]
  return action === undefined ? null : { type: 'action', action }
}

export function isCancelKey(
  bindings: Readonly<Record<string, string>>,
  key: Key,
): boolean {
  const binding = resolveKeybinding(bindings, key)
  return binding?.type === 'action' && binding.action === 'cancel'
}
