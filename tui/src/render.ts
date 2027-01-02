import { blockBehaviorOf } from './store.ts'
import type { ViewMessage, ViewSetup, ViewState } from './store.ts'
import type { RendererOptions, Theme } from './theme.ts'
import { createTheme, DEFAULT_LAYOUT } from './theme.ts'
import type { LayoutOptions } from './theme.ts'
import type { BlockStyle, ComposerStyle, LayoutBox, LayoutLineStyle, LayoutNode, LayoutResult, LayoutStyle, LayoutTheme, TextOverflowMode } from './layout.ts'
import { computeLayout, layoutHasComponent, layoutNaturalHeight, renderLayoutTemplate } from './layout.ts'
import { DEFAULT_THEME_LAYOUT } from './default-theme.ts'
import { formatDuration, formatTokens, paintMetricText } from './format.ts'
import { renderMarkdown } from './markdown.ts'
import { commandSuggestions, isKnownCommand } from './commands.ts'
import { copyFor } from './copy.ts'
import { animateScan } from './animation.ts'
import { clampSelect, selectRows } from './select.ts'
import { applyTextRole, formatKvRows, resolveKvStyle } from './kv.ts'
import { TextSelection } from './text-selection.ts'
import { fitLines, padToWidth, stripAnsi, textWidth, truncate, wrap, wrapCells } from './wrap.ts'

export interface Terminal {
  write(text: string): void
  readonly columns: number
  readonly rows: number
}

export interface ListHit {
  readonly area: 'modal' | 'setup' | 'suggestion' | 'ask'
  readonly index: number
}

export type ScrollbarTarget = 'content' | 'modal'

export type ScrollbarHit =
  | {
      readonly kind: 'thumb'
      readonly target: ScrollbarTarget
      readonly grabOffset: number
    }
  | {
      readonly kind: 'track'
      readonly target: ScrollbarTarget
      readonly scroll: number
    }

export interface Renderer {
  render(state: ViewState): void
  redraw(): void
  scrollToBottom(): void
  update(options: Pick<RendererOptions, 'colors' | 'layout' | 'themeLayout'>): void
  setVariables(variables: Readonly<Record<string, string>>): void
  setComponents(components: readonly UiComponentView[]): void
  hover(x: number, y: number): void
  clearHover(): void
  beginSelection(column: number, row: number): boolean
  dragSelection(column: number, row: number): void
  endSelection(column: number, row: number): 'click' | 'selected' | 'none'
  selectedText(): string
  selectionCopied(): void
  notify(text: string, area: 'tree' | 'input' | 'status'): void
  clearSelection(): void
  hit(x: number, y: number): 'mode' | 'model' | 'effort' | 'bottom' | null
  hitLink(x: number, y: number): string | null
  hitCard(x: number, y: number): string | null
  hitList(x: number, y: number): ListHit | null
  hitCell(x: number, y: number): number | null
  hitTab(x: number, y: number): number | null
  hitSearch(x: number, y: number): boolean
  hitAction(x: number, y: number): boolean
  hitScrollbar(x: number, y: number): ScrollbarHit | null
  hitComponent(x: number, y: number): UiComponentHit | null
  hitVoice(x: number, y: number): boolean
  dragScrollbar(target: ScrollbarTarget, y: number, grabOffset: number): number | null
  moveInputCursor(state: ViewState, direction: 'up' | 'down'): number | null
  scrollLimit(): number
  close(): void
}

export interface UiComponentView {
  readonly id: string
  readonly title: string
  readonly body: string
  readonly height?: number
  readonly actions?: readonly {
    readonly id: string
    readonly label: string
  }[]
}

export interface UiComponentHit {
  readonly componentId: string
  readonly actionId: string
}

interface ScrollbarSpan {
  readonly target: ScrollbarTarget
  readonly column?: number
  readonly row: number
  readonly height: number
  readonly total: number
  readonly offset: number
}

interface ScrollbarMetrics {
  readonly thumb: number
  readonly maxOffset: number
  readonly travel: number
  readonly thumbStart: number
}

const ENTER_FULLSCREEN = '\x1b[?1049h\x1b[?2004h\x1b[?25l'
const LEAVE_FULLSCREEN = '\x1b[?25h\x1b[?2004l\x1b[?1049l'
const WRAP_OFF = '\x1b[?7l'
const WRAP_ON = '\x1b[?7h'
const MOUSE_ON = '\x1b[?1003h\x1b[?1006h'
const MOUSE_OFF = '\x1b[?1006l\x1b[?1003l'
const PREFIX_WIDTH = 2
const INTERRUPTED_ICON = '■'

function paintModalLines(
  modal: { readonly selected?: number; readonly dangerLines?: readonly number[] },
  line: string,
  index: number,
  theme: Theme,
  width: number,
  overflow: TextOverflowMode,
  hovered = false,
  actionHovered = false,
): string[] {
  if (actionHovered) {
    const contentWidth = Math.max(1, width - 3)
    const visible = fitLines(stripAnsi(line).trimStart(), Math.max(1, contentWidth - 4), overflow)
    return visible.map((part, i) => `  ${theme.selection(theme.bold(`${i === 0 ? '▸ ' : '  '}${part}`))}`)
  }

  // selectRows 已经补齐宽度并上好底色，这里只加两格缩进，避免双重处理。
  if (line.includes('\x1b')) return [`  ${line}`]

  const chosen = modal.selected === index || hovered
  const contentWidth = Math.max(1, width - 3)
  const parts = fitLines(line, Math.max(1, contentWidth - 2), overflow)
  const danger = modal.dangerLines?.includes(index) === true

  return parts.map((part, partIndex) => {
    const visible = 2 + textWidth(part)
    const padding = ' '.repeat(Math.max(0, contentWidth - visible))
    const prefix = partIndex === 0 && chosen ? theme.accent('> ') : '  '
    const text = `${prefix}${part}${padding}`
    if (danger) {
      return `  ${modal.selected === index ? theme.selection(theme.bold(theme.red(text))) : theme.red(text)}`
    }
    if (modal.selected === index) return `  ${theme.selection(theme.bold(text))}`
    return hovered ? `  ${theme.hover(theme.bold(text))}` : `  ${text}`
  })
}

function paintBand(text: string, width: number, theme: Theme, focused: boolean): string {
  const visible = textWidth(stripAnsi(text))
  const padding = ' '.repeat(Math.max(0, width - 1 - visible))
  return (focused ? theme.selection : theme.surface)(`${text}${padding}`)
}

function blockStyleOf(style: LayoutStyle | undefined, kind: string): BlockStyle | undefined {
  return style?.blocks?.[kind]
}

function paintBlockPrefix(color: LayoutLineStyle, theme: Theme, text: string): string {
  if (color === 'accent') return theme.accent(text)
  if (color === 'muted') return theme.muted(text)
  if (color === 'faint') return theme.faint(text)
  if (color === 'surface') return theme.surface(text)
  if (color === 'green') return theme.green(text)
  if (color === 'red') return theme.red(text)
  return text
}

function blockPrefix(message: ViewMessage, theme: Theme, style?: LayoutStyle): string {
  const override = blockStyleOf(style, message.kind)
  if (override?.prefix !== undefined) {
    const color = override.color
    if (color !== undefined) return paintBlockPrefix(color, theme, override.prefix)
    switch (message.kind) {
      case 'user':
        return theme.cyan(override.prefix)
      case 'assistant':
      case 'worked':
      case 'interrupted':
        return theme.accent(override.prefix)
      case 'tool':
        return theme.magenta(override.prefix)
      case 'agent':
        return theme.cyan(override.prefix)
      default:
        return theme.faint(override.prefix)
    }
  }
  const paintOverride = (text: string): string =>
    override?.color !== undefined ? paintBlockPrefix(override.color, theme, text) : text
  switch (message.kind) {
    case 'user': {
      const text = style?.userPrefix ?? '> '
      return override?.color !== undefined ? paintOverride(text) : theme.cyan(text)
    }
    case 'assistant': {
      const text = style?.assistantPrefix ?? '· '
      return override?.color !== undefined ? paintOverride(text) : theme.accent(text)
    }
    case 'thinking':
      return override?.color !== undefined ? paintOverride('│ ') : theme.faint('│ ')
    case 'tool':
      return override?.color !== undefined ? paintOverride('│ ') : theme.magenta('│ ')
    case 'agent':
      return override?.color !== undefined ? paintOverride('◇ ') : theme.cyan('◇ ')
    case 'worked': {
      if (style?.workedPrefix !== undefined) {
        return override?.color !== undefined
          ? paintOverride(style.workedPrefix)
          : theme.accent(style.workedPrefix)
      }
      return override?.color !== undefined
        ? paintOverride('└ ◆ ')
        : `${theme.faint('└ ')}${theme.accent('◆ ')}`
    }
    case 'interrupted':
      return override?.color !== undefined
        ? paintOverride(`└ ${INTERRUPTED_ICON} `)
        : `${theme.faint('└ ')}${theme.accent(`${INTERRUPTED_ICON} `)}`
    case 'system':
      if (override?.color !== undefined) {
        const glyph = message.tone === 'error' ? '! ' : message.tone === 'success' ? '✓ ' : '· '
        return paintOverride(glyph)
      }
      if (message.tone === 'error') return theme.red('! ')
      if (message.tone === 'success') return theme.green('✓ ')
      return theme.faint('· ')
    default:
      return override?.color !== undefined ? paintOverride('· ') : theme.faint('· ')
  }
}

function modeColor(theme: Theme, mode: string): string {
  switch (mode) {
    case 'acceptEdits':
      return theme.purple(mode)
    case 'plan':
      return theme.blue(mode)
    case 'auto':
      return theme.accent(mode)
    default:
      return theme.muted(mode)
  }
}

function tintCommand(theme: Theme, text: string): string {
  const match = /^(\/[A-Za-z]+)(?=$|\s)/.exec(text)
  if (match === null) return text
  const token = match[1] ?? ''
  if (!isKnownCommand(token)) return text
  return `${theme.accent(token)}${text.slice(token.length)}`
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function fillFormat(template: string, values: Record<string, string>): string {
  return template.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (whole, key: string) => values[key] ?? whole)
}

function paintWorking(text: string, frame: number, theme: Theme): string {
  if (!theme.enabled) return text
  // 流光只扫状态标签；括号内的计时与 token 计数保持静止。
  const split = text.search(/\s+\(/)
  const label = split > 0 ? text.slice(0, split) : text
  const metrics = split > 0 ? text.slice(split) : ''
  const painted = animateScan(label, frame, {
    base: theme.accent,
    highlight: (value) => theme.bold(theme.highlight(value)),
    band: 3,
  })
  return `${painted}${metrics.length > 0 ? theme.accent(metrics) : ''}`
}

interface LinkHit {
  readonly row: number
  readonly start: number
  readonly end: number
  readonly url: string
}

function linksInLine(line: string, row: number): LinkHit[] {
  const hits: LinkHit[] = []
  const pattern = /\x1b\]8;;([^\x07]*)\x07([\s\S]*?)\x1b\]8;;\x07/g

  for (const match of line.matchAll(pattern)) {
    const url = match[1] ?? ''
    const label = stripAnsi(match[2] ?? '')
    const start = textWidth(stripAnsi(line.slice(0, match.index ?? 0)))
    hits.push({ row, start, end: start + textWidth(label), url })
  }

  return hits
}

export const MIN_USABLE_ROWS = 10
export const MIN_TRANSCRIPT_ROWS = 1

export function createRenderer(
  terminal: Terminal,
  options: RendererOptions = {},
): Renderer {
  let theme = createTheme(options.color ?? true, options.colors)
  let layout: LayoutOptions = { ...DEFAULT_LAYOUT, ...options.layout }
  let themeLayout: LayoutTheme = options.themeLayout ?? DEFAULT_THEME_LAYOUT
  let contributionVariables: Readonly<Record<string, string>> = {}
  let contributionComponents: ReadonlyMap<string, UiComponentView> = new Map()
  let componentHits: Array<{
    readonly row: number
    readonly start: number
    readonly end: number
    readonly componentId: string
    readonly actionId: string
  }> = []
  const fullRepaint = options.fullRepaint ?? process.platform === 'win32'

  let mode: ViewState['mode'] | null = null
  let lastState: ViewState | null = null
  let previousFrame: string[] = []
  let maxWheelScroll = 0
  let transcriptCache: { messages: readonly ViewMessage[]; width: number; body: string[]; insets: number[] } | null = null
  let timeline: {
    messages: readonly ViewMessage[]
    width: number
    editorial: boolean
    focus: number
    hover: string | null
    expand: boolean
    expanded: readonly string[]
    body: string[]
    insets: number[]
    spans: Array<{ id: string; start: number; end: number }>
    ends: Array<{ lines: number; spans: number; treeOpen: boolean }>
  } | null = null
  let baseFrame: string[] = []
  let selection: TextSelection | null = null
  let selectionInsets: number[] = []
  let contentColumns: { readonly left: number; readonly right: number } | null = null
  let noticeTimer: ReturnType<typeof setTimeout> | null = null
  let notice: { text: string; area: 'tree' | 'input' | 'status' | number } | null = null
  let noticePlaced = false
  let inputRow = 0
  let inputInset = 0
  let inputText = ''
  let composerInputGeometry: { readonly width: number; readonly prompt: string } | null = null
  let frameWidth = 0
  let frameHeight = 0
  let cursorHidden = false
  let mouseOn = false
  let classicLiveHeight = 0
  let classicShownHistory: string[] = []
  let classicCovered: string[][] = []
  let classicLedger: string[] = []
  let classicCommittedCount = 0
  let classicCommittedIds: string[] = []
  let classicCommittedLines: string[] = []
  let classicLastLive: string[] = []
  let classicPrelude: string[] = []
  let classicPreludeLocked = false
  let classicPreludeStale = false
  let classicHadMessages = false
  let classicNeedsClear = false
  let classicFullReset = false
  let classicScrollRequested = false
  let classicColumns = 0
  let classicRows = 0
  let classicChromeSource: LayoutTheme | null = null
  let classicChromeWidth = 0
  let classicChromeCache: LayoutTheme | null = null
  let statusHits: {
    readonly row: number
    readonly mode: { start: number; end: number }
    readonly model: { start: number; end: number } | null
    readonly effort: { start: number; end: number } | null
  } = { row: 0, mode: { start: 0, end: 0 }, model: null, effort: null }
  let linkHits: LinkHit[] = []
  let cardHits: Array<{ readonly id: string; readonly start: number; readonly end: number }> = []
  let listHits: Array<{ readonly area: ListHit['area']; readonly index: number; readonly row: number }> = []
  let modalSelectSpans: Array<{ readonly index: number; readonly start: number; readonly end: number }> = []
  let cellHits: Array<{
    readonly index: number
    readonly start: number
    readonly end: number
    readonly row: number
  }> = []
  let tabHits: Array<{ readonly index: number; readonly start: number; readonly end: number; readonly row: number }> = []
  let voiceHit: { readonly row: number; readonly start: number; readonly end: number } | null = null
  let searchRow = 0
  let bottomRow = 0
  let actionRow = 0
  let scrollbarSpans: ScrollbarSpan[] = []
  let scrollbarRows: number[] = []
  let lastScrollAt = 0
  let scrollbarTimer: ReturnType<typeof setTimeout> | null = null
  let hoverKey: string | null = null
  let faultFrame = -1
  let faultRemaining = 0
  let faultBright = false
  let faultSeed = 0x9e3779b9

  function nextFaultDuration(): number {
    faultSeed ^= faultSeed << 13
    faultSeed ^= faultSeed >>> 17
    faultSeed ^= faultSeed << 5
    faultSeed >>>= 0
    return 1 + ((faultSeed >>> 29) & 3)
  }

  function contextFaultBright(frame: number): boolean {
    const target = Math.max(0, Math.trunc(frame))
    if (target < faultFrame) {
      faultFrame = -1
      faultRemaining = 0
      faultBright = false
      faultSeed = 0x9e3779b9
    }
    while (faultFrame < target) {
      faultFrame += 1
      if (faultRemaining <= 0) {
        faultBright = !faultBright
        faultRemaining = nextFaultDuration()
      }
      faultRemaining -= 1
    }
    return faultBright
  }

  function hoverIndex(area: string): number | undefined {
    if (hoverKey === null || !hoverKey.startsWith(`${area}:`)) return undefined
    const value = Number(hoverKey.slice(area.length + 1))
    return Number.isFinite(value) ? value : undefined
  }

  function hoveredCard(id: string): boolean {
    return hoverKey === `card:${id}`
  }

  function paintHoveredLink(line: string): string {
    if (hoverKey === null || !hoverKey.startsWith('link:')) return line
    const target = hoverKey.slice('link:'.length)
    return line.replace(
      /\x1b\]8;;([^\x07]*)\x07([\s\S]*?)\x1b\]8;;\x07/g,
      (whole, url: string, label: string) =>
        url === target ? `\x1b]8;;${url}\x07${theme.bold(label)}\x1b]8;;\x07` : whole,
    )
  }

  function compactionLine(state: ViewState, width: number): string {
    const status = state.compaction
    if (status === null) return ''
    const labels = copyFor(layout.language).timeline
    const message = status.text?.trim().replace(/[\r\n]+/g, ' ')
    const room = Math.max(1, width - 2)
    const overflow: TextOverflowMode = themeLayout.style?.textOverflow ?? 'wrap'
    switch (status.phase) {
      case 'running': {
        const frame = ['◌', '◔', '◑', '◕'][state.animationFrame % 4] ?? '◌'
        return fitLines(labels.compacting, room, overflow, `${frame} `).map((l) => theme.accent(l)).join('\n')
      }
      case 'done': return fitLines(message || labels.compacted, room, overflow, '✓ ').map((l) => theme.green(l)).join('\n')
      case 'failed': return fitLines(message || labels.compactionFailed, room, overflow, '⚠ ').map((l) => theme.yellow(l)).join('\n')
      case 'interrupted': return fitLines(message || labels.compactionInterrupted, room, overflow, '■ ').map((l) => theme.muted(l)).join('\n')
    }
  }

  function taskLines(state: ViewState, width: number): string[] {
    if (state.tasks.length === 0) return []
    const total = state.tasks.length
    const done = state.tasks.filter((t) => t.status === 'done' || t.status === 'skipped').length
    const pct = Math.round((done / total) * 100)
    const current = state.tasks.find((t) => t.status === 'in_progress')
    const isZh = layout.language === 'zh-CN'
    const label = isZh ? '任务' : 'Tasks'
    const hint = state.expandTasks
      ? isZh ? '[Ctrl+T 收起]' : '[Ctrl+T hide]'
      : isZh ? '[Ctrl+T 展开]' : '[Ctrl+T expand]'
    const summaryBase = current
      ? `${label} ${done}/${total} (${pct}%) · ▸ ${current.title}  ${hint}`
      : `${done === total ? '✓ ' : ''}${label} ${done}/${total} (${pct}%)  ${hint}`
    const room = Math.max(4, width)
    const overflow: TextOverflowMode = themeLayout.style?.textOverflow ?? 'wrap'
    const headers = fitLines(summaryBase, room, overflow).map((line) => theme.muted(line))
    if (!state.expandTasks) return headers
    const rows: string[] = []
    for (const task of state.tasks) {
      const iconChar =
        task.status === 'done'
          ? '✓'
          : task.status === 'in_progress'
            ? '▸'
            : task.status === 'failed'
              ? '×'
              : task.status === 'skipped'
                ? '–'
                : '○'
      const icon =
        task.status === 'done'
          ? theme.green(iconChar)
          : task.status === 'in_progress'
            ? theme.accent(iconChar)
            : task.status === 'failed'
              ? theme.yellow(iconChar)
              : theme.faint(iconChar)
      const wrapped = fitLines(task.title, Math.max(4, room), overflow, `  ${iconChar} `)
      wrapped.forEach((line, index) => {
        if (index === 0) {
          rows.push(`  ${icon} ${line.slice(4)}`)
        } else {
          rows.push(line)
        }
      })
    }
    return [...headers, ...rows]
  }

  interface ComposerInputVisual {
    readonly start: number
    readonly end: number
    readonly value: string
    readonly width: number
  }

  interface ComposerInputLayout {
    readonly display: string
    readonly cursor: number
    readonly lines: readonly ComposerInputVisual[]
    readonly activeLine: number
    readonly visible: readonly ComposerInputVisual[]
    readonly prompt: string
    readonly promptWidth: number
    readonly tokenLength: number
    readonly scrollbar: boolean
    readonly thumbStart: number
    readonly thumbSize: number
  }

  const MAX_COMPOSER_INPUT_LINES = 8

  function normalizeComposerInput(input: string, cursor: number): { text: string; cursor: number } {
    let text = ''
    let nextCursor = 0
    for (let index = 0; index < input.length; index += 1) {
      const character = input[index] ?? ''
      if (character === '\r' && input[index + 1] === '\n') continue
      if (index < cursor) nextCursor += 1
      text += character === '\n' || character === '\r' ? '↵' : character
    }
    if (cursor >= input.length) nextCursor = text.length
    return { text, cursor: clamp(nextCursor, 0, text.length) }
  }

  function wrapComposerInput(text: string, capacity: number): ComposerInputVisual[] {
    const lines: ComposerInputVisual[] = []
    let start = 0
    let value = ''
    let used = 0
    let index = 0
    for (const glyph of text) {
      const glyphWidth = textWidth(glyph)
      if (used > 0 && used + glyphWidth > capacity) {
        lines.push({ start, end: index, value, width: used })
        start = index
        value = ''
        used = 0
      }
      value += glyph
      used += glyphWidth
      index += glyph.length
    }
    lines.push({ start, end: index, value, width: used })
    return lines
  }

  function layoutComposerInput(
    state: ViewState,
    width: number,
    prompt: string,
  ): ComposerInputLayout {
    const normalized = normalizeComposerInput(state.input, state.cursor)
    const promptWidth = textWidth(stripAnsi(prompt))
    const baseCapacity = Math.max(1, width - promptWidth - 1)
    let lines = wrapComposerInput(normalized.text, baseCapacity)
    const scrollbar = lines.length > MAX_COMPOSER_INPUT_LINES && width - promptWidth > 2
    if (scrollbar) {
      lines = wrapComposerInput(normalized.text, Math.max(1, width - promptWidth - 2))
    }
    let activeLine = lines.findIndex(
      (line) => normalized.cursor >= line.start && normalized.cursor < line.end,
    )
    if (activeLine < 0) activeLine = lines.length - 1
    const first =
      lines.length > MAX_COMPOSER_INPUT_LINES
        ? Math.max(0, Math.min(activeLine - MAX_COMPOSER_INPUT_LINES + 1, lines.length - MAX_COMPOSER_INPUT_LINES))
        : 0
    const visible = lines.slice(first, first + MAX_COMPOSER_INPUT_LINES)
    const track = visible.length
    const total = lines.length
    let thumbStart = 0
    let thumbSize = 0
    if (scrollbar && track > 0) {
      thumbSize = Math.max(1, Math.min(track, Math.round((track * track) / Math.max(1, total))))
      const maxOffset = Math.max(1, total - track)
      const travel = Math.max(0, track - thumbSize)
      thumbStart = clamp(Math.round((first / maxOffset) * travel), 0, travel)
    }
    const command = /^(\/[A-Za-z]+)(?=$|\s|↵)/.exec(normalized.text)
    const tokenLength =
      command !== null && isKnownCommand(command[1] ?? '') ? (command[1]?.length ?? 0) : 0
    return {
      display: normalized.text,
      cursor: normalized.cursor,
      lines,
      activeLine,
      visible,
      prompt,
      promptWidth,
      tokenLength,
      scrollbar,
      thumbStart,
      thumbSize,
    }
  }

  function paintComposerSegment(segment: string, absoluteStart: number, tokenLength: number): string {
    if (tokenLength === 0) return segment
    const absoluteEnd = absoluteStart + segment.length
    if (absoluteEnd <= tokenLength) return theme.accent(segment)
    if (absoluteStart >= tokenLength) return segment
    const split = tokenLength - absoluteStart
    return `${theme.accent(segment.slice(0, split))}${segment.slice(split)}`
  }

  function inputLines(
    state: ViewState,
    width: number,
    cursorVisible = true,
    promptOverride?: string,
  ): string[] {
    const prompt = promptOverride ?? layout.prompt
    const layoutInput = layoutComposerInput(state, width, prompt)
    inputText = layoutInput.visible[0]?.value ?? ''
    const output: string[] = []
    const lineWidthBudget = Math.max(0, width - (layoutInput.scrollbar ? 1 : 0))
    layoutInput.visible.forEach((line, visibleIndex) => {
      const lineIndex = layoutInput.lines.indexOf(line)
      const hasCursor = cursorVisible && lineIndex === layoutInput.activeLine
      const localCursor = clamp(layoutInput.cursor - line.start, 0, line.value.length)
      let content: string
      if (!cursorVisible) {
        content = theme.dim(line.value)
      } else if (hasCursor) {
        const before = line.value.slice(0, localCursor)
        const at = line.value.slice(localCursor, localCursor + 1) || ' '
        const after = line.value.slice(localCursor + 1)
        content =
          paintComposerSegment(before, line.start, layoutInput.tokenLength) +
          theme.reversed(at) +
          paintComposerSegment(after, line.start + localCursor + 1, layoutInput.tokenLength)
      } else {
        content = paintComposerSegment(line.value, line.start, layoutInput.tokenLength)
      }
      const prefix =
        lineIndex === 0 ? theme.accent(prompt) : ' '.repeat(layoutInput.promptWidth)
      const cursorBlank = hasCursor && localCursor >= line.value.length
      const visibleWidth = layoutInput.promptWidth + line.width + (cursorBlank ? 1 : 0)
      const padding = Math.max(0, lineWidthBudget - visibleWidth)
      let scrollCell = ''
      if (layoutInput.scrollbar) {
        const isThumb =
          visibleIndex >= layoutInput.thumbStart &&
          visibleIndex < layoutInput.thumbStart + layoutInput.thumbSize
        scrollCell = isThumb ? theme.muted('█') : theme.faint('│')
      }
      output.push(`${prefix}${content}${' '.repeat(padding)}${scrollCell}`)
    })
    return output
  }

  function displayIndexToInputIndex(input: string, displayIndex: number): number {
    let display = 0
    for (let index = 0; index < input.length; index += 1) {
      const character = input.charCodeAt(index)
      if (character === 13 && input.charCodeAt(index + 1) === 10) continue
      if (display === displayIndex) return index
      display += 1
    }
    return input.length
  }

  function moveComposerInputCursor(state: ViewState, direction: 'up' | 'down'): number | null {
    if (composerInputGeometry === null) return null
    const layoutInput = layoutComposerInput(
      state,
      composerInputGeometry.width,
      composerInputGeometry.prompt,
    )
    if (layoutInput.lines.length <= 1) return null
    const current = layoutInput.lines[layoutInput.activeLine]
    const target = layoutInput.lines[layoutInput.activeLine + (direction === 'up' ? -1 : 1)]
    if (current === undefined || target === undefined) return null
    const localCursor = clamp(layoutInput.cursor - current.start, 0, current.value.length)
    const column = textWidth(current.value.slice(0, localCursor))
    let localIndex = 0
    let used = 0
    for (const glyph of target.value) {
      const glyphWidth = textWidth(glyph)
      if (used + glyphWidth > column) break
      used += glyphWidth
      localIndex += glyph.length
    }
    return displayIndexToInputIndex(state.input, target.start + localIndex)
  }

  function welcome(state: ViewState, width: number): string[] {
    const copy = copyFor(layout.language)
    if (layout.language === 'en') {
      return [
        theme.bold(`  ${copy.workspace}`),
        `  ${state.cwd || '.'}`,
        '',
        `  ${state.status.model || copy.welcome.noModel} · ${state.plugins.length} ${copy.welcome.pluginsLabel}`,
        '',
        theme.faint(`  ${copy.welcome.hint}`),
      ]
    }
    const model = state.status.model || copy.welcome.noModel
    const meta =
      `${modeColor(theme, state.status.mode)} ${theme.faint('·')} ` +
      `${theme.faint(`${copy.welcome.modelLabel} ${model}`)} ${theme.faint('·')} ${theme.faint(`${state.plugins.length} ${copy.welcome.pluginsLabel}`)}`

    return [
      `  ${theme.bold('xation')}`,
      `  ${meta}`,
      `  ${theme.faint(state.cwd || '.')}`,
      '',
      `  ${theme.faint(copy.welcome.hint)}`,
    ]
  }

  function paintContextStatus(state: ViewState, text: string): string {
    if (state.contextPct === null || state.contextPct < state.contextDangerAt) {
      return theme.accent(text)
    }
    if (!theme.enabled) return text
    return contextFaultBright(state.animationFrame)
      ? theme.bold(theme.splash(text))
      : theme.dim(theme.accent(text))
  }

  function buildStatus(
    state: ViewState,
    width: number,
  ): {
    line: string
    mode: { start: number; end: number }
    model: { start: number; end: number } | null
    effort: { start: number; end: number } | null
  } {
    const statusLine = layout.statusLine
    const showMode = statusLine.showMode
    const sep = statusLine.separator
    const sepWidth = textWidth(sep)
    const modeText = state.status.mode
    const paintedMode = modeColor(theme, modeText)
    const statusHover = state.modal === null && state.ask === null ? hoverKey : null
    const left = showMode
      ? ` ${statusHover === 'mode' ? theme.bold(paintedMode) : paintedMode}`
      : ' '
    const leftWidth = showMode ? 1 + textWidth(modeText) : 1

    type StatusItem = {
      key: 'cwd' | 'context' | 'effort' | 'tokens' | 'model'
      text: string
      width: number
    }
    const available = new Map<StatusItem['key'], StatusItem>()

    if (state.cwd.length > 0) {
      available.set('cwd', {
        key: 'cwd',
        text: theme.accent(state.cwd),
        width: textWidth(state.cwd),
      })
    }

    if (state.contextPct !== null) {
      const label = state.contextPct < 1 ? '<1' : String(state.contextPct)
      const text = `ctx ${label}%`
      available.set('context', {
        key: 'context',
        text: paintContextStatus(state, text),
        width: textWidth(text),
      })
    }

    const effortLabel = state.effort ?? 'off'
    const animatedEffort =
      state.effort === 'high' || state.effort === 'xhigh' || state.effort === 'max'
    const paintedEffort =
      animatedEffort && theme.enabled
        ? animateScan(effortLabel, state.animationFrame, {
            base: theme.accent,
            highlight: (value) => theme.bold(theme.splash(value)),
          })
        : theme.accent(effortLabel)
    available.set('effort', {
      key: 'effort',
      text: statusHover === 'effort' ? theme.bold(paintedEffort) : paintedEffort,
      width: textWidth(effortLabel),
    })

    if (state.sessionTokens > 0) {
      const text = `${formatTokens(state.sessionTokens)} tok`
      available.set('tokens', { key: 'tokens', text: theme.accent(text), width: textWidth(text) })
    }

    if (state.status.model.length > 0) {
      const label = truncate(state.status.model, 24)
      const painted = theme.cyan(label)
      available.set('model', {
        key: 'model',
        text: statusHover === 'model' ? theme.bold(painted) : painted,
        width: textWidth(label),
      })
    }

    const configured: StatusItem[] = []
    const seen = new Set<StatusItem['key']>()
    for (const key of statusLine.items) {
      if (seen.has(key)) continue
      seen.add(key)
      const item = available.get(key)
      if (item !== undefined) configured.push(item)
    }

    const required = configured.filter((item) => item.key !== 'cwd')
    const optional = configured.filter((item) => item.key === 'cwd')

    const included = new Set<StatusItem['key']>()
    let rightWidth = 0
    let requiredFullyIncluded = true

    for (const item of required) {
      const extra = (included.size === 0 ? 0 : sepWidth) + item.width
      if (leftWidth + rightWidth + extra + 1 > width) {
        requiredFullyIncluded = false
        break
      }
      included.add(item.key)
      rightWidth += extra
    }

    if (requiredFullyIncluded) {
      for (const item of optional) {
        const extra = (included.size === 0 ? 0 : sepWidth) + item.width
        if (leftWidth + rightWidth + extra + 1 > width) continue
        included.add(item.key)
        rightWidth += extra
      }
    }

    // 保留用户配置的顺序；空间不足时仍优先跳过 cwd。
    const ordered = configured.filter((item) => included.has(item.key))
    const gap = Math.max(1, width - leftWidth - rightWidth)
    let right = ''
    ordered.forEach((item, index) => {
      if (index > 0) right += sep
      right += item.text
    })

    let cursor = leftWidth + gap
    let model: { start: number; end: number } | null = null
    let effort: { start: number; end: number } | null = null
    ordered.forEach((item, index) => {
      if (index > 0) cursor += sepWidth
      if (item.key === 'model') model = { start: cursor, end: cursor + item.width }
      if (item.key === 'effort') effort = { start: cursor, end: cursor + item.width }
      cursor += item.width
    })

    return {
      line: theme.surface(`${left}${' '.repeat(gap)}${right}`),
      mode: showMode ? { start: 1, end: 1 + textWidth(modeText) } : { start: 0, end: 0 },
      model,
      effort,
    }
  }

  function shortcutLine(state: ViewState, width: number): string {
    const copy = copyFor(layout.language)
    if (state.ask !== null && hoverKey === 'action') {
      return ` ${theme.selection(theme.bold(truncate(`▸ ${copy.shortcuts.ask}`, width - 1)))}`
    }
    if (state.modal !== null && layout.language === 'en') return ''
    if (layout.language === 'en') {
      const hint = state.ask
        ? copy.shortcuts.ask
        : state.busy || state.compaction?.phase === 'running'
          ? copy.shortcuts.busy
          : state.input.startsWith('/')
            ? copy.shortcuts.command
            : copy.shortcuts.normal
      return theme.faint(truncate(` ${hint}`, width))
    }
    if (state.ask !== null) {
      return ` ${theme.dim(copy.shortcuts.ask)}`
    }

    const commandList = state.input.startsWith('/')
      ? commandSuggestions(state.input, Number.POSITIVE_INFINITY, layout.language)
      : []
    const position =
      commandList.length > 0
        ? `${clampSelect(state.completionIndex, commandList.length) + 1}/${commandList.length} · `
        : ''
    const left = state.busy || state.compaction?.phase === 'running'
      ? copy.shortcuts.busy
      : state.input.startsWith('/')
        ? `${position}${copy.shortcuts.command}`
        : copy.shortcuts.normal
    const right = copy.shortcuts.right
    const gap = width - textWidth(left) - textWidth(right) - 1

    return ` ${theme.faint(left)}${' '.repeat(Math.max(1, gap))}${theme.faint(right)}`
  }

  function setupLines(state: ViewState, width: number, height: number): string[] {
    const setup = state.setup
    if (setup === null) return []
    const copy = copyFor(layout.language)
    const kv = resolveKvStyle(themeLayout.style, width)
    const pad = kv.pad
    const innerWidth = kv.innerWidth

    const title = setup.editingProvider ? `${copy.setup.editProvider} · ${setup.editingProvider}` : copy.setup.title
    const isZh = layout.language === 'zh-CN'
    const steps: readonly { readonly phase: ViewSetup['phase']; readonly label: string }[] =
      setup.editingProvider
        ? [
            { phase: 'credentials', label: isZh ? '连接' : 'Credentials' },
            { phase: 'review', label: isZh ? '确认' : 'Review' },
            { phase: 'testing', label: isZh ? '验证' : 'Verify' },
          ]
        : [
            { phase: 'language', label: isZh ? '语言' : 'Language' },
            { phase: 'preferences', label: isZh ? '偏好' : 'Preferences' },
            { phase: 'trust', label: isZh ? '信任' : 'Trust' },
            { phase: 'provider', label: isZh ? '提供商' : 'Provider' },
            { phase: 'credentials', label: isZh ? '凭据' : 'Credentials' },
            { phase: 'testing', label: isZh ? '验证' : 'Verify' },
          ]
    const currentPhase =
      setup.phase === 'failed' || (!setup.editingProvider && setup.phase === 'review')
        ? 'testing'
        : setup.phase
    const stepIdx = steps.findIndex((s) => s.phase === currentPhase)
    const stepBar =
      stepIdx >= 0
        ? steps
            .map((s, i) => {
              if (i < stepIdx) return theme.faint(`✓ ${s.label}`)
              if (i === stepIdx) return theme.accent(`${i + 1} ${s.label}`)
              return theme.muted(`${i + 1} ${s.label}`)
            })
            .join(theme.faint('  ·  '))
        : ''
    const headerLine = `${pad}${theme.bold('xation')}  ${theme.accent(truncate(title, Math.max(1, innerWidth - 8)))}`
    const lines: string[] = ['', headerLine]
    if (stepBar.length > 0 && height >= 12) {
      lines.push(`${pad}${stepBar}`)
    }
    lines.push('')
    const rowWidth = Math.max(1, width - kv.margin)
    let hint = ''

    if (setup.phase === 'language') {
      lines.push(`${pad}${theme.bold(copy.setup.languageTitle)}`, '')
      lines.push(`${pad}${theme.faint(copy.setup.languageBody)}`, '')
      const rows = selectRows(
        {
          options: setup.presets.map((preset) => ({ label: preset.label })),
          index: setup.presetIndex,
          hoverIndex: hoverIndex('setup'),
          width: rowWidth,
        },
        theme,
      )
      for (const row of rows) {
        lines.push(`${pad}${row.text}`)
        listHits.push({ area: 'setup', index: row.index, row: lines.length })
      }
      hint = copy.setup.selectConfirmExit
    }

    if (setup.phase === 'preferences') {
      const compact = height < kv.kvCompactHeight
      const tiny = height < kv.kvTinyHeight
      const prefLines: string[] = []
      const prefHits: { readonly index: number; readonly rowOffset: number }[] = []

      if (!compact) prefLines.push('')
      if (!tiny) {
        prefLines.push(headerLine)
        if (stepBar.length > 0 && !compact) prefLines.push(`${pad}${stepBar}`)
      }
      prefLines.push(`${pad}${theme.bold(truncate(copy.setup.preferencesTitle, innerWidth))}`)
      if (!compact) {
        prefLines.push(`${pad}${theme.faint(truncate(copy.setup.preferencesBody, innerWidth))}`, '')
      }

      const itemRows = formatKvRows(
        setup.fields.map((field) => ({ key: field.label, value: field.value, toggle: true })),
        setup.fieldIndex,
        width,
        themeLayout.style,
        theme,
      )

      const reservedBottom = 1
      const availableForItems = Math.max(1, height - reservedBottom - prefLines.length)
      let startRow = 0
      if (itemRows.length > availableForItems) {
        const activeStart = itemRows.findIndex((row) => row.index === setup.fieldIndex)
        const activeCount = itemRows.filter((row) => row.index === setup.fieldIndex).length
        const anchor = activeStart < 0 ? 0 : activeStart
        startRow = clamp(anchor - Math.floor((availableForItems - activeCount) / 2), 0, itemRows.length - availableForItems)
      }
      const visibleItems = itemRows.slice(startRow, startRow + availableForItems)
      visibleItems.forEach((row) => {
        prefLines.push(row.text)
        prefHits.push({ index: row.index, rowOffset: prefLines.length })
      })

      for (const hit of prefHits) {
        listHits.push({ area: 'setup', index: hit.index, row: hit.rowOffset })
      }
      while (prefLines.length < height - 1) prefLines.push('')
      const shortHint = innerWidth < textWidth(copy.setup.preferencesHint)
        ? kv.kvShortHint
        : copy.setup.preferencesHint
      prefLines.push(`${pad}${theme.faint(truncate(shortHint, innerWidth))}`)
      return prefLines.slice(0, height)
    }

    if (setup.phase === 'trust') {
      lines.push(`${pad}${theme.bold(copy.setup.trustTitle)}`, '')
      if ((setup.message ?? '').length > 0) lines.push(`${pad}${theme.accent(setup.message ?? '')}`, '')
      lines.push(`${pad}${theme.faint(copy.setup.trustBody)}`, '')
      const rows = selectRows(
        {
          options: [{ label: copy.setup.trustYes }, { label: copy.setup.trustNo }],
          index: setup.presetIndex,
          hoverIndex: hoverIndex('setup'),
          width: rowWidth,
        },
        theme,
      )
      for (const row of rows) {
        lines.push(`${pad}${row.text}`)
        listHits.push({ area: 'setup', index: row.index, row: lines.length })
      }
      hint = copy.setup.selectConfirmExit
    }

    if (setup.phase === 'provider') {
      lines.push(`${pad}${theme.bold(copy.setup.chooseProvider)}`, '')
      const rows = selectRows(
        {
          options: setup.presets.map((preset) => ({ label: preset.label })),
          index: setup.presetIndex,
          hoverIndex: hoverIndex('setup'),
          height: Math.max(1, height - 10),
          width: rowWidth,
        },
        theme,
      )
      for (const row of rows) {
        lines.push(`${pad}${row.text}`)
        listHits.push({ area: 'setup', index: row.index, row: lines.length })
      }
      hint = copy.setup.selectConfirmExit
    }

    if (setup.phase === 'credentials') {
      lines.push(`${pad}${theme.bold(copy.setup.credentials)}  ${theme.faint(`${setup.fieldIndex + 1}/${setup.fields.length}`)}`, '')
      const labelWidth = Math.max(
        0,
        ...setup.fields.map((field) => textWidth(field.label)),
      )
      const gap = ' '.repeat(kv.kvGap)
      setup.fields.forEach((field, index) => {
        listHits.push({ area: 'setup', index, row: lines.length + 1 })
        const current = index === setup.fieldIndex
        const raw = current ? state.input : field.value
        const shown = field.secret ? '*'.repeat(raw.length) : raw
        const label = padToWidth(field.label, labelWidth)

        if (!current) {
          lines.push(`${pad}  ${applyTextRole(theme, kv.kvInactiveKeyRole, label)}${gap}${applyTextRole(theme, kv.kvInactiveValueRole, shown)}`)
          return
        }

        const cursor = clamp(state.cursor, 0, shown.length)
        const before = shown.slice(0, cursor)
        const at = shown.slice(cursor, cursor + 1) || ' '
        const after = shown.slice(cursor + 1)
        lines.push(`${pad}${applyTextRole(theme, kv.kvMarkerRole, '> ')}${applyTextRole(theme, kv.kvActiveKeyRole, label)}${gap}${before}${theme.reversed(at)}${after}`)
      })
      if (setup.message !== null) lines.push('', `${pad}${theme.faint(setup.message)}`)
      hint = copy.setup.continueBack
    }

    if (setup.phase === 'review') {
      lines.push(`${pad}${theme.bold(copy.setup.credentials)}`, '')
      const reviewFields = setup.fields.filter((field) => !field.secret)
      const reviewRows = formatKvRows(
        reviewFields.map((field) => ({ key: field.label, value: field.value, toggle: false })),
        -1,
        width,
        themeLayout.style,
        theme,
      )
      for (const row of reviewRows) lines.push(row.text)
      lines.push('')
      for (const line of wrap(setup.message ?? '', Math.max(1, innerWidth))) {
        if (lines.length >= height - 2) break
        lines.push(`${pad}${theme.accent(line)}`)
      }
      hint = setup.editingProvider ? copy.setup.confirmEdit : copy.setup.confirmProvider
    }

    if (setup.phase === 'testing') {
      lines.push(`${pad}${theme.bold(copy.setup.testing)}`, '')
      const frames =
        themeLayout.style?.spinnerFrames !== undefined && themeLayout.style.spinnerFrames.length > 0
          ? themeLayout.style.spinnerFrames
          : ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
      const frame = frames[state.animationFrame % frames.length] ?? '⠋'
      lines.push(`${pad}${theme.accent(`${frame} ${copy.setup.testingMessage}`)}`)
      if (setup.message !== null) lines.push('', `${pad}${theme.faint(setup.message)}`)
      hint = copy.setup.wait
    }

    if (setup.phase === 'failed') {
      lines.push(`${pad}${theme.red(copy.setup.failed)}`, '')
      const detail = wrap(setup.message ?? copy.setup.failedDetail, Math.max(10, innerWidth))
      for (const line of detail.slice(0, Math.max(1, height - 10))) {
        lines.push(`${pad}${theme.muted(line)}`)
      }
      const rows = selectRows(
        {
          options: [{ label: copy.setup.retry }, { label: copy.setup.edit }],
          index: setup.presetIndex,
          hoverIndex: hoverIndex('setup'),
          width: rowWidth,
        },
        theme,
      )
      for (const row of rows) {
        lines.push(`${pad}${row.text}`)
        listHits.push({ area: 'setup', index: row.index, row: lines.length })
      }
      hint = copy.setup.selectConfirmBack
    }

    while (lines.length < height - 1) lines.push('')
    lines.push(`${pad}${theme.faint(truncate(hint, innerWidth))}`)

    return lines.slice(0, height)
  }

  function transcriptLines(state: ViewState, width: number, height: number): string[] {
    const copy = copyFor(layout.language)
    const lines: string[] = [
      `  ${theme.bold('xation')}  ${theme.accent(copy.transcript.title)}  ${theme.faint(copy.transcript.count(state.messages.length))}`,
      '',
    ]
    const cached = transcriptCache?.messages === state.messages && transcriptCache.width === width
      ? transcriptCache : null
    const body = cached?.body ?? []
    const insets = cached?.insets ?? []
    if (!cached) {
      let emitted = 0
      state.messages.forEach((message) => {
        if (blockStyleOf(themeLayout.style, message.kind)?.visible === false) return
        if (emitted > 0) body.push('')
        emitted += 1
        const prefix = blockPrefix(message, theme, themeLayout.style)
        const behavior = blockBehaviorOf(message)
        const paint =
          behavior.role === 'notice' && (message.tone ?? 'info') === 'info'
            ? (line: string) =>
                line.includes('\x1b') ? line : paintMetricText(line, theme, theme.faint)
            : (line: string) => line
        const wrapped = wrap(message.text, Math.max(2, width - textWidth(stripAnsi(prefix))))
        wrapped.forEach((line, lineIndex) => {
          insets[body.length] = lineIndex === 0 ? textWidth(stripAnsi(prefix)) : 2
          body.push(lineIndex === 0 ? `${prefix}${paint(line)}` : `  ${paint(line)}`)
        })
      })
    }

    transcriptCache = { messages: state.messages, width, body, insets }
    const bodyHeight = Math.max(1, height - 3)
    const maxScroll = Math.max(0, body.length - bodyHeight)
    maxWheelScroll = maxScroll
    const offset = Math.min(state.transcriptScroll, maxScroll)
    const end = body.length - offset
    const visible = body.slice(Math.max(0, end - bodyHeight), end)
    selectionInsets = Array.from({ length: bodyHeight }, (_, index) => insets[end - bodyHeight + index] ?? 0)
    while (visible.length < bodyHeight) visible.unshift('')
    lines.push(...visible)
    lines.push(
      hoverKey === 'action'
        ? `  ${theme.selection(theme.bold(`▸ ${copy.transcript.help}`))}`
        : `  ${theme.faint(copy.transcript.help)}`,
    )
    actionRow = lines.length <= height ? lines.length : 0

    const final = lines.slice(0, height)
    return hoverKey?.startsWith('link:') ? final.map(paintHoveredLink) : final
  }

  function componentWidth(box: LayoutBox): number {
    return Math.max(1, box.width - (layout.scrollbar === 'hidden' ? 0 : 1))
  }

  function prepareSuggestions(
    state: ViewState,
    width: number,
  ): {
    readonly rows: ReturnType<typeof selectRows>
    readonly visible: number
  } {
    const capacity = Math.max(0, terminal.rows - 9)
    const suggestionLimit = Math.min(layout.suggestionLimit, capacity)
    const suggestions =
      state.modal === null && state.ask === null && suggestionLimit > 0
        ? commandSuggestions(state.input, Number.POSITIVE_INFINITY, layout.language)
        : []
    const visible = Math.min(suggestions.length, suggestionLimit)
    const rows = selectRows(
      {
        options: suggestions.map((command) => ({
          label: command.name,
          description: truncate(command.description, layout.suggestionWidth),
        })),
        index: state.completionIndex,
        height: suggestionLimit,
        width: Math.max(1, width - 2),
        ...(hoverIndex('suggestion') === undefined
          ? {}
          : { hoverIndex: hoverIndex('suggestion') }),
      },
      theme,
    )
    return { rows, visible }
  }

  function prepareAsk(
    state: ViewState,
    width: number,
  ): {
    readonly questionLines: readonly string[]
    readonly rows: ReturnType<typeof selectRows>
    readonly keepInput: boolean
    readonly gapAfterQuestion: number
    readonly gapBeforeFooter: number
    readonly height: number
  } {
    const ask = state.ask
    const copy = copyFor(layout.language)
    const questionLines =
      ask === null
        ? []
        : renderMarkdown(ask.question, Math.max(2, width - 2), theme, { plain: theme.muted })
    const askHover = hoverIndex('ask')
    const rows =
      ask === null
        ? []
        : selectRows(
            {
              options: ask.options.map((label) => ({ label })),
              index: ask.index,
              ...(ask.allowInput
                ? {
                    input: {
                      value: ask.secret ? '*'.repeat(ask.value.length) : ask.value,
                      cursor: ask.cursor,
                      placeholder: copy.placeholders.answer,
                    },
                  }
                : {}),
              height: Math.max(1, terminal.rows - 8),
              width: Math.max(1, width - 2),
              ...(askHover === undefined ? {} : { hoverIndex: askHover }),
            },
            theme,
          )
    const gapAfterQuestion =
      ask !== null && questionLines.length > 0 && rows.length > 0 ? 1 : 0
    const gapBeforeFooter = ask === null ? 0 : 1
    return {
      questionLines,
      rows,
      keepInput: ask?.keepInput === true,
      gapAfterQuestion,
      gapBeforeFooter,
      height: questionLines.length + gapAfterQuestion + rows.length,
    }
  }

  function composerComposition(
    state: ViewState,
    width: number,
  ): {
    readonly style: ComposerStyle
    readonly prompt: string
    readonly inputWidth: number
    readonly editorial: boolean
  } {
    const editorial = theme.editorial && width >= 36 && terminal.rows >= 12
    const style: ComposerStyle = themeLayout.style?.composer ?? (editorial ? 'rules' : 'box')
    const saved = themeLayout.style?.prompt ?? layout.prompt
    const prompt =
      style === 'divider' || style === 'prompt' || style === 'box' || style === 'minimal'
        ? saved === 'Enter >'
          ? '> '
          : saved
        : saved === '> ' || saved === 'Enter >'
          ? ''
          : saved
    let inputWidth = width
    if (style === 'box') {
      inputWidth = Math.max(0, width - 2)
    } else if (style === 'minimal') {
      const inset = width >= 64 ? 1 : 0
      inputWidth = Math.max(0, width - 2 * inset)
    } else if (style === 'rules') {
      const inset = width >= 64 ? 3 : 1
      inputWidth = Math.max(0, width - 2 * inset)
    }
    return { style, prompt, inputWidth, editorial }
  }

  function composerHeight(state: ViewState, width: number): number {
    const composition = composerComposition(state, width)
    const inputRows = layoutComposerInput(state, composition.inputWidth, composition.prompt).visible.length
    const rows = composition.style === 'prompt' ? 1 + inputRows : 2 + inputRows
    if (state.ask === null || state.ask.keepInput === true) return rows
    return 1
  }

  function preparePanel(
    state: ViewState,
    width: number,
  ): {
    readonly lines: string[]
    readonly pinned: number
    readonly reserve: number
    readonly bodyHeight: number
    readonly height: number
    readonly tabs: Array<{
      readonly index: number
      readonly start: number
      readonly begin: number
      readonly end: number
    }>
    readonly selectSpans: Array<{ readonly index: number; readonly start: number; readonly end: number }>
    readonly searchRow: number
  } {
    const modal = state.modal
    const lines: string[] = []
    const tabs: Array<{
      readonly index: number
      readonly start: number
      readonly begin: number
      readonly end: number
    }> = []
    const selectSpans: Array<{ readonly index: number; readonly start: number; readonly end: number }> = []
    let searchRow = 0
    if (modal !== null) {
      const copy = copyFor(layout.language)
      const marker =
        modal.tabFocus === 'content' &&
        modal.searchActive !== true &&
        (modal.selectCount ?? 0) === 0
          ? '▸ '
          : ''
      const titleText = `${marker}— ${modal.title} —`
      const titlePadding = ' '.repeat(Math.max(0, width - textWidth(titleText)))
      lines.push(theme.surface(`${theme.accent(titleText)}${titlePadding}`))
      const tabLabels = modal.tabs
      if (tabLabels !== undefined && tabLabels.length > 0) {
        const active = Math.max(0, Math.min(modal.tabIndex ?? 0, tabLabels.length - 1))
        const start = lines.length
        let cursor = 1
        const parts: string[] = []
        tabLabels.forEach((label, index) => {
          const tabWidth = textWidth(label) + 2
          const focusedTabs = modal.tabFocus === 'tabs'
          const hovered = hoverKey === `tab:${index}`
          parts.push(
            index === active
              ? focusedTabs
                ? theme.selection(theme.accent(` ${label} `))
                : theme.accent(` ${label} `)
              : hovered
                ? focusedTabs
                  ? theme.hover(theme.muted(` ${label} `))
                  : theme.muted(` ${label} `)
                : theme.muted(` ${label} `),
          )
          tabs.push({ index, start, begin: cursor, end: cursor + tabWidth })
          cursor += tabWidth + 1
        })
        lines.push(` ${parts.join(' ')}`)
      }
      const selectCount = modal.selectCount ?? 0
      const modalHover = hoverIndex('modal')
      if (modal.search !== undefined) {
        const placeholder = modal.searchPlaceholder ?? copy.placeholders.search
        const hasText = modal.search.length > 0
        const active = modal.searchActive === true
        const body = active
          ? hasText
            ? `${modal.search}${theme.reversed(' ')}`
            : `${theme.reversed(' ')}${theme.dim(placeholder)}`
          : theme.dim(hasText ? modal.search : placeholder)
        lines.push(`  ${theme.accent('/')} ${body}`)
        searchRow = lines.length - 1
      }
      modal.lines.forEach((line, index) => {
        const mapped = modal.selectIndices?.[index] ?? index
        const actionLine =
          modal.dismissible === true &&
          (modal.reserve ?? 0) > 0 &&
          index === modal.lines.length - 1
        const start = lines.length
        lines.push(
          ...paintModalLines(
            modal,
            line,
            index,
            theme,
            width,
            themeLayout.style?.textOverflow ?? 'wrap',
            modalHover !== undefined && mapped === modalHover,
            actionLine && hoverKey === 'action',
          ),
        )
        if (index < selectCount) {
          selectSpans.push({ index: mapped, start, end: lines.length })
        }
      })
    }

    const ask = prepareAsk(state, width)
    const suggestions = prepareSuggestions(state, width)
    const bodyGap = state.messages.length > 0 ? 1 : 0
    const bottomHeight =
      ask.questionLines.length +
      ask.rows.length +
      (ask.keepInput ? 3 : 0) +
      ask.gapAfterQuestion +
      ask.gapBeforeFooter
    // Reserve the top rule, message gap, composer (3), status/shortcuts (2),
    // plus a minimum transcript area so small windows never squeeze input away.
    const fixedOutsidePanel = 1 + bodyGap + bottomHeight + suggestions.visible + 3 + 1 + 1
    const maxPanel = Math.max(
      1,
      terminal.rows - fixedOutsidePanel - MIN_TRANSCRIPT_ROWS,
    )
    let pinned = 0
    let reserve = 0
    let bodyHeight = 0
    if (modal !== null) {
      const chrome =
        1 +
        (modal.tabs !== undefined && modal.tabs.length > 0 ? 1 : 0) +
        (modal.search !== undefined ? 1 : 0)
      pinned = Math.max(0, Math.min(modal.pinned ?? chrome, lines.length))
      reserve = Math.max(0, Math.min(modal.reserve ?? 0, lines.length - pinned))
      if (pinned + reserve + 1 > maxPanel) {
        reserve = Math.max(0, Math.min(reserve, maxPanel - pinned - 1))
        if (pinned + reserve + 1 > maxPanel) pinned = Math.max(0, maxPanel - reserve - 1)
      }
      bodyHeight = Math.max(
        1,
        Math.min(Math.max(1, layout.panelHeight), maxPanel - pinned - reserve),
      )
    }
    return {
      lines,
      pinned,
      reserve,
      bodyHeight,
      height: pinned + bodyHeight + reserve,
      tabs,
      selectSpans,
      searchRow,
    }
  }

  function layoutValues(state: ViewState): Record<string, string> {
    const copy = copyFor(layout.language)
    const clean = (value: string): string =>
      stripAnsi(value).replace(/\p{Cc}/gu, ' ').slice(0, 512)
    const custom = Object.fromEntries(
      Object.entries(contributionVariables).map(([key, value]) => [key, clean(value)]),
    )
    return {
      ...custom,
      session: clean(state.sessionName.length > 0 ? state.sessionName : state.cwd),
      cwd: clean(state.cwd),
      model: clean(state.status.model),
      mode: clean(state.status.mode),
      effort: clean(state.effort ?? 'off'),
      tokens: state.sessionTokens > 0 ? `${formatTokens(state.sessionTokens)} tok` : '',
      context: state.contextPct === null ? '' : `ctx ${state.contextPct}%`,
      working: clean(state.busy
        ? fillFormat(layout.workingFormat, {
            time: formatDuration(state.status.elapsedMs),
            tokens: formatTokens(state.status.tokens),
          })
        : state.compaction?.phase === 'running'
          ? copy.timeline.compacting
          : ''),
      notification: notice === null ? '' : clean(`✓ ${notice.text}`),
      fill: '',
    }
  }

  function styleLine(text: string, style: LayoutBox['style']): string {
    switch (style) {
      case 'accent':
        return theme.accent(text)
      case 'muted':
        return theme.muted(text)
      case 'faint':
        return theme.faint(text)
      case 'surface':
        return theme.surface(text)
      case 'green':
        return theme.green(text)
      case 'red':
        return theme.red(text)
      default:
        return text
    }
  }

  interface ComponentDefinition {
    readonly measure: (state: ViewState, width: number) => number
    readonly render: (state: ViewState, box: LayoutBox) => string[]
  }

  const componentDefinitions = new Map<string, ComponentDefinition>()

  function registerComponent(id: string, definition: ComponentDefinition): void {
    componentDefinitions.set(id, definition)
  }

  registerComponent('transcript', {
    measure: () => 1,
    render: (state, box) => renderTranscriptComponent(state, box),
  })
  registerComponent('message-gap', {
    measure: (state) => (state.messages.length > 0 ? 1 : 0),
    render: () => [''],
  })
  registerComponent('panel', {
    measure: (state, width) => preparePanel(state, width).height,
    render: (state, box) => renderPanelComponent(state, box),
  })
  registerComponent('back-to-bottom', {
    measure: (state) => (state.scroll > 0 && state.modal === null && state.ask === null ? 1 : 0),
    render: (state, box) => {
      const copy = copyFor(layout.language)
      const text = state.unread > 0
        ? fillFormat(copy.backToBottomUnread, { count: String(state.unread) })
        : copy.backToBottom
      const label = ` ${text} `
      bottomRow = box.y + 1
      return [`  ${hoverKey === 'bottom' ? theme.selection(theme.bold(label)) : theme.hover(label)}`]
    },
  })
  registerComponent('suggestions', {
    measure: (state, width) => prepareSuggestions(state, width).visible,
    render: (state, box) => {
      const width = componentWidth(box)
      const prepared = prepareSuggestions(state, width)
      return prepared.rows.map((row, index) => {
        listHits.push({ area: 'suggestion', index: row.index, row: box.y + index + 1 })
        return `  ${row.text}`
      })
    },
  })
  registerComponent('ask', {
    measure: (state, width) => prepareAsk(state, width).height,
    render: (state, box) => {
      const prepared = prepareAsk(state, componentWidth(box))
      const out: string[] = []
      for (const line of prepared.questionLines) out.push(`  ${line}`)
      if (prepared.gapAfterQuestion > 0) out.push('')
      prepared.rows.forEach((row, index) => {
        out.push(`  ${row.text}`)
        listHits.push({ area: 'ask', index: row.index, row: box.y + out.length })
      })
      return out
    },
  })
  registerComponent('composer', {
    measure: (state, width) => composerHeight(state, width),
    render: (state, box) => renderComposerComponent(state, box),
  })
  registerComponent('voice', {
    measure: () => 0,
    render: () => [],
  })
  registerComponent('statusline', {
    measure: () => 1,
    render: (state, box) => {
      const width = componentWidth(box)
      if (themeLayout.style?.modeHint === true) {
        const mode = state.status.mode
        let label = '⏸ manual mode on · shift+tab to cycle'
        let paint = theme.muted
        if (mode === 'acceptEdits') {
          label = '⏵⏵ accept edits on · shift+tab to cycle'
          paint = theme.purple
        } else if (mode === 'plan') {
          label = '⏸ plan mode on · shift+tab to cycle'
          paint = theme.greencyan
        } else if (mode === 'auto') {
          label = '⏵ auto mode on · shift+tab to cycle'
          paint = theme.accent
        } else if (mode === 'chat') {
          label = '● chat mode on · shift+tab to cycle'
          paint = theme.cyan
        }
        const text = truncate(label, Math.max(1, width - 2))
        const line = ` ${paint(text)}`
        statusHits = {
          row: box.y + 1,
          mode: { start: box.x + 1, end: box.x + 1 + textWidth(text) },
          model: null,
          effort: null,
        }
        return [line]
      }
      const status = buildStatus(state, width)
      statusHits = {
        row: box.y + 1,
        mode: { start: status.mode.start + box.x, end: status.mode.end + box.x },
        model: status.model === null
          ? null
          : { start: status.model.start + box.x, end: status.model.end + box.x },
        effort: status.effort === null
          ? null
          : { start: status.effort.start + box.x, end: status.effort.end + box.x },
      }
      return [status.line]
    },
  })
  registerComponent('shortcuts', {
    measure: () => 1,
    render: (state, box) => {
      if (state.ask !== null) actionRow = box.y + 1
      return [shortcutLine(state, componentWidth(box))]
    },
  })
  registerComponent('session', {
    measure: () => 1,
    render: (state, box) => {
      const width = componentWidth(box)
      const label = state.sessionName.length > 0 ? state.sessionName : state.cwd
      return [theme.accent(truncate(label, width))]
    },
  })
  registerComponent('notification', {
    measure: () => (notice === null ? 0 : 1),
    render: (_state, box) => {
      if (notice === null) return []
      noticePlaced = true
      return [theme.green(truncate(`✓ ${notice.text}`, componentWidth(box)))]
    },
  })

  function renderPanelComponent(state: ViewState, box: LayoutBox): string[] {
    const direction = box.direction ?? 'forward'
    void direction
    const width = componentWidth(box)
    const prepared = preparePanel(state, width)
    const modal = state.modal
    if (modal === null) return []
    const body = prepared.lines.slice(prepared.pinned, prepared.lines.length - prepared.reserve)
    const bodyMaxScroll = Math.max(0, body.length - prepared.bodyHeight)
    let bodyOffset = Math.min(state.scroll, bodyMaxScroll)
    if (modal.ensureVisible !== undefined) {
      const span = prepared.selectSpans.find((item) => item.index === modal.ensureVisible)
      if (span !== undefined) {
        const start = span.start - prepared.pinned
        const end = span.end - prepared.pinned
        if (start < bodyOffset) bodyOffset = start
        else if (end > bodyOffset + prepared.bodyHeight) bodyOffset = end - prepared.bodyHeight
        bodyOffset = Math.max(0, Math.min(bodyOffset, bodyMaxScroll))
      }
    }
    const out: string[] = []
    for (const line of prepared.lines.slice(0, prepared.pinned)) out.push(line)
    for (let index = 0; index < prepared.bodyHeight; index += 1) {
      out.push(body[bodyOffset + index] ?? '')
    }
    for (const line of prepared.lines.slice(prepared.lines.length - prepared.reserve)) out.push(line)
    if (modal.dismissible === true && prepared.reserve > 0) {
      actionRow = box.y + prepared.height
    }

    const panelStartRow = box.y + 1
    const bodyStartRow = panelStartRow + prepared.pinned
    scrollbarSpans.push({
      target: 'modal',
      column: box.x + box.width,
      row: bodyStartRow,
      height: prepared.bodyHeight,
      total: body.length,
      offset: bodyOffset,
    })
    for (const tab of prepared.tabs) {
      if (tab.start < 0 || tab.start >= prepared.pinned) continue
      tabHits.push({
        index: tab.index,
        start: tab.begin + box.x,
        end: tab.end + box.x,
        row: panelStartRow + tab.start,
      })
    }
    for (const span of prepared.selectSpans) {
      const local = span.start - prepared.pinned - bodyOffset
      if (local < 0 || local >= prepared.bodyHeight) continue
      listHits.push({ area: 'modal', index: span.index, row: bodyStartRow + local })
    }
    for (const cell of modal.cells ?? []) {
      const local = cell.row - bodyOffset
      if (local < 0 || local >= prepared.bodyHeight) continue
      cellHits.push({
        index: cell.index,
        start: cell.start + box.x,
        end: cell.end + box.x,
        row: bodyStartRow + local,
      })
    }
    if (prepared.searchRow > 0) {
      searchRow = prepared.searchRow < prepared.pinned ? panelStartRow + prepared.searchRow : 0
    }
    return out
  }

  function buildVoiceTopRule(
    state: ViewState,
    ruleChar: string,
    measure: number,
    paint: (text: string) => string,
    startCol: number,
    row: number,
  ): string {
    const show = layoutHasComponent(themeLayout.root, 'voice') || state.voice !== 'idle'
    if (!show || measure < 10) {
      voiceHit = null
      return paint(ruleChar.repeat(measure))
    }
    const dot = state.animationFrame % 2 === 0 ? '●' : '○'
    const labelText =
      state.voice === 'recording'
        ? `${dot} recording`
        : state.voice === 'transcribing'
          ? '… transcribing'
          : state.voice === 'recorded'
            ? 'recorded'
            : 'voice'
    const labelWidth = textWidth(labelText)
    const badgeWidth = labelWidth + 2
    if (measure < badgeWidth + 2) {
      voiceHit = null
      return paint(ruleChar.repeat(measure))
    }
    const lead = Math.min(4, Math.max(1, measure - badgeWidth - 1))
    const tail = Math.max(0, measure - lead - badgeWidth)
    const styled =
      state.voice === 'recording'
        ? `${theme.purple(dot)} ${theme.purple('recording')}`
        : state.voice === 'transcribing'
          ? `${theme.purple('…')} ${theme.faint('transcribing')}`
          : state.voice === 'recorded'
            ? theme.accent('recorded')
            : theme.faint('voice')
    voiceHit = { row, start: startCol + lead, end: startCol + lead + badgeWidth }
    return `${paint(ruleChar.repeat(lead))} ${styled} ${paint(ruleChar.repeat(tail))}`
  }

  function renderComposerComponent(state: ViewState, box: LayoutBox): string[] {
    const style = themeLayout.style
    const width = componentWidth(box)
    const composition = composerComposition(state, width)
    composerInputGeometry = { width: composition.inputWidth, prompt: composition.prompt }
    const composerStyle = composition.style
    const prompt = composition.prompt
    const ruleChar = style?.ruleChar ?? '─'
    const modal = state.modal
    const ask = state.ask
    const keepInput = ask?.keepInput === true
    const lines: string[] = []
    voiceHit = null
    if (ask === null || keepInput) {
      inputRow = box.y + 2
      const topRow = box.y + 1
      const active = !modal && !ask && state.focusCard < 0
      if (composerStyle === 'divider') {
        inputInset = box.x + textWidth(prompt)
        const rule = theme.muted(ruleChar.repeat(width))
        lines.push(buildVoiceTopRule(state, ruleChar, width, theme.muted, box.x, topRow))
        lines.push(...inputLines(state, width, active, theme.bold(prompt)))
        lines.push(rule)
      } else if (composerStyle === 'prompt') {
        inputInset = box.x + textWidth(prompt)
        lines.push(buildVoiceTopRule(state, ruleChar, width, theme.faint, box.x, topRow))
        lines.push(...inputLines(state, width, active, prompt))
      } else if (composerStyle === 'box') {
        const innerWidth = composition.inputWidth
        inputInset = box.x + 1 + textWidth(prompt)
        const borderPaint = active ? theme.accent : theme.muted
        const topInner = buildVoiceTopRule(state, ruleChar, innerWidth, borderPaint, box.x + 1, topRow)
        lines.push(`${borderPaint('╭')}${topInner}${borderPaint('╮')}`)
        for (const line of inputLines(state, innerWidth, active, prompt)) {
          lines.push(`${borderPaint('│')}${line}${borderPaint('│')}`)
        }
        lines.push(borderPaint(`╰${ruleChar.repeat(innerWidth)}╯`))
      } else if (composerStyle === 'minimal') {
        const inset = width >= 64 ? 1 : 0
        const space = ' '.repeat(inset)
        const measure = composition.inputWidth
        inputInset = box.x + inset + textWidth(prompt)
        const topRule = space + buildVoiceTopRule(state, ruleChar, measure, theme.accent, box.x + inset, topRow)
        const bottomRule = space + theme.faint(ruleChar.repeat(measure))
        lines.push(topRule)
        for (const line of inputLines(state, measure, active, prompt)) {
          lines.push(space + theme.surface(line))
        }
        lines.push(bottomRule)
      } else {
        const inset = width >= 64 ? 3 : 1
        const space = ' '.repeat(inset)
        const measure = composition.inputWidth
        inputInset = box.x + inset + textWidth(prompt)
        const topRule = space + buildVoiceTopRule(state, ruleChar, measure, theme.accent, box.x + inset, topRow)
        const bottomRule = space + theme.accent(ruleChar.repeat(measure))
        lines.push(topRule)
        for (const line of inputLines(state, measure, active, prompt)) {
          lines.push(space + line)
        }
        lines.push(bottomRule)
      }
    }
    if (ask !== null && !keepInput) lines.push('')
    return lines
  }

  interface TimelineBody {
    readonly body: string[]
    readonly insets: number[]
    readonly spans: Array<{ id: string; start: number; end: number }>
    readonly ends: Array<{ lines: number; spans: number; treeOpen: boolean }>
    readonly treeOpen: boolean
  }

  function timelineAgentOpener(width: number, editorial: boolean, margin: number): string {
    const labels = copyFor(layout.language).timeline
    const inset = width >= 64 ? 3 : 1
    const space = ' '.repeat(inset)
    return editorial
      ? space + theme.accent(padToWidth(labels.agent, margin - inset)) + theme.accent('◆ ')
      : theme.accent(padToWidth(labels.agent, margin)) + theme.accent('◆ ')
  }

  function buildTimelineBody(
    state: ViewState,
    width: number,
    editorial: boolean,
    reverse: boolean,
    baseHeight: number,
    bodyGap: number,
    useCache = true,
  ): TimelineBody {
    const copy = copyFor(layout.language)
    const style = themeLayout.style
    const streamTimeline = style?.timelineStyle === 'stream'
    const bannerStyle = style?.banner ?? (editorial ? 'editorial' : 'minimal')
    const ruleChar = style?.ruleChar ?? '─'
    const inset = streamTimeline ? (width >= 64 ? 1 : 0) : (width >= 64 ? 3 : 1)
    const space = ' '.repeat(inset)
    const measure = width - 2 * inset
    const modal = state.modal
    const empty = state.messages.every((item) => blockBehaviorOf(item).emptyIgnore)
    const cardHover = hoverKey?.startsWith('card:') ? hoverKey : null
    const cached = useCache && !reverse && !empty && timeline && timeline.width === width && timeline.editorial === editorial &&
      timeline.focus === state.focusCard && timeline.hover === cardHover &&
      timeline.expand === state.expandTools && timeline.expanded === state.expandedCards ? timeline : null
    let unchanged = 0
    if (cached) {
      if (cached.messages === state.messages) unchanged = state.messages.length
      else while (unchanged < state.messages.length && cached.messages[unchanged] === state.messages[unchanged]) unchanged++
    }
    const ends = cached?.ends ?? []
    ends.length = unchanged
    const last = ends.at(-1)
    const body = cached?.body ?? []
    const insets = cached?.insets ?? []
    const spans = cached?.spans ?? []
    body.length = last?.lines ?? 0
    insets.length = body.length
    spans.length = last?.spans ?? 0
    function appendBody(line: string, insetValue: number): void {
      insets[body.length] = insetValue
      body.push(line)
    }
    let treeOpen = last?.treeOpen ?? false
    const agentOpener = (margin: number): string =>
      timelineAgentOpener(width, editorial, margin)
    if (editorial && layout.banner && empty && !modal && bannerStyle !== 'off') {
      if (bannerStyle === 'mascot') {
        const title = style?.bannerTitle ?? 'Claude Code'
        const art = [
          ' ▐▛███▜▌ ',
          '▝▜█████▛▘',
          '  ▘▘ ▝▝  ',
        ]
        const modelText = state.status.model || copy.empty.notConfigured
        const modelLine = state.effort !== null
          ? `${modelText} with ${state.effort} effort`
          : modelText
        const info = [
          theme.bold(title),
          theme.muted(truncate(modelLine, Math.max(1, measure - 13))),
          theme.muted(truncate(state.cwd || '.', Math.max(1, measure - 13))),
        ]
        body.push('')
        for (let i = 0; i < art.length; i += 1) {
          body.push(`${space}${theme.accent(art[i] ?? '')}   ${info[i] ?? ''}`)
        }
        body.push('')
      } else if (bannerStyle === 'card') {
        const cardWidth = Math.min(measure, 72)
        const inner = Math.max(10, cardWidth - 4)
        const title = style?.bannerTitle ?? 'xation'
        const topLabel = ` ${title} `
        const topFill = Math.max(0, cardWidth - 3 - textWidth(topLabel))
        const overflow: TextOverflowMode = themeLayout.style?.textOverflow ?? 'wrap'
        const cardRow = (text: string): string =>
          `${space}${theme.accent('│')} ${padToWidth(text, inner)} ${theme.accent('│')}`
        const kv = (label: string, value: string): string[] => {
          const prefix = padToWidth(label, 10)
          return fitLines(value, inner, overflow, prefix).map((l) => cardRow(l))
        }
        body.push(
          '',
          `${space}${theme.accent('╭' + ruleChar)}${theme.bold(theme.accent(topLabel))}${theme.accent(ruleChar.repeat(topFill) + '╮')}`,
          ...kv(copy.empty.project, state.cwd || '.'),
          ...kv(copy.empty.model, state.status.model || copy.empty.notConfigured),
          ...kv(copy.empty.plugins, String(state.plugins.length)),
          `${space}${theme.accent('╰' + ruleChar.repeat(Math.max(0, cardWidth - 2)) + '╯')}`,
          '',
        )
        if (baseHeight + bodyGap >= 14) {
          for (const line of fitLines(copy.empty.startHint, measure, overflow)) {
            body.push(`${space}${theme.faint(line)}`)
          }
          body.push('')
        }
      } else if (bannerStyle === 'minimal') {
        const title = style?.bannerTitle ?? 'xation'
        const bar = theme.accent('▍ ')
        body.push(
          '',
          `${space}${bar}${theme.bold(theme.accent(title))}`,
          `${space}${bar}${theme.muted(truncate(state.status.model || copy.empty.notConfigured, Math.max(1, measure - 2)))}`,
          `${space}${bar}${theme.faint(truncate(state.cwd || '.', Math.max(1, measure - 2)))}`,
          '',
        )
      } else {
        const entry = (label: string, value: string): string =>
          space + theme.accent(padToWidth(label, 11)) + truncate(value, Math.max(1, measure - 11))
        body.push('', entry(copy.empty.project, state.cwd || '.'),
          entry(copy.empty.model, state.status.model || copy.empty.notConfigured),
          entry(copy.empty.plugins, String(state.plugins.length)), '')
        if (baseHeight + bodyGap >= 12) {
          body.push(entry(copy.empty.start, copy.empty.startHint),
            entry(copy.empty.appearance, copy.empty.appearanceHint),
            entry(copy.empty.sessions, copy.empty.sessionsHint), '')
        }
      }
    }
    if (!editorial && state.messages.length === 0 && layout.banner) {
      body.splice(0, body.length, ...welcome(state, width))
    } else {
      const renderMessage = (message: ViewMessage, index: number): void => {
        const blockStyle = blockStyleOf(style, message.kind)
        if (blockStyle?.visible === false) return
        const behavior = blockBehaviorOf(message)
        if (behavior.role === 'user') treeOpen = false
        if (behavior.role === 'footer') {
          const isInterrupted = message.kind === 'interrupted'
          if (streamTimeline) {
            if (index > 0) appendBody('', Infinity)
            const marker =
              isInterrupted && blockStyle?.prefix === undefined && blockStyle?.color === undefined
                ? theme.accent(`${INTERRUPTED_ICON} `)
                : blockPrefix(message, theme, style)
            const prefix = `${space}${marker}`
            const firstInset = textWidth(stripAnsi(prefix))
            const available = Math.max(4, width - firstInset - inset)
            const paint = (line: string): string => paintMetricText(line, theme, theme.faint)
            wrap(message.text, available).forEach((line, lineIndex) => {
              appendBody(lineIndex === 0 ? `${prefix}${paint(line)}` : `${' '.repeat(firstInset)}${paint(line)}`, firstInset)
            })
            treeOpen = false
            return
          }
          const margin = width >= 64 ? 9 : 0
          const gutter = ' '.repeat(margin)
          const available = Math.max(4, width - margin - 4 - (editorial ? inset : 0))
          const wrapped = wrap(message.text, available)
          const paint = (line: string): string => paintMetricText(line, theme, theme.faint)
          if (isInterrupted && !treeOpen && margin > 0) {
            if (index > 0 && layout.spacing === 1) body.push('')
            appendBody(agentOpener(margin), Infinity)
          }
          appendBody(`${gutter}${theme.faint('│')}`, Infinity)
          wrapped.forEach((line, lineIndex) => {
            if (lineIndex === 0) {
              const marker =
                blockStyle?.prefix !== undefined || blockStyle?.color !== undefined
                  ? blockPrefix(message, theme, style)
                  : isInterrupted
                    ? `${theme.faint('└ ')}${theme.accent(`${INTERRUPTED_ICON} `)}`
                    : `${theme.faint('└ ')}${theme.accent('◆ ')}`
              appendBody(`${gutter}${marker}${paint(line)}`, margin + 4)
              return
            }
            appendBody(`${' '.repeat(margin + 4)}${paint(line)}`, margin + 4)
          })
          treeOpen = false
          return
        }
        if (behavior.role === 'notice' && treeOpen) {
          const margin = width >= 64 ? 9 : 0
          const gutter = ' '.repeat(margin)
          const rail = `${gutter}${theme.faint('│ ')}`
          if (index > 0 && layout.spacing === 1) appendBody(rail, Infinity)
          const marker =
            blockStyle?.prefix !== undefined || blockStyle?.color !== undefined
              ? blockPrefix(message, theme, style)
              : message.tone === 'error'
                ? theme.red('▪ ')
                : message.tone === 'success'
                  ? theme.green('▪ ')
                  : theme.gray('▪ ')
          const prefix = `${gutter}${marker}`
          const available = Math.max(4, width - margin - PREFIX_WIDTH - (editorial ? inset : 0))
          const paint = (line: string): string =>
            line.includes('\x1b')
              ? line
              : message.tone === 'error'
                ? theme.red(line)
                : message.tone === 'success'
                  ? theme.green(line)
                  : theme.faint(line)
          wrap(message.text, available).forEach((line, lineIndex) => {
            appendBody(lineIndex === 0 ? `${prefix}${paint(line)}` : `${rail}${paint(line)}`, margin + PREFIX_WIDTH)
          })
          return
        }
        if (behavior.role === 'notice') {
          if (index > 0 && layout.spacing === 1) appendBody('', Infinity)
          const margin = width >= 64 ? 9 : 0
          const indent = editorial && margin > 0 ? space : ''
          const rail = `${indent}  `
          const marker = blockPrefix(message, theme, style)
          const prefix = `${indent}${marker}`
          const firstInset = textWidth(stripAnsi(prefix))
          const available = Math.max(2, width - firstInset - (editorial ? inset : 0))
          const paint =
            (message.tone ?? 'info') === 'error'
              ? (line: string) => line.includes('\x1b') ? line : theme.red(line)
              : (message.tone ?? 'info') === 'success'
                ? (line: string) => line.includes('\x1b') ? line : theme.green(line)
                : (line: string) => line.includes('\x1b') ? line : paintMetricText(line, theme, theme.faint)
          wrap(message.text, available).forEach((line, lineIndex) => {
            appendBody(lineIndex === 0 ? `${prefix}${paint(line)}` : `${rail}${paint(line)}`, firstInset)
          })
          return
        }
        const node = behavior.role !== 'user'
        const chain = node && treeOpen
        const margin = streamTimeline ? 0 : (width >= 64 ? 9 : 0)
        const gutter = ' '.repeat(margin)
        const rail = streamTimeline ? `${space}  ` : gutter + (node ? theme.faint('│ ') : '  ')
        const opensAgent = !streamTimeline && node && !chain && margin > 0
        if (node) treeOpen = true
        if (opensAgent) {
          if (index > 0 && layout.spacing === 1) body.push('')
          appendBody(agentOpener(margin), Infinity)
          if (layout.spacing === 1) appendBody(rail, Infinity)
        } else if (index > 0 && layout.spacing === 1) {
          appendBody(chain && !streamTimeline ? rail : '', Infinity)
        }
        const label = behavior.role === 'user' ? copy.timeline.user : ''
        const hasCustomMarker = blockStyle?.prefix !== undefined || blockStyle?.color !== undefined
        const marker =
          node && margin && !hasCustomMarker
            ? theme.accent(
                message.kind === 'assistant'
                  ? '◆ '
                  : message.kind === 'tool'
                    ? '├ '
                    : '◇ ',
              )
            : blockPrefix(message, theme, style)
        const prefix = editorial && margin
          ? space + theme.accent(padToWidth(label, margin - inset)) + (behavior.role === 'user' ? '  ' : marker)
          : streamTimeline
            ? space + marker
            : theme.accent(padToWidth(margin ? label : '', margin)) + marker
        const firstInset = textWidth(stripAnsi(prefix))
        const railInset = margin + PREFIX_WIDTH
        const available = Math.max(2, width - Math.max(firstInset, railInset) - (editorial ? inset : 0))
        function cardHeader(title: string, hint: string, focused: boolean): void {
          let first = true
          const cleanTitle = stripAnsi(title).replace(/[\r\n\t]/g, ' ')
          const pieces = wrapCells(cleanTitle + hint, available)
          let remaining = cleanTitle.length
          for (const piece of pieces) {
            const label = piece.slice(0, remaining)
            remaining -= label.length
            const header = (first ? prefix : rail) + (label ? theme.bold(label) : '') + theme.faint(piece.slice(label.length))
            appendBody(paintBand(header, width, theme, focused), first ? firstInset : railInset)
            first = false
          }
        }
        function cardDetail(detail: string): void {
          for (const line of wrapCells(stripAnsi(detail).replace(/\r/g, ''), available)) {
            appendBody(`${rail}${theme.dim(line)}`, railInset)
          }
        }
        if (behavior.markdown) {
          renderMarkdown(message.text, available, theme).forEach((line, lineIndex) => {
            appendBody(lineIndex === 0 ? `${prefix}${line}` : `${rail}${line}`, lineIndex === 0 ? firstInset : railInset)
          })
          return
        }
        if (message.kind === 'thinking') {
          const focused = state.focusCard === index || hoveredCard(message.id)
          const expanded = state.expandTools !== state.expandedCards.includes(message.id)
          const detail = message.text.length === 0 ? copy.timeline.thinkingEmpty : message.text
          const lineCount = message.text.length === 0 ? 0 : message.text.split('\n').length
          const start = body.length
          cardHeader('', expanded ? copy.timeline.thinkingExpanded :
            fillFormat(copy.timeline.thinkingCollapsed, { count: String(lineCount) }), focused)
          if (expanded) cardDetail(detail)
          spans.push({ id: message.id, start, end: body.length })
          return
        }
        if (behavior.collapsible) {
          const focused = state.focusCard === index || hoveredCard(message.id)
          const expanded = state.expandTools !== state.expandedCards.includes(message.id)
          const title = message.title ?? (message.kind === 'tool' ? copy.timeline.toolFallback : message.kind)
          const start = body.length
          if (!message.done) {
            cardHeader(title, ` ${copy.timeline.agentRunning}`, focused)
            if (expanded) {
              cardDetail(message.text)
            } else if (message.text.length > 0) {
              cardDetail(message.text.split('\n').slice(-12).join('\n'))
            }
            spans.push({ id: message.id, start, end: body.length })
            return
          }
          cardHeader(title, expanded ? copy.timeline.toolExpanded : copy.timeline.toolCollapsed, focused)
          if (expanded) cardDetail(message.text)
          spans.push({ id: message.id, start, end: body.length })
          return
        }
        if (message.kind === 'agent') {
          const status = message.agentStatus ?? (message.done ? 'done' : 'running')
          const statusLabel =
            status === 'cancelled' ? copy.timeline.agentCancelled :
              status === 'failed' ? copy.timeline.agentFailed :
                status === 'done' ? copy.timeline.agentDone : copy.timeline.agentRunning
          const title = message.title ?? copy.timeline.agentFallback
          const messageLines = message.text.split('\n').filter((line) => line.length > 0)
          const visibleLines = state.expandTools ? messageLines : messageLines.slice(-4)
          cardHeader(title, ` ${statusLabel}`, false)
          for (const line of visibleLines) cardDetail(line)
          return
        }
        wrap(message.text, available).forEach((line, lineIndex) => {
          appendBody(lineIndex === 0 ? `${prefix}${line}` : `${rail}${line}`, lineIndex === 0 ? firstInset : railInset)
        })
      }
      const groupStarts: number[] = reverse ? [0] : []
      for (let index = unchanged; index < state.messages.length; index++) {
        const message = state.messages[index]
        if (message === undefined) continue
        if (reverse && blockBehaviorOf(message).role === 'user' && body.length > 0) {
          groupStarts.push(body.length)
        }
        renderMessage(message, index)
        ends.push({ lines: body.length, spans: spans.length, treeOpen })
      }
      if (reverse && groupStarts.length > 0) {
        const boundaries = [...new Set(groupStarts), body.length]
        const nextBody: string[] = []
        const nextInsets: number[] = []
        const lineMap = new Map<number, number>()
        for (let group = boundaries.length - 2; group >= 0; group -= 1) {
          const from = boundaries[group] ?? 0
          const to = boundaries[group + 1] ?? body.length
          for (let line = from; line < to; line += 1) {
            lineMap.set(line, nextBody.length)
            nextBody.push(body[line] ?? '')
            nextInsets.push(insets[line] ?? 0)
          }
        }
        body.length = 0
        body.push(...nextBody)
        insets.length = 0
        insets.push(...nextInsets)
        const remapped = spans.map((span) => {
          const mapped = Array.from({ length: span.end - span.start }, (_, offset) => {
            return lineMap.get(span.start + offset) ?? span.start + offset
          })
          return {
            ...span,
            start: mapped.length === 0 ? span.start : Math.min(...mapped),
            end: mapped.length === 0 ? span.end : Math.max(...mapped) + 1,
          }
        })
        spans.splice(0, spans.length, ...remapped)
      }
    }
    if (useCache) {
      timeline = empty || reverse ? null : {
        messages: state.messages, width, editorial, focus: state.focusCard, hover: cardHover,
        expand: state.expandTools, expanded: state.expandedCards, body, insets, spans, ends,
      }
    }
    return { body, insets, spans, ends, treeOpen }
  }

  function renderTranscriptComponent(state: ViewState, box: LayoutBox): string[] {
    const reverse = box.direction === 'reverse'
    const width = componentWidth(box)
    const height = terminal.rows
    const editorial = theme.editorial && width >= 36 && height >= 12
    const modal = state.modal
    const ask = state.ask
    const bodyGap = state.messages.length > 0 ? 1 : 0
    const backHeight = state.scroll > 0 && modal === null && ask === null ? 1 : 0
    const baseHeight = box.height + backHeight
    const { body, insets, spans, treeOpen } = buildTimelineBody(
      state, width, editorial, reverse, baseHeight, bodyGap,
    )
    const appendBody = (line: string, insetValue: number): void => {
      insets[body.length] = insetValue
      body.push(line)
    }
    const style = themeLayout.style
    const streamTimeline = style?.timelineStyle === 'stream'
    const inset = streamTimeline ? (width >= 64 ? 1 : 0) : (width >= 64 ? 3 : 1)
    const space = ' '.repeat(inset)
    const transientMargin = streamTimeline ? 0 : (width >= 64 ? 9 : 0)
    const appendTransientOpener = (): void => {
      if (streamTimeline || treeOpen || transientMargin === 0) return
      if (state.messages.length > 0 && layout.spacing === 1) appendBody('', Infinity)
      appendBody(timelineAgentOpener(width, editorial, transientMargin), Infinity)
    }
    if (state.compaction !== null) {
      if (streamTimeline) {
        if (state.messages.length > 0) appendBody('', Infinity)
        appendBody(`${space}${compactionLine(state, Math.max(4, width - inset))}`, Infinity)
      } else {
        const margin = transientMargin
        const gutter = ' '.repeat(margin)
        appendTransientOpener()
        appendBody(`${gutter}${theme.faint('│')}`, Infinity)
        appendBody(`${gutter}${theme.faint('└ ')}${compactionLine(state, width - margin - 2)}`, Infinity)
      }
    } else if (state.busy) {
      const frames = style?.spinnerFrames ?? (streamTimeline ? ['◇', '◇', '◇', '◈', '◆', '◈'] : ['-', '\\', '|', '/'])
      const frame = frames[Math.floor(state.status.elapsedMs / 160) % frames.length] ?? frames[0] ?? '◇'
      const working = fillFormat(layout.workingFormat, {
        time: formatDuration(state.status.elapsedMs),
        tokens: formatTokens(state.status.tokens),
      })
      const painted = paintWorking(working, state.animationFrame, theme)
      if (streamTimeline) {
        if (state.messages.length > 0) appendBody('', Infinity)
        appendBody(`${space}${theme.accent(frame)} ${painted}`, inset + 2)
      } else {
        const margin = transientMargin
        const gutter = ' '.repeat(margin)
        appendTransientOpener()
        appendBody(`${gutter}${theme.faint('│')}`, Infinity)
        appendBody(`${gutter}${theme.faint('└ ')}${theme.accent(frame)} ${painted}`, margin + 4)
      }
    }
    if (state.tasks.length > 0 && !modal && !ask) {
      const taskPrefix = streamTimeline ? space : ' '.repeat(transientMargin)
      const taskRoom = Math.max(4, width - taskPrefix.length)
      for (const line of taskLines(state, taskRoom)) {
        appendBody(`${taskPrefix}${line}`, Infinity)
      }
    }
    if (notice?.area === 'tree' && !modal && !ask && !state.scroll) {
      const overflow: TextOverflowMode = themeLayout.style?.textOverflow ?? 'wrap'
      if (streamTimeline) {
        for (const line of fitLines(notice.text, Math.max(1, width - inset), overflow)) {
          appendBody(`${space}${theme.accent(line)}`, Infinity)
        }
      } else {
        const margin = width >= 64 ? 9 : 0
        const wrapped = fitLines(notice.text, Math.max(1, width - margin - 2), overflow)
        wrapped.forEach((line, index) => {
          const lead = index === 0 ? theme.faint('└ ') : '  '
          appendBody(`${' '.repeat(margin)}${lead}${theme.accent(line)}`, Infinity)
        })
      }
    }
    const previewMax = Math.max(0, body.length - baseHeight)
    maxWheelScroll = previewMax === 0 ? 0 : body.length - Math.max(1, baseHeight - 1)
    const scrolled = modal === null && Math.min(state.scroll, previewMax) > 0
    const bodyHeight = Math.max(1, baseHeight - (scrolled ? 1 : 0))
    const maxScroll = Math.max(0, body.length - bodyHeight)
    const offset = modal === null ? Math.min(state.scroll, maxScroll) : 0
    const startIndex = Math.max(0, body.length - offset - bodyHeight)
    const end = body.length - offset
    const visible = body.slice(startIndex, end)
    while (visible.length < bodyHeight) visible.push('')
    selectionInsets = insets.slice(startIndex, end)
    if (modal === null) {
      scrollbarSpans.push({
        target: 'content',
        column: box.x + box.width,
        row: box.y + 1,
        height: bodyHeight,
        total: body.length,
        offset: startIndex,
      })
      contentColumns = { left: box.x + 1, right: box.x + box.width }
    }
    if (!modal && !ask) {
      cardHits = spans.flatMap(({ id, start, end: spanEnd }) => {
        const from = Math.max(start, startIndex)
        const to = Math.min(spanEnd, startIndex + bodyHeight)
        if (to <= from) return []
        return [{
          id,
          start: box.y + 1 + (from - startIndex),
          end: box.y + (to - startIndex),
        }]
      })
    }
    return visible.slice(0, box.height)
  }

  function placeSegment(canvas: string[], box: LayoutBox, lines: readonly string[]): void {
    for (let index = 0; index < box.height; index += 1) {
      const row = box.y + index
      if (row < 0 || row >= canvas.length) continue
      const segment = lines[index] ?? ''
      const visible = textWidth(stripAnsi(segment))
      const fitted = visible > box.width
        ? segment
        : `${segment}${' '.repeat(Math.max(0, box.width - visible))}`
      const existing = canvas[row] ?? ''
      const existingWidth = textWidth(stripAnsi(existing))
      const gap = Math.max(0, box.x - existingWidth)
      canvas[row] = `${existing}${' '.repeat(gap)}${fitted}`
    }
  }

  function layoutFrameLines(state: ViewState): string[] {
    const scrollReserve = layout.scrollbar === 'hidden' ? 0 : 1
    const screenWidth = Math.max(1, terminal.columns)
    const screenHeight = terminal.rows
    const width = Math.max(1, screenWidth - scrollReserve)
    if (screenHeight < MIN_USABLE_ROWS && state.modal !== null) {
      const copy = copyFor(layout.language)
      const message = truncate(copy.terminalTooSmall(MIN_USABLE_ROWS), screenWidth)
      return [
        theme.bold(message),
        ...Array.from({ length: Math.max(0, screenHeight - 1) }, () => ''),
      ]
    }
    noticePlaced = false
    cardHits = []
    componentHits = []
    listHits = []
    modalSelectSpans = []
    cellHits = []
    tabHits = []
    searchRow = 0
    actionRow = 0
    inputRow = 0
    scrollbarSpans = []
    bottomRow = 0
    statusHits = { row: 0, mode: { start: 0, end: 0 }, model: null, effort: null }
    if (state.setup !== null) return setupLines(state, width, screenHeight)
    if (state.transcript) return transcriptLines(state, width, screenHeight)
    contentColumns = null

    const measure = (component: string, availableWidth: number): { width: number; height: number } => {
      const definition = componentDefinitions.get(component)
      const contentWidth = Math.max(1, availableWidth - scrollReserve)
      if (definition !== undefined) {
        return { width: 1, height: definition.measure(state, contentWidth) }
      }
      const contributed = contributionComponents.get(component)
      if (contributed === undefined) return { width: 0, height: 0 }
      const lines = contributed.body.split('\n').length +
        1 +
        (contributed.actions !== undefined && contributed.actions.length > 0 ? 1 : 0)
      return {
        width: Math.max(1, contentWidth),
        height: Math.min(200, contributed.height ?? lines),
      }
    }
    const result: LayoutResult = computeLayout(themeLayout, screenWidth, screenHeight, measure)
    const canvas = Array.from({ length: screenHeight }, () => '')
    const values = layoutValues(state)
    for (const box of result.boxes) {
      if (box.type === 'line') {
        if (notice !== null && (box.template ?? '').includes('{notification}')) {
          noticePlaced = true
        }
        const text = renderLayoutTemplate(box.template ?? '', box.width, values)
        const styled = styleLine(text, box.style)
        placeSegment(canvas, box, [styled])
        continue
      }
      const component = box.component ?? ''
      const definition = componentDefinitions.get(component)
      let lines: string[]
      if (definition === undefined) {
        const contributed = contributionComponents.get(component)
        if (contributed === undefined) {
          lines = []
        } else {
          const width = componentWidth(box)
          const clean = (value: string): string =>
            stripAnsi(value).replace(/\p{Cc}/gu, ' ')
          const overflow: TextOverflowMode = themeLayout.style?.textOverflow ?? 'wrap'
          lines = fitLines(clean(contributed.title), width, overflow).map((l) => theme.accent(l))
          for (const bodyLine of contributed.body.split('\n')) {
            for (const wrapped of fitLines(clean(bodyLine), width, overflow)) {
              lines.push(theme.muted(wrapped))
            }
          }
          if (contributed.actions !== undefined && contributed.actions.length > 0) {
            let cursor = box.x
            const labels: string[] = []
            for (const action of contributed.actions) {
              const label = `[${clean(action.label)}]`
              const labelWidth = textWidth(label)
              if (cursor - box.x + labelWidth > width) break
              const end = cursor + labelWidth
              componentHits.push({
                row: box.y + lines.length + 1,
                start: cursor,
                end,
                componentId: component,
                actionId: action.id,
              })
              labels.push(
                hoverKey === `component:${component}:${action.id}`
                  ? theme.selection(theme.bold(label))
                  : theme.accent(label),
              )
              cursor = end + 1
            }
            if (labels.length > 0) lines.push(labels.join(' '))
          }
        }
      } else {
        lines = definition.render(state, box)
      }
      placeSegment(canvas, box, lines)
    }
    const final = canvas.slice(0, screenHeight)
    return hoverKey?.startsWith('link:') ? final.map(paintHoveredLink) : final
  }

  function frameLines(state: ViewState): string[] {
    return layoutFrameLines(state)
  }

  function componentMeasureLines(
    state: ViewState,
    component: string,
    availableWidth: number,
    scrollReserve: number,
  ): { width: number; height: number } {
    const definition = componentDefinitions.get(component)
    const contentWidth = Math.max(1, availableWidth - scrollReserve)
    if (definition !== undefined) {
      return { width: 1, height: definition.measure(state, contentWidth) }
    }
    const contributed = contributionComponents.get(component)
    if (contributed === undefined) return { width: 0, height: 0 }
    const lines = contributed.body.split('\n').length +
      1 +
      (contributed.actions !== undefined && contributed.actions.length > 0 ? 1 : 0)
    return {
      width: Math.max(1, contentWidth),
      height: Math.min(200, contributed.height ?? lines),
    }
  }

  function renderComponentBox(state: ViewState, box: LayoutBox): string[] {
    const component = box.component ?? ''
    const definition = componentDefinitions.get(component)
    if (definition !== undefined) return definition.render(state, box)
    const contributed = contributionComponents.get(component)
    if (contributed === undefined) return []
    const width = componentWidth(box)
    const clean = (value: string): string =>
      stripAnsi(value).replace(/\p{Cc}/gu, ' ')
    const overflow: TextOverflowMode = themeLayout.style?.textOverflow ?? 'wrap'
    const lines = fitLines(clean(contributed.title), width, overflow).map((l) => theme.accent(l))
    for (const bodyLine of contributed.body.split('\n')) {
      for (const wrapped of fitLines(clean(bodyLine), width, overflow)) {
        lines.push(theme.muted(wrapped))
      }
    }
    if (contributed.actions !== undefined && contributed.actions.length > 0) {
      let cursor = box.x
      const labels: string[] = []
      for (const action of contributed.actions) {
        const label = `[${clean(action.label)}]`
        const labelWidth = textWidth(label)
        if (cursor - box.x + labelWidth > width) break
        const end = cursor + labelWidth
        componentHits.push({
          row: box.y + lines.length + 1,
          start: cursor,
          end,
          componentId: component,
          actionId: action.id,
        })
        labels.push(
          hoverKey === `component:${component}:${action.id}`
            ? theme.selection(theme.bold(label))
            : theme.accent(label),
        )
        cursor = end + 1
      }
      if (labels.length > 0) lines.push(labels.join(' '))
    }
    return lines
  }

  const CLASSIC_HIDDEN_COMPONENTS = new Set(['transcript', 'message-gap', 'back-to-bottom'])

  function classicChromeNode(node: LayoutNode): LayoutNode | null {
    if (node.type === 'component') {
      return CLASSIC_HIDDEN_COMPONENTS.has(node.component) ? null : node
    }
    if (node.type === 'line') return node
    if (node.type === 'split') {
      const selected = terminal.columns >= node.when.minWidth ? node.wide : node.narrow
      const inner = classicChromeNode(selected)
      if (inner === null) return null
      return {
        ...inner,
        ...(node.grow === undefined ? {} : { grow: node.grow }),
        ...(node.width === undefined ? {} : { width: node.width }),
        ...(node.height === undefined ? {} : { height: node.height }),
      }
    }
    if (node.type === 'column') {
      const children = node.children
        .map((child) => classicChromeNode(child))
        .filter((child): child is LayoutNode => child !== null)
      if (children.length === 0) return null
      return { ...node, children }
    }
    const children: LayoutNode[] = []
    let hasContent = false
    for (const child of node.children) {
      const transformed = classicChromeNode(child)
      if (transformed !== null) {
        hasContent = true
        children.push(transformed)
        continue
      }
      if ((child.grow ?? 0) > 0) {
        // Keep the flexible slot so fixed-width siblings stay where they were.
        children.push({ type: 'line', template: '', grow: child.grow ?? 1 })
      }
    }
    if (!hasContent) return null
    return { ...node, children }
  }

  function classicChromeLines(state: ViewState): string[] {
    const screenWidth = Math.max(1, terminal.columns)
    if (classicChromeSource !== themeLayout || classicChromeWidth !== screenWidth) {
      const root = classicChromeNode(themeLayout.root)
      classicChromeSource = themeLayout
      classicChromeWidth = screenWidth
      classicChromeCache = root === null
        ? null
        : { version: 1, name: themeLayout.name, root }
    }
    if (classicChromeCache === null) return []
    const scrollReserve = layout.scrollbar === 'hidden' ? 0 : 1
    const measure = (component: string, availableWidth: number): { width: number; height: number } =>
      componentMeasureLines(state, component, availableWidth, scrollReserve)
    const height = layoutNaturalHeight(classicChromeCache, screenWidth, measure)
    if (height <= 0) return []
    noticePlaced = false
    cardHits = []
    componentHits = []
    listHits = []
    modalSelectSpans = []
    cellHits = []
    tabHits = []
    searchRow = 0
    actionRow = 0
    inputRow = 0
    scrollbarSpans = []
    bottomRow = 0
    statusHits = { row: 0, mode: { start: 0, end: 0 }, model: null, effort: null }
    const result: LayoutResult = computeLayout(classicChromeCache, screenWidth, height, measure)
    const canvas = Array.from({ length: height }, () => '')
    const values = layoutValues(state)
    for (const box of result.boxes) {
      if (box.type === 'line') {
        if (notice !== null && (box.template ?? '').includes('{notification}')) {
          noticePlaced = true
        }
        const text = renderLayoutTemplate(box.template ?? '', box.width, values)
        const styled = styleLine(text, box.style)
        placeSegment(canvas, box, [styled])
        continue
      }
      const lines = renderComponentBox(state, box)
      placeSegment(canvas, box, lines)
    }
    return canvas.slice(0, height)
  }

  function classicTransientLines(
    state: ViewState,
    width: number,
    includeNotice: boolean,
    treeOpen: boolean,
  ): string[] {
    const lines: string[] = []
    const margin = width >= 64 ? 9 : 0
    const gutter = ' '.repeat(margin)
    const editorial = theme.editorial && width >= 36 && terminal.rows >= 12
    const appendOpener = (): void => {
      if (treeOpen || margin === 0) return
      if (state.messages.length > 0 && layout.spacing === 1) lines.push('')
      lines.push(timelineAgentOpener(width, editorial, margin))
    }
    if (state.compaction !== null) {
      appendOpener()
      lines.push(
        `${gutter}${theme.faint('│')}`,
        `${gutter}${theme.faint('└ ')}${compactionLine(state, width - margin - 2)}`,
      )
    } else if (state.busy) {
      const frames = ['-', '\\', '|', '/']
      const frame = frames[Math.floor(state.status.elapsedMs / 1000) % frames.length] ?? '-'
      const working = fillFormat(layout.workingFormat, {
        time: formatDuration(state.status.elapsedMs),
        tokens: formatTokens(state.status.tokens),
      })
      const painted = paintWorking(working, state.animationFrame, theme)
      appendOpener()
      lines.push(
        `${gutter}${theme.faint('│')}`,
        `${gutter}${theme.faint('└ ')}${theme.accent(frame)} ${painted}`,
      )
    }
    if (state.tasks.length > 0) {
      const taskRoom = Math.max(4, width - margin)
      for (const line of taskLines(state, taskRoom)) {
        lines.push(`${gutter}${line}`)
      }
    }
    if (includeNotice && notice !== null) {
      lines.push(
        `${gutter}${theme.green(truncate(`✓ ${notice.text}`, Math.max(1, width - margin - 2)))}`,
      )
    }
    return lines
  }

  function renderClassic(state: ViewState): void {
    const columns = Math.max(1, terminal.columns)
    const rows = Math.max(1, terminal.rows)
    const resized = classicColumns !== 0 && (classicColumns !== columns || classicRows !== rows)
    classicColumns = columns
    classicRows = rows
    if (resized) {
      classicNeedsClear = true
      classicFullReset = true
    }

    const editorial = theme.editorial && columns >= 36 && rows >= 12
    let committedDesired: string[] = []
    let liveTranscript: string[] = []
    let treeOpen = false
    if (state.setup === null && !state.transcript) {
      const built = buildTimelineBody(
        state,
        columns,
        editorial,
        false,
        rows,
        state.messages.length > 0 ? 1 : 0,
      )
      treeOpen = built.treeOpen
      if (state.messages.length === 0) {
        classicCommittedCount = 0
        classicCommittedIds = []
        classicCommittedLines = []
        if ((!classicPreludeLocked || classicPreludeStale) && state.modal === null) {
          classicPrelude = [...built.body]
          classicPreludeLocked = true
          classicPreludeStale = false
        }
        committedDesired = [...classicPrelude]
        liveTranscript = []
        if (classicHadMessages) classicPreludeStale = true
        classicHadMessages = false
      } else {
        const firstLive = state.messages.findIndex((message) => !message.done)
        const doneCount = firstLive === -1 ? state.messages.length : firstLive
        const doneIds = state.messages.slice(0, doneCount).map((message) => message.id)
        const oldPrefix = classicCommittedIds.length <= doneIds.length &&
          classicCommittedIds.every((id, index) => doneIds[index] === id)
        if (!oldPrefix) {
          classicCommittedCount = 0
          classicCommittedIds = []
          classicCommittedLines = []
        }
        const overlay = state.modal !== null || state.ask !== null
        const previousCount = classicCommittedCount
        if (!overlay && doneCount > previousCount) {
          const prefixState: ViewState = {
            ...state,
            messages: state.messages.slice(0, previousCount),
          }
          const prefixBuilt = buildTimelineBody(
            prefixState,
            columns,
            editorial,
            false,
            rows,
            previousCount > 0 ? 1 : 0,
            false,
          )
          const startLine = previousCount === 0 ? 0 : prefixBuilt.body.length
          const endLine = built.ends[doneCount - 1]?.lines ?? 0
          classicCommittedLines = [...classicCommittedLines, ...built.body.slice(startLine, endLine)]
          classicCommittedCount = doneCount
          classicCommittedIds = doneIds
        }
        const doneLineEnd = doneCount > 0 ? built.ends[doneCount - 1]?.lines ?? 0 : 0
        liveTranscript = overlay ? [] : built.body.slice(doneLineEnd)
        committedDesired = [...classicPrelude, ...classicCommittedLines]
        classicHadMessages = true
      }
    } else {
      committedDesired = [...classicLedger]
    }

    const prefixMatches = committedDesired.length >= classicLedger.length &&
      classicLedger.every((line, index) => committedDesired[index] === line)
    const needsClear = classicNeedsClear
    classicNeedsClear = false
    const fullReset = classicFullReset
    classicFullReset = false
    let clear = needsClear || !prefixMatches
    let redrawOnly = false
    let newLines: string[]
    if (needsClear && prefixMatches && !fullReset && classicCovered.length === 0 &&
      committedDesired.length === classicLedger.length) {
      redrawOnly = true
      newLines = []
      classicLedger = committedDesired
    } else if (clear) {
      classicLedger = committedDesired
      newLines = committedDesired
      classicShownHistory = []
      classicCovered = []
      classicLiveHeight = 0
      classicLastLive = []
    } else {
      newLines = committedDesired.slice(classicLedger.length)
      classicLedger = committedDesired
    }

    const maxLive = Math.max(1, rows - 1)
    let liveLines: string[]
    if (state.setup !== null) {
      liveLines = setupLines(state, columns, maxLive).slice(0, maxLive)
    } else if (state.transcript) {
      liveLines = transcriptLines(state, columns, maxLive).slice(0, maxLive)
    } else {
      const chrome = classicChromeLines(state)
      const chromeLines = chrome.length > maxLive
        ? chrome.slice(chrome.length - maxLive)
        : chrome
      const tail = [
        ...liveTranscript,
        ...classicTransientLines(state, columns, !noticePlaced, treeOpen),
      ]
      const room = Math.max(0, maxLive - chromeLines.length)
      const visibleTail = tail.length > room ? tail.slice(tail.length - room) : tail
      liveLines = [...visibleTail, ...chromeLines]
    }

    const liveSame = liveLines.length === classicLastLive.length &&
      liveLines.every((line, index) => line === classicLastLive[index])
    const requested = classicScrollRequested
    classicScrollRequested = false
    const snap = requested || clear ||
      state.modal !== null || state.ask !== null || state.setup !== null || state.transcript
    const H_new = liveLines.length
    const H_old = classicLiveHeight
    if (!clear && newLines.length === 0 && H_new === H_old && liveSame && !requested) return

    const capacity = Math.max(0, rows - H_new - 1)
    let output = ''
    if (clear && redrawOnly) {
      output += '\x1b[2J\x1b[H'
      for (const line of classicShownHistory) output += `${line}\r\n`
      for (const line of liveLines) output += `${line}\r\n`
      if (H_new > 0) output += `\x1b[${H_new}A`
    } else if (clear) {
      output += '\x1b[2J\x1b[H'
      for (const line of newLines) output += `${line}\r\n`
      for (const line of liveLines) output += `${line}\r\n`
      if (H_new > 0) output += `\x1b[${H_new}A`
      classicShownHistory = capacity > 0 ? newLines.slice(-capacity) : []
      classicCovered = []
    } else if (newLines.length > 0) {
      output += '\x1b[J'
      const restored = classicCovered.flat()
      classicCovered = []
      for (const line of restored) output += `${line}\r\n`
      for (const line of newLines) output += `${line}\r\n`
      for (const line of liveLines) output += `${line}\r\n`
      if (H_new > 0) output += `\x1b[${H_new}A`
      const combined = [...classicShownHistory, ...restored, ...newLines]
      classicShownHistory = capacity > 0 ? combined.slice(-capacity) : []
    } else if (H_new === H_old) {
      output += '\x1b[J'
      for (const line of liveLines) output += `${line}\r\n`
      if (H_new > 0) output += `\x1b[${H_new}A`
    } else if (H_new > H_old) {
      // Grow upward over visible history without scrolling native scrollback;
      // the covered lines go on a stack so a later shrink restores them.
      const delta = H_new - H_old
      const k = Math.min(delta, classicShownHistory.length)
      if (k > 0) {
        classicCovered.unshift(classicShownHistory.slice(-k))
        classicShownHistory = classicShownHistory.slice(0, -k)
        output += `\x1b[${k}A`
      }
      output += '\r\x1b[J'
      for (const line of liveLines) output += `${line}\r\n`
      if (H_new > 0) output += `\x1b[${H_new}A`
      if (classicShownHistory.length > capacity) {
        classicShownHistory = capacity > 0 ? classicShownHistory.slice(-capacity) : []
      }
    } else {
      const delta = H_old - H_new
      const restored: string[] = []
      let remaining = delta
      while (remaining > 0 && classicCovered.length > 0) {
        const chunk = classicCovered[0]
        if (chunk === undefined) break
        const take = Math.min(remaining, chunk.length)
        restored.push(...chunk.slice(0, take))
        const rest = chunk.slice(take)
        if (rest.length === 0) classicCovered.shift()
        else classicCovered[0] = rest
        remaining -= take
      }
      output += '\x1b[J'
      for (const line of restored) output += `${line}\r\n`
      for (const line of liveLines) output += `${line}\r\n`
      if (H_new > 0) output += `\x1b[${H_new}A`
      classicShownHistory = [...classicShownHistory, ...restored]
    }
    classicLiveHeight = H_new
    classicLastLive = [...liveLines]
    // Ask terminals that support xterm mode 80 to follow the live output back
    // to the bottom; unsupported terminals ignore the private mode.
    if (snap) output = `\x1b[?80h${output}\x1b[?80l`
    if (output.length > 0) terminal.write(output)
  }

  function repaintCurrent(): void {
    if (lastState === null || mode === null) return
    if (mode === 'fullscreen') renderFrame(lastState)
    else renderClassic(lastState)
  }

  function scrollbarShown(span: ScrollbarSpan, includeHover = false): boolean {
    if (layout.scrollbar === 'hidden') return false
    if (layout.scrollbar === 'always') return span.height > 0
    if (span.total <= span.height) return false
    if (layout.scrollbar === 'overflow') return true
    if (includeHover && hoverKey === 'scrollbar') return true
    return Date.now() - lastScrollAt < 5_000
  }

  function scrollbarMetrics(span: ScrollbarSpan): ScrollbarMetrics {
    const track = span.height
    const thumb = Math.max(
      1,
      Math.min(track, Math.round((track * span.height) / Math.max(1, span.total))),
    )
    const maxOffset = Math.max(0, span.total - span.height)
    const travel = Math.max(0, track - thumb)
    const ratio = maxOffset === 0 ? 0 : span.offset / maxOffset
    const thumbStart = travel === 0 ? 0 : clamp(Math.round(ratio * travel), 0, travel)
    return { thumb, maxOffset, travel, thumbStart }
  }

  function scrollbarAt(
    x: number,
    y: number,
  ): {
    readonly span: ScrollbarSpan
    readonly metrics: ScrollbarMetrics
    readonly local: number
    readonly onThumb: boolean
  } | null {
    if (mode !== 'fullscreen') return null
    for (const span of scrollbarSpans) {
      if (x !== (span.column ?? terminal.columns)) continue
      if (y < span.row || y >= span.row + span.height) continue
      if (!scrollbarShown(span, true)) continue
      const metrics = scrollbarMetrics(span)
      const local = y - span.row
      return {
        span,
        metrics,
        local,
        onThumb: local >= metrics.thumbStart && local < metrics.thumbStart + metrics.thumb,
      }
    }
    return null
  }

  function scrollForThumbStart(
    span: ScrollbarSpan,
    metrics: ScrollbarMetrics,
    thumbStart: number,
  ): number {
    const topOffset =
      metrics.travel === 0 || metrics.maxOffset === 0
        ? 0
        : clamp(
            Math.round((thumbStart / metrics.travel) * metrics.maxOffset),
            0,
            metrics.maxOffset,
          )
    return span.target === 'content' ? metrics.maxOffset - topOffset : topOffset
  }

  function drawScrollbars(): string {
    let output = ''
    const rows: number[] = []
    const hovered = hoverKey === 'scrollbar'
    const thumbCell = hovered
      ? theme.page(theme.selection(theme.bold('█')))
      : theme.page(theme.muted('█'))
    const trackCell = hovered
      ? theme.page(theme.faint(theme.hover('│')))
      : theme.page(theme.faint('│'))
    for (const span of scrollbarSpans) {
      const column = span.column ?? terminal.columns
      if (column <= 0 || !scrollbarShown(span, true)) continue
      const metrics = scrollbarMetrics(span)
      for (let index = 0; index < span.height; index += 1) {
        const position = span.row + index
        const isThumb =
          index >= metrics.thumbStart && index < metrics.thumbStart + metrics.thumb
        output += `\x1b[${position};${column}H${isThumb ? thumbCell : trackCell}`
        rows.push(position)
      }
    }
    for (const row of scrollbarRows) {
      for (const span of scrollbarSpans) {
        const column = span.column ?? terminal.columns
        if (!rows.includes(row) && column > 0 && row >= span.row && row < span.row + span.height) {
          output += `\x1b[${row};${column}H${theme.page(' ')}`
          rows.push(row)
        }
      }
    }
    scrollbarRows = rows
    return output
  }

  function renderFrame(state: ViewState, prefix = ''): void {
    if (terminal.columns !== frameWidth || terminal.rows !== frameHeight) {
      selection = null
      prefix += '\x1b[2J\x1b[H'
      previousFrame = []
      frameWidth = terminal.columns
      frameHeight = terminal.rows
    }

    const frame = frameLines(state)
    if (theme.editorial) while (frame.length < terminal.rows) frame.push('')
    baseFrame = frame.map((line) => theme.page(line + ' '.repeat(Math.max(0, terminal.columns - textWidth(stripAnsi(line))))))
    linkHits = baseFrame.flatMap((line, index) => linksInLine(line, index + 1))
    if (state.modal || state.setup || state.ask) selection = null
    presentFrame(prefix)
  }

  function presentFrame(output = ''): void {
    const lines = selection === null ? [...baseFrame] : baseFrame.map((line, index) => {
      const overlay = selection?.overlays.get(index + 1)
      return overlay ? line + overlay : line
    })
    if (notice && !noticePlaced && notice.area !== 'tree' && !lastState?.modal && !lastState?.setup && !lastState?.ask) {
      const row = notice.area === 'input' ? inputRow : notice.area === 'status' ? statusHits.row : notice.area
      const line = lines[row - 1]
      if (line !== undefined) {
        const width = Math.max(1, terminal.columns - 2)
        const text = truncate(`✓ ${notice.text}`, width)
        const gap = textWidth(text) + 2
        const plain = stripAnsi(baseFrame[row - 1] ?? '')
        const start = plain.search(new RegExp(` {${gap},}`))
        const column = start < 0 ? Math.max(1, width - textWidth(text)) : textWidth(plain.slice(0, start)) + 2
        lines[row - 1] = line + `\x1b[${column}G` + theme.green(text)
      }
    }

    for (let index = 0; index < lines.length; index += 1) {
      if (!fullRepaint && lines[index] === previousFrame[index]) continue
      output += `\x1b[${index + 1};1H\x1b[K${lines[index]}`
    }
    if (lines.length < terminal.rows) output += `\x1b[${lines.length + 1};1H\x1b[J`
    output += drawScrollbars()
    if (output) terminal.write(`\x1b[?2026h${output}\x1b[?2026l`)

    previousFrame = lines
  }

  function hoverTarget(x: number, y: number): string | null {
    if (mode !== 'fullscreen') return null

    if (lastState !== null && lastState.ask !== null) {
      for (const hit of listHits) {
        if (hit.area === 'ask' && hit.row === y) return `ask:${hit.index}`
      }
      if (actionRow > 0 && y === actionRow) return 'action'
      return null
    }

    if (scrollbarAt(x, y) !== null) return 'scrollbar'

    if (actionRow > 0 && y === actionRow) return 'action'

    for (const hit of cellHits) {
      if (hit.row === y && x - 1 >= hit.start && x - 1 < hit.end) return `cell:${hit.index}`
    }

    for (const hit of listHits) {
      if (hit.row === y) return `${hit.area}:${hit.index}`
    }

    for (const tab of tabHits) {
      if (tab.row === y && x - 1 >= tab.start && x - 1 < tab.end) return `tab:${tab.index}`
    }

    const column = x - 1
    for (const hit of linkHits) {
      if (hit.row === y && column >= hit.start && column < hit.end) return `link:${hit.url}`
    }

    for (const hit of cardHits) {
      if (y >= hit.start && y <= hit.end) return `card:${hit.id}`
    }

    for (const hit of componentHits) {
      if (hit.row === y && x - 1 >= hit.start && x - 1 < hit.end) {
        return `component:${hit.componentId}:${hit.actionId}`
      }
    }

    if (bottomRow > 0 && y === bottomRow) return 'bottom'

    if (
      statusHits.row > 0 &&
      lastState !== null &&
      lastState.modal === null &&
      y === statusHits.row
    ) {
      if (column >= statusHits.mode.start && column < statusHits.mode.end) return 'mode'
      if (
        statusHits.model !== null &&
        column >= statusHits.model.start &&
        column < statusHits.model.end
      ) {
        return 'model'
      }
      if (
        statusHits.effort !== null &&
        column >= statusHits.effort.start &&
        column < statusHits.effort.end
      ) {
        return 'effort'
      }
    }

    return null
  }

  function dismissNotice(): void {
    if (noticeTimer !== null) clearTimeout(noticeTimer)
    noticeTimer = null
    notice = null
  }

  function showNotice(text: string, area: 'tree' | 'input' | 'status' | number): void {
    dismissNotice()
    const clean = stripAnsi(text).replace(/\p{Cc}/gu, ' ')
    if (mode === null) {
      terminal.write(`${clean}\n`)
      return
    }
    notice = { text: clean, area }
    noticeTimer = setTimeout(() => {
      dismissNotice()
      repaintCurrent()
    }, 1500)
    repaintCurrent()
  }

  return {
    moveInputCursor(state, direction) {
      return moveComposerInputCursor(state, direction)
    },

    scrollLimit() {
      return maxWheelScroll
    },

    render(state) {
      if (lastState && (lastState.scroll !== state.scroll || lastState.transcriptScroll !== state.transcriptScroll ||
        lastState.transcript !== state.transcript || lastState.mode !== state.mode)) {
        selection = null
        dismissNotice()
      }
      if (lastState !== null && lastState.scroll !== state.scroll) {
        lastScrollAt = Date.now()
        if (scrollbarTimer !== null) clearTimeout(scrollbarTimer)
        scrollbarTimer = setTimeout(() => {
          scrollbarTimer = null
          if (lastState !== null && mode === 'fullscreen') renderFrame(lastState)
        }, 5_100)
      }
      lastState = state
      let prefix = ''
      if (mode !== state.mode) {
        if (mode === 'fullscreen') {
          if (mouseOn) {
            terminal.write(MOUSE_OFF)
            mouseOn = false
          }
          terminal.write(WRAP_ON)
          terminal.write(LEAVE_FULLSCREEN)
        } else if (mode === 'inline') {
          // Leaving classic: clear the live region before entering the
          // alternate screen; committed scrollback stays in the main buffer.
          terminal.write('\x1b[J')
          classicLiveHeight = 0
          classicLastLive = []
        }
        if (state.mode === 'fullscreen') {
          prefix = ENTER_FULLSCREEN
          cursorHidden = true
          prefix += WRAP_OFF
          if (layout.mouse && !mouseOn) {
            prefix += MOUSE_ON
            mouseOn = true
          }
          previousFrame = []
          frameWidth = 0
          frameHeight = 0
          hoverKey = null
          selection = null
        } else {
          // Classic stays in the native terminal buffer and keeps mouse
          // reporting off so terminal selection, copy/paste and scrolling work.
          prefix = `\x1b[?25l${WRAP_OFF}`
          cursorHidden = true
        }
        mode = state.mode
        if (state.mode === 'inline') {
          terminal.write(prefix)
          renderClassic(state)
          return
        }
        renderFrame(state, prefix)
        return
      }
      if (mode === 'fullscreen') renderFrame(state)
      else renderClassic(state)
    },

    redraw() {
      previousFrame = []
      if (lastState === null || mode === null) return
      if (mode === 'fullscreen') {
        renderFrame(lastState, '\x1b[2J\x1b[H')
        return
      }
      classicNeedsClear = true
      renderClassic(lastState)
    },

    scrollToBottom() {
      if (mode !== 'inline' || lastState === null) return
      classicScrollRequested = true
      classicLastLive = []
      renderClassic(lastState)
    },

    update(options) {
      timeline = null
      transcriptCache = null
      if (options.colors !== undefined) theme = createTheme(theme.enabled, options.colors)
      if (options.themeLayout !== undefined) themeLayout = options.themeLayout
      if (options.layout !== undefined) {
        layout = { ...layout, ...options.layout }
        const wanted = layout.mouse && mode === 'fullscreen'
        if (wanted !== mouseOn) {
          terminal.write(wanted ? MOUSE_ON : MOUSE_OFF)
          mouseOn = wanted
        }
      }

      previousFrame = []
      if (lastState !== null) this.render(lastState)
    },

    setVariables(variables) {
      const keys = Object.keys(variables)
      const previous = Object.keys(contributionVariables)
      if (
        keys.length === previous.length &&
        keys.every((key) => contributionVariables[key] === variables[key])
      ) {
        return
      }
      contributionVariables = { ...variables }
      timeline = null
      previousFrame = []
      repaintCurrent()
    },

    setComponents(components) {
      const next = new Map<string, UiComponentView>()
      for (const component of components) next.set(component.id, component)
      if (
        JSON.stringify([...contributionComponents.entries()]) ===
        JSON.stringify([...next.entries()])
      ) {
        return
      }
      contributionComponents = next
      timeline = null
      previousFrame = []
      repaintCurrent()
    },

    beginSelection(column, row) {
      this.clearSelection()
      if (mode !== 'fullscreen' || !lastState || lastState.modal || lastState.setup || lastState.ask) return false
      if (row === inputRow && inputRow > 0) {
        selection = new TextSelection([' '.repeat(inputInset) + inputText], [inputInset], row, column, row)
        return true
      }
      if (row === statusHits.row && row > 0) {
        selection = new TextSelection([baseFrame[row - 1] ?? ''], [], row, column, row)
        return true
      }
      const body = scrollbarSpans.find(span => span.target === 'content')
      const top = lastState.transcript ? 3 : body?.row ?? 0
      const height = lastState.transcript ? terminal.rows - 3 : body?.height ?? 0
      const left = contentColumns?.left ?? 1
      const right = contentColumns?.right ?? terminal.columns
      if (column < left || column > right || row < top || row >= top + height) return false
      selection = new TextSelection(baseFrame.slice(top - 1, top - 1 + height), selectionInsets, top, column, row)
      return true
    },

    dragSelection(column, row) {
      if (!selection?.dragging) return
      selection.move(column, row)
      presentFrame()
    },

    endSelection(column, row) {
      if (!selection?.dragging) return 'none'
      this.dragSelection(column, row)
      selection.dragging = false
      if (selection.text) return 'selected'
      const result = selection.moved ? 'none' : 'click'
      this.clearSelection()
      return result
    },

    selectedText() {
      return selection?.text ?? ''
    },

    notify(text, area) {
      showNotice(text, area)
    },

    selectionCopied() {
      const row = selection?.anchor.row ?? notice?.area ?? 'tree'
      selection = null
      showNotice(copyFor(layout.language).selectionCopied, row)
    },

    clearSelection() {
      if (!selection) return
      selection = null
      presentFrame()
    },

    hover(x, y) {
      if (mode !== 'fullscreen') return
      const next = hoverTarget(x, y)
      if (next === hoverKey) return
      hoverKey = next
      if (lastState !== null) renderFrame(lastState)
    },

    clearHover() {
      if (hoverKey === null) return
      hoverKey = null
      if (lastState !== null && mode === 'fullscreen') renderFrame(lastState)
    },

    hit(x, y) {
      if (mode !== 'fullscreen') return null
      if (bottomRow > 0 && y === bottomRow) return 'bottom'
      if (
        statusHits.row === 0 ||
        y !== statusHits.row ||
        lastState === null ||
        lastState.modal !== null ||
        lastState.ask !== null
      ) {
        return null
      }

      const column = x - 1
      if (column >= statusHits.mode.start && column < statusHits.mode.end) return 'mode'
      if (
        statusHits.model !== null &&
        column >= statusHits.model.start &&
        column < statusHits.model.end
      ) {
        return 'model'
      }
      if (
        statusHits.effort !== null &&
        column >= statusHits.effort.start &&
        column < statusHits.effort.end
      ) {
        return 'effort'
      }
      return null
    },

    hitLink(x, y) {
      if (mode !== 'fullscreen') return null
      const column = x - 1
      for (const hit of linkHits) {
        if (hit.row === y && column >= hit.start && column < hit.end) return hit.url
      }
      return null
    },

    hitCard(x, y) {
      if (mode !== 'fullscreen') return null
      if (x < 1) return null
      for (const hit of cardHits) {
        if (y >= hit.start && y <= hit.end) return hit.id
      }
      return null
    },

    hitList(x, y) {
      if (mode !== 'fullscreen') return null
      if (x < 1) return null
      for (const hit of listHits) {
        if (hit.row === y) return { area: hit.area, index: hit.index }
      }
      return null
    },

    hitCell(x, y) {
      if (mode !== 'fullscreen') return null
      if (x < 1) return null
      const column = x - 1
      for (const hit of cellHits) {
        if (hit.row === y && column >= hit.start && column < hit.end) return hit.index
      }
      return null
    },

    hitTab(x, y) {
      if (mode !== 'fullscreen') return null
      if (x < 1) return null
      for (const tab of tabHits) {
        if (tab.row === y && x - 1 >= tab.start && x - 1 < tab.end) return tab.index
      }
      return null
    },

    hitSearch(x, y) {
      if (mode !== 'fullscreen') return false
      return x > 0 && y === searchRow
    },

    hitAction(x, y) {
      if (mode !== 'fullscreen' || actionRow === 0 || x < 1) return false
      return y === actionRow
    },

    hitScrollbar(x, y) {
      if (lastState !== null && lastState.ask !== null) return null
      const hit = scrollbarAt(x, y)
      if (hit === null) return null
      if (hit.onThumb) {
        return {
          kind: 'thumb',
          target: hit.span.target,
          grabOffset: hit.local - hit.metrics.thumbStart,
        }
      }
      const thumbStart = clamp(
        hit.local - Math.floor(hit.metrics.thumb / 2),
        0,
        hit.metrics.travel,
      )
      return {
        kind: 'track',
        target: hit.span.target,
        scroll: scrollForThumbStart(hit.span, hit.metrics, thumbStart),
      }
    },

    dragScrollbar(target, y, grabOffset) {
      const span = scrollbarSpans.find(
        (entry) => entry.target === target && scrollbarShown(entry, true),
      )
      if (span === undefined) return null
      const metrics = scrollbarMetrics(span)
      const local = clamp(y - span.row, 0, Math.max(0, span.height - 1))
      const clampedGrab = clamp(grabOffset, 0, Math.max(0, metrics.thumb - 1))
      const thumbStart = clamp(local - clampedGrab, 0, metrics.travel)
      return scrollForThumbStart(span, metrics, thumbStart)
    },

    hitComponent(x, y) {
      if (mode !== 'fullscreen' || x < 1) return null
      const column = x - 1
      for (const hit of componentHits) {
        if (hit.row !== y) continue
        if (column < hit.start || column >= hit.end) continue
        return { componentId: hit.componentId, actionId: hit.actionId }
      }
      return null
    },

    hitVoice(x, y) {
      if (mode !== 'fullscreen' || x < 1 || voiceHit === null) return false
      const column = x - 1
      return y === voiceHit.row && column >= voiceHit.start && column < voiceHit.end
    },

    close() {
      timeline = null
      transcriptCache = null
      dismissNotice()
      if (scrollbarTimer !== null) clearTimeout(scrollbarTimer)
      if (mouseOn) {
        terminal.write(MOUSE_OFF)
        mouseOn = false
      }
      if (mode === 'fullscreen') {
        terminal.write(`${WRAP_ON}${LEAVE_FULLSCREEN}`)
      } else if (mode === 'inline') {
        // Classic clears only its live region; committed history stays in the
        // native scrollback and the shell prompt returns at the anchor line.
        terminal.write(`\x1b[J${WRAP_ON}\x1b[?25h`)
      } else if (cursorHidden) {
        terminal.write('\x1b[?25h')
      }
      cursorHidden = false
      hoverKey = null
      mode = null
    },
  }
}
