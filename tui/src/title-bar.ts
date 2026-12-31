import type { LayoutStyle, TitleBarState, TitleBarStyle } from './layout.ts'

export const DEFAULT_TITLE_BAR_TEMPLATE = '{icon} {app} · {cwd}'

// Matches the existing timeline and compaction glyphs in render.ts so the
// terminal tab title stays visually consistent with the in-screen UI.
export const DEFAULT_TITLE_BAR_ICONS: Readonly<Record<TitleBarState, string>> = {
  idle: '◇',
  working: '◇',
  waiting: '◆',
  done: '✓',
  error: '×',
}

export const DEFAULT_TITLE_SPINNER_FRAMES: readonly string[] = ['◇', '◇', '◇', '◈', '◆', '◈']

export interface ResolvedTitleBarStyle {
  readonly enabled: boolean
  readonly template: string
  readonly icons: Readonly<Record<TitleBarState, string>>
  readonly spinnerFrames: readonly string[]
}

export interface TitleBarContext {
  readonly state: TitleBarState
  readonly app?: string
  readonly cwd?: string
  readonly model?: string
  readonly frameIndex?: number
}

function stripControls(text: string): string {
  // OSC titles terminate on BEL/ST; stripping C0/DEL prevents escape injection
  // from directory names, model names, or custom theme templates.
  return text.replace(/[\x00-\x1f\x7f]/g, '')
}

export function resolveTitleBarStyle(style?: LayoutStyle): ResolvedTitleBarStyle {
  const raw: TitleBarStyle | undefined = style?.titleBar
  const icons: Record<TitleBarState, string> = {
    idle: raw?.icons?.idle ?? DEFAULT_TITLE_BAR_ICONS.idle,
    working: raw?.icons?.working ?? DEFAULT_TITLE_BAR_ICONS.working,
    waiting: raw?.icons?.waiting ?? DEFAULT_TITLE_BAR_ICONS.waiting,
    done: raw?.icons?.done ?? DEFAULT_TITLE_BAR_ICONS.done,
    error: raw?.icons?.error ?? DEFAULT_TITLE_BAR_ICONS.error,
  }
  const spinnerFrames =
    raw?.spinnerFrames ?? style?.spinnerFrames ?? DEFAULT_TITLE_SPINNER_FRAMES
  return {
    enabled: raw?.enabled ?? true,
    template: raw?.template ?? DEFAULT_TITLE_BAR_TEMPLATE,
    icons,
    spinnerFrames: spinnerFrames.length > 0 ? spinnerFrames : DEFAULT_TITLE_SPINNER_FRAMES,
  }
}

export function titleIconFor(
  state: TitleBarState,
  resolved: ResolvedTitleBarStyle,
  frameIndex = 0,
): string {
  if (state === 'working') {
    const idx = Math.abs(Math.floor(frameIndex)) % resolved.spinnerFrames.length
    return resolved.spinnerFrames[idx] ?? resolved.icons.working
  }
  return resolved.icons[state]
}

export function formatTerminalTitle(
  context: TitleBarContext,
  style?: LayoutStyle,
): string {
  const resolved = resolveTitleBarStyle(style)
  const icon = stripControls(titleIconFor(context.state, resolved, context.frameIndex ?? 0))
  const values: Record<string, string> = {
    icon,
    app: stripControls((context.app ?? style?.bannerTitle ?? 'xation').trim()),
    cwd: stripControls((context.cwd ?? '').trim()),
    model: stripControls((context.model ?? '').trim()),
    status: context.state,
  }
  const filled = stripControls(
    resolved.template.replace(/\{([a-zA-Z]+)\}/g, (match, key: string) =>
      Object.prototype.hasOwnProperty.call(values, key) ? (values[key] ?? '') : match,
    ),
  )
  // Collapse empty segments so missing cwd/model never leaves dangling separators.
  return filled
    .replace(/\s*·\s*·\s*/g, ' · ')
    .replace(/\s*·\s*$/g, '')
    .replace(/^\s*·\s*/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

export function encodeTerminalTitle(title: string): string {
  return `\x1b]2;${stripControls(title)}\x07`
}

export function resetTerminalTitle(): string {
  return '\x1b]2;\x07'
}
