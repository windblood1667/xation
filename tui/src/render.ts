import type { ViewMessage, ViewState } from './store.ts'
import type { RendererOptions, Theme } from './theme.ts'
import { createTheme, DEFAULT_LAYOUT } from './theme.ts'
import type { LayoutOptions } from './theme.ts'
import { formatDuration, formatTokens, paintMetricText } from './format.ts'
import { renderMarkdown } from './markdown.ts'
import { commandSuggestions, isKnownCommand } from './commands.ts'
import { copyFor } from './copy.ts'
import { animateScan } from './animation.ts'
import { clampSelect, selectRows } from './select.ts'
import { TextSelection } from './text-selection.ts'
import { padToWidth, stripAnsi, textWidth, truncate, wrap, wrapCells } from './wrap.ts'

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
  update(options: Pick<RendererOptions, 'colors' | 'layout'>): void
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
  dragScrollbar(target: ScrollbarTarget, y: number, grabOffset: number): number | null
  scrollLimit(): number
  close(): void
}

interface ScrollbarSpan {
  readonly target: ScrollbarTarget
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

const ENTER_FULLSCREEN = '\x1b[?1049h\x1b[?25l'
const LEAVE_FULLSCREEN = '\x1b[?25h\x1b[?1049l'
const WRAP_OFF = '\x1b[?7l'
const WRAP_ON = '\x1b[?7h'
const MOUSE_ON = '\x1b[?1003h\x1b[?1006h'
const MOUSE_OFF = '\x1b[?1006l\x1b[?1003l'
const PREFIX_WIDTH = 2
const INTERRUPTED_ICON = '■'

function paintModalLine(
  modal: { readonly selected?: number; readonly dangerLines?: readonly number[] },
  line: string,
  index: number,
  theme: Theme,
  width: number,
  hovered = false,
  actionHovered = false,
): string {
  if (actionHovered) {
    const contentWidth = Math.max(1, width - 3)
    const visible = truncate(stripAnsi(line).trimStart(), Math.max(1, contentWidth - 4))
    return `  ${theme.selection(theme.bold(`▸ ${visible}`))}`
  }

  // selectRows 已经补齐宽度并上好底色，这里只加两格缩进，避免双重处理。
  if (line.includes('\x1b')) return `  ${line}`

  const chosen = modal.selected === index || hovered
  const contentWidth = Math.max(1, width - 3)
  const truncated = truncate(line, Math.max(1, contentWidth - 2))
  const visible = 2 + textWidth(truncated)
  const padding = ' '.repeat(Math.max(0, contentWidth - visible))
  const prefix = chosen ? theme.accent('> ') : '  '
  const text = `${prefix}${truncated}${padding}`
  const danger = modal.dangerLines?.includes(index) === true

  if (danger) {
    return `  ${modal.selected === index ? theme.selection(theme.bold(theme.red(text))) : theme.red(text)}`
  }
  if (modal.selected === index) return `  ${theme.selection(theme.bold(text))}`
  return hovered ? `  ${theme.hover(theme.bold(text))}` : `  ${text}`
}

function paintBand(text: string, width: number, theme: Theme, focused: boolean): string {
  const visible = textWidth(stripAnsi(text))
  const padding = ' '.repeat(Math.max(0, width - 1 - visible))
  return (focused ? theme.selection : theme.surface)(`${text}${padding}`)
}

function rolePrefix(message: ViewMessage, theme: Theme): string {
  switch (message.role) {
    case 'user':
      return theme.cyan('> ')
    case 'assistant':
      return theme.accent('· ')
    case 'thinking':
      return theme.faint('│ ')
    case 'tool':
      return theme.magenta('│ ')
    case 'agent':
      return theme.cyan('◇ ')
    case 'worked':
      return `${theme.faint('└ ')}${theme.accent('◆ ')}`
    case 'interrupted':
      return `${theme.faint('└ ')}${theme.accent(`${INTERRUPTED_ICON} `)}`
    case 'system':
      if (message.tone === 'error') return theme.red('! ')
      if (message.tone === 'success') return theme.green('✓ ')
      return theme.faint('· ')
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

export function createRenderer(
  terminal: Terminal,
  options: RendererOptions = {},
): Renderer {
  let theme = createTheme(options.color ?? true, options.colors)
  let layout: LayoutOptions = { ...DEFAULT_LAYOUT, ...options.layout }
  const fullRepaint = options.fullRepaint ?? process.platform === 'win32'

  let mode: ViewState['mode'] | null = null
  let lastState: ViewState | null = null
  const printed = new Map<string, number>()
  const ended = new Set<string>()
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
  let noticeTimer: ReturnType<typeof setTimeout> | null = null
  let notice: { text: string; area: 'tree' | 'input' | 'status' | number } | null = null
  let inputRow = 0
  let inputInset = 0
  let inputText = ''
  let frameWidth = 0
  let frameHeight = 0
  let promptVisible = false
  let atLineStart = true
  let lastModalKey = ''
  let inlineAskLines = 0
  let inlineAskKey = ''
  let inlineCursorHidden = false
  let mouseOn = false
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

  function setInlineCursor(hidden: boolean): void {
    if (hidden === inlineCursorHidden) return
    inlineCursorHidden = hidden
    terminal.write(hidden ? '\x1b[?25l' : '\x1b[?25h')
  }

  function clearPrompt(): void {
    if (!promptVisible) return
    terminal.write('\r\x1b[K')
    promptVisible = false
    atLineStart = true
  }

  function clearInlineAsk(): void {
    if (inlineAskLines === 0) return
    terminal.write(`\r\x1b[${inlineAskLines}A`)
    for (let index = 0; index < inlineAskLines; index += 1) {
      terminal.write('\x1b[2K\n')
    }
    terminal.write(`\x1b[${inlineAskLines}A`)
    inlineAskLines = 0
    inlineAskKey = ''
    promptVisible = false
    atLineStart = true
  }

  function printInlineAsk(state: ViewState, ask: NonNullable<ViewState['ask']>): void {
    const rows = selectRows(
      {
        options: ask.options.map((label) => ({ label })),
        index: ask.index,
        ...(ask.allowInput
          ? {
              input: {
                value: ask.secret ? '*'.repeat(ask.value.length) : ask.value,
                cursor: ask.cursor,
                placeholder: copyFor(layout.language).placeholders.answer,
              },
            }
          : {}),
        height: Math.max(1, terminal.rows - 8),
        width: Math.max(1, terminal.columns - 2),
      },
      theme,
    )

    if (!atLineStart) terminal.write('\n')
    const question = ask.question.split('\n')
    for (const line of question) terminal.write(`  ${theme.bold(line)}\n`)
    for (const row of rows) terminal.write(`  ${row.text}\n`)
    inlineAskLines = question.length + rows.length
    inlineAskKey = JSON.stringify(ask)
    if (ask.keepInput === true && !state.busy) {
      terminal.write(inlinePrompt(state, terminal.columns))
      promptVisible = true
      atLineStart = false
      return
    }
    promptVisible = false
    atLineStart = true
  }

  function reprintAll(state: ViewState): void {
    printed.clear()
    ended.clear()
    for (const message of state.messages) {
      if (message.text.length === 0) continue
      const text =
        message.role === 'system' &&
        (message.tone ?? 'info') === 'info' &&
        !message.text.includes('\x1b')
          ? paintMetricText(message.text, theme)
          : message.text
      terminal.write(`${rolePrefix(message, theme)}${text}\n`)
      printed.set(message.id, message.text.length)
      ended.add(message.id)
    }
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
    switch (status.phase) {
      case 'running': {
        const frame = ['◌', '◔', '◑', '◕'][state.animationFrame % 4] ?? '◌'
        return theme.accent(`${frame} ${truncate(labels.compacting, room)}`)
      }
      case 'done': return theme.green(`✓ ${truncate(message || labels.compacted, room)}`)
      case 'failed': return theme.yellow(`⚠ ${truncate(message || labels.compactionFailed, room)}`)
      case 'interrupted': return theme.muted(`■ ${truncate(message || labels.compactionInterrupted, room)}`)
    }
  }

  function renderInline(state: ViewState): void {
    clearPrompt()
    // 行内模式下，询问框自己持有光标；主输入行不再保留硬件光标。
    setInlineCursor(state.ask !== null)

    for (const message of state.messages) {
      const already = printed.get(message.id) ?? 0
      const rest = message.text.slice(already)

      if (rest.length > 0) {
        if (already === 0) terminal.write(rolePrefix(message, theme))
        const text =
          message.role === 'system' &&
          (message.tone ?? 'info') === 'info' &&
          !rest.includes('\x1b')
            ? paintMetricText(rest, theme)
            : rest
        terminal.write(text)
        printed.set(message.id, message.text.length)
        atLineStart = rest.endsWith('\n')
      }

      if (message.done && !ended.has(message.id) && message.text.length > 0) {
        terminal.write('\n')
        ended.add(message.id)
        atLineStart = true
      }
    }

    if (state.compaction && !state.modal && !state.ask) {
      if (!atLineStart) terminal.write('\n')
      terminal.write(compactionLine(state, terminal.columns - 1))
      promptVisible = true
      atLineStart = false
      return
    }

    const modalKey = state.modal === null ? '' : JSON.stringify(state.modal)
    if (state.modal !== null && modalKey !== lastModalKey) {
      if (!atLineStart) terminal.write('\n')
      terminal.write(`${theme.accent(`— ${state.modal.title} —`)}\n`)
      state.modal.lines.forEach((line, index) => {
        terminal.write(
          `${paintModalLine(state.modal as NonNullable<typeof state.modal>, line, index, theme, terminal.columns)}\n`,
        )
      })
      lastModalKey = modalKey
      atLineStart = true
    }
    if (state.modal === null) lastModalKey = ''

    const ask = state.ask
    if (ask !== null) {
      const askKey = JSON.stringify(ask)
      if (askKey !== inlineAskKey) {
        clearInlineAsk()
        printInlineAsk(state, ask)
      }
      if (ask.keepInput === true && !state.busy && !promptVisible) {
        terminal.write(inlinePrompt(state, terminal.columns))
        promptVisible = true
        atLineStart = false
      }
      return
    }
    if (inlineAskLines > 0) clearInlineAsk()

    const streaming = state.messages.some((message) => !message.done)

    if (!state.busy && !streaming) {
      if (!atLineStart) terminal.write('\n')
      terminal.write(inlinePrompt(state, terminal.columns))
      promptVisible = true
      atLineStart = false
    }
  }

  function inlinePrompt(state: ViewState, columns: number): string {
    const width = Math.max(4, columns - 1)
    const prompt = layout.prompt
    let window = state.input

    while (window.length > 0 && textWidth(prompt + window) > width) {
      window = window.slice(1)
    }

    return `${theme.accent(prompt)}${tintCommand(theme, window)}`
  }

  function inputLine(state: ViewState, width: number, cursorVisible = true, promptOverride?: string): string {
    const prompt = promptOverride ?? layout.prompt
    const text = state.input
    const room = Math.max(1, width - textWidth(prompt) - 2)
    const cursor = clamp(state.cursor, 0, text.length)

    let start = 0
    if (text.length > room) start = Math.max(0, cursor - room + 1)

    const windowText = text.slice(start, start + room)
    inputText = windowText
    const localCursor = clamp(cursor - start, 0, windowText.length)
    const before = windowText.slice(0, localCursor)
    const at = windowText.slice(localCursor, localCursor + 1) || ' '
    const after = windowText.slice(localCursor + 1)

    const command = /^(\/[A-Za-z]+)(?=$|\s)/.exec(text)
    const tokenLength = command !== null && isKnownCommand(command[1] ?? '') ? (command[1]?.length ?? 0) : 0
    const paint = (segment: string, absoluteStart: number): string => {
      if (tokenLength === 0) return segment
      const absoluteEnd = absoluteStart + segment.length
      if (absoluteEnd <= tokenLength) return theme.accent(segment)
      if (absoluteStart >= tokenLength) return segment
      const split = tokenLength - absoluteStart
      return `${theme.accent(segment.slice(0, split))}${segment.slice(split)}`
    }

    const body = cursorVisible
      ? `${theme.accent(prompt)}${paint(before, start)}${theme.reversed(at)}${paint(
          after,
          start + localCursor + 1,
        )}`
      : `${theme.accent(prompt)}${theme.dim(windowText)}`
    const used = textWidth(prompt + windowText) + 1
    const padding = Math.max(0, width - used)

    return `${body}${' '.repeat(padding)}`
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
    const modeText = state.status.mode
    const paintedMode = modeColor(theme, modeText)
    const statusHover = state.modal === null && state.ask === null ? hoverKey : null
    const left = ` ${statusHover === 'mode' ? theme.bold(paintedMode) : paintedMode}`
    const leftWidth = 1 + textWidth(modeText)

    type StatusItem = {
      key: 'cwd' | 'context' | 'effort' | 'tokens' | 'model'
      text: string
      width: number
    }
    const optional: StatusItem[] = []
    const required: StatusItem[] = []

    if (state.cwd.length > 0) {
      optional.push({
        key: 'cwd',
        text: theme.accent(state.cwd),
        width: textWidth(state.cwd),
      })
    }

    if (state.contextPct !== null) {
      const label = state.contextPct < 1 ? '<1' : String(state.contextPct)
      const text = `ctx ${label}%`
      required.push({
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
    required.push({
      key: 'effort',
      text: statusHover === 'effort' ? theme.bold(paintedEffort) : paintedEffort,
      width: textWidth(effortLabel),
    })

    if (state.sessionTokens > 0) {
      const text = `${formatTokens(state.sessionTokens)} tok`
      required.push({ key: 'tokens', text: theme.accent(text), width: textWidth(text) })
    }

    if (state.status.model.length > 0) {
      const label = truncate(state.status.model, 24)
      const painted = theme.cyan(label)
      required.push({
        key: 'model',
        text: statusHover === 'model' ? theme.bold(painted) : painted,
        width: textWidth(label),
      })
    }

    const included = new Set<StatusItem['key']>()
    let rightWidth = 0
    let requiredFullyIncluded = true

    for (const item of required) {
      const extra = (included.size === 0 ? 0 : 3) + item.width
      if (leftWidth + rightWidth + extra + 1 > width) {
        requiredFullyIncluded = false
        break
      }
      included.add(item.key)
      rightWidth += extra
    }

    if (requiredFullyIncluded) {
      for (const item of optional) {
        const extra = (included.size === 0 ? 0 : 3) + item.width
        if (leftWidth + rightWidth + extra + 1 > width) continue
        included.add(item.key)
        rightWidth += extra
      }
    }

    // 工作区路径展示时固定排在右对齐区最左侧；
    // 空间不足时优先保留上下文、思考强度、token 与模型，跳过路径。
    const ordered = [...optional, ...required].filter((item) => included.has(item.key))
    const gap = Math.max(1, width - leftWidth - rightWidth)
    let right = ''
    ordered.forEach((item, index) => {
      if (index > 0) right += ' · '
      right += item.text
    })

    let cursor = leftWidth + gap
    let model: { start: number; end: number } | null = null
    let effort: { start: number; end: number } | null = null
    ordered.forEach((item, index) => {
      if (index > 0) cursor += 3
      if (item.key === 'model') model = { start: cursor, end: cursor + item.width }
      if (item.key === 'effort') effort = { start: cursor, end: cursor + item.width }
      cursor += item.width
    })

    return {
      line: theme.surface(`${left}${' '.repeat(gap)}${right}`),
      mode: { start: 1, end: 1 + textWidth(modeText) },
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

    const title = setup.editingProvider ? `${copy.setup.editProvider} · ${setup.editingProvider}` : copy.setup.title
    const lines: string[] = ['', `  ${theme.bold('xation')}`, `  ${theme.accent(title)}`, '']
    const rowWidth = Math.max(1, width - 2)
    let hint = ''

    if (setup.phase === 'trust') {
      lines.push(`  ${theme.bold(copy.setup.trustTitle)}`, '')
      if ((setup.message ?? '').length > 0) lines.push(`  ${theme.accent(setup.message ?? '')}`, '')
      lines.push(`  ${theme.faint(copy.setup.trustBody)}`, '')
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
        lines.push(`  ${row.text}`)
        listHits.push({ area: 'setup', index: row.index, row: lines.length })
      }
      hint = copy.setup.selectConfirmExit
    }

    if (setup.phase === 'provider') {
      lines.push(`  ${theme.bold(copy.setup.chooseProvider)}`, '')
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
        lines.push(`  ${row.text}`)
        listHits.push({ area: 'setup', index: row.index, row: lines.length })
      }
      hint = copy.setup.selectConfirmExit
    }

    if (setup.phase === 'credentials') {
      lines.push(`  ${theme.bold(copy.setup.credentials)}  ${theme.faint(`${setup.fieldIndex + 1}/${setup.fields.length}`)}`, '')
      const labelWidth = Math.max(
        0,
        ...setup.fields.map((field) => textWidth(field.label)),
      )
      setup.fields.forEach((field, index) => {
        listHits.push({ area: 'setup', index, row: lines.length + 1 })
        const current = index === setup.fieldIndex
        const raw = current ? state.input : field.value
        const shown = field.secret ? '*'.repeat(raw.length) : raw
        const label = padToWidth(field.label, labelWidth)

        if (!current) {
          lines.push(`  ${theme.muted(label)}  ${theme.faint(shown)}`)
          return
        }

        const cursor = clamp(state.cursor, 0, shown.length)
        const before = shown.slice(0, cursor)
        const at = shown.slice(cursor, cursor + 1) || ' '
        const after = shown.slice(cursor + 1)
        lines.push(`  ${theme.accent('> ')}${label}  ${before}${theme.reversed(at)}${after}`)
      })
      if (setup.message !== null) lines.push('', `  ${theme.faint(setup.message)}`)
      hint = copy.setup.continueBack
    }

    if (setup.phase === 'review') {
      lines.push(`  ${theme.bold(copy.setup.credentials)}`, '')
      for (const field of setup.fields) {
        if (!field.secret) lines.push(`  ${field.label}  ${field.value}`)
      }
      lines.push('')
      for (const line of wrap(setup.message ?? '', Math.max(1, width - 4))) {
        if (lines.length >= height - 2) break
        lines.push(`  ${theme.accent(line)}`)
      }
      hint = setup.editingProvider ? copy.setup.confirmEdit : copy.setup.confirmProvider
    }

    if (setup.phase === 'testing') {
      lines.push(`  ${theme.bold(copy.setup.testing)}`, '')
      const frames = ['-', '\\', '|', '/']
      const frame = frames[Math.floor(Date.now() / 1000) % frames.length] ?? '-'
      lines.push(`  ${theme.accent(`${frame} ${copy.setup.testingMessage}`)}`)
      if (setup.message !== null) lines.push('', `  ${theme.faint(setup.message)}`)
      hint = copy.setup.wait
    }

    if (setup.phase === 'failed') {
      lines.push(`  ${theme.red(copy.setup.failed)}`, '')
      const detail = wrap(setup.message ?? copy.setup.failedDetail, Math.max(10, width - 4))
      for (const line of detail.slice(0, Math.max(1, height - 10))) {
        lines.push(`  ${theme.muted(line)}`)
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
        lines.push(`  ${row.text}`)
        listHits.push({ area: 'setup', index: row.index, row: lines.length })
      }
      hint = copy.setup.selectConfirmBack
    }

    while (lines.length < height - 1) lines.push('')
    lines.push(`  ${theme.faint(hint)}`)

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
    if (!cached) state.messages.forEach((message, index) => {
      if (index > 0) body.push('')
      const prefix = rolePrefix(message, theme)
      const paint =
        message.role === 'system' && (message.tone ?? 'info') === 'info'
          ? (line: string) =>
              line.includes('\x1b') ? line : paintMetricText(line, theme, theme.faint)
          : (line: string) => line
      const wrapped = wrap(message.text, Math.max(2, width - textWidth(stripAnsi(prefix))))
      wrapped.forEach((line, lineIndex) => {
        insets[body.length] = lineIndex === 0 ? textWidth(stripAnsi(prefix)) : 2
        body.push(lineIndex === 0 ? `${prefix}${paint(line)}` : `  ${paint(line)}`)
      })
    })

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

  function frameLines(state: ViewState): string[] {
    // 滚动条画在最右列；正文预留一列，避免覆盖该行最后一个字符。
    const width = Math.max(
      1,
      terminal.columns - (layout.scrollbar === 'hidden' ? 0 : 1),
    )
    const height = terminal.rows
    cardHits = []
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
    const tabSpans: Array<{
      readonly index: number
      readonly start: number
      readonly begin: number
      readonly end: number
    }> = []
    if (state.setup !== null) return setupLines(state, width, height)
    if (state.transcript) return transcriptLines(state, width, height)
    const editorial = theme.editorial && width >= 36 && height >= 12
    const copy = copyFor(layout.language)
    const inset = width >= 64 ? 3 : 1
    const space = ' '.repeat(inset)
    const measure = width - 2 * inset
    const lines: string[] = ['']
    const bodyRow = lines.length + 1

    const bodyGap = state.messages.length > 0 ? 1 : 0
    const capacity = Math.max(0, height - 9)
    const suggestionLimit = Math.min(layout.suggestionLimit, capacity)
    const suggestions =
      state.modal === null && state.ask === null && suggestionLimit > 0
        ? commandSuggestions(state.input, Number.POSITIVE_INFINITY, layout.language)
        : []
    const visibleSuggestions = Math.min(suggestions.length, suggestionLimit)
    const ask = state.ask
    const askQuestionLines = ask === null ? [] : ask.question.split('\n')
    const askHover = hoverIndex('ask')
    const askRows =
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
              height: Math.max(1, height - 8),
              width: Math.max(1, width - 2),
              ...(askHover === undefined ? {} : { hoverIndex: askHover }),
            },
            theme,
          )
    const keepInput = ask?.keepInput === true
    const askGapAfterQuestion =
      ask !== null && askQuestionLines.length > 0 && askRows.length > 0 ? 1 : 0
    const askGapBeforeFooter = ask === null ? 0 : 1
    const askSpacers = askGapAfterQuestion + askGapBeforeFooter
    const bottomHeight =
      ask === null
        ? 3
        : askQuestionLines.length + askRows.length + (keepInput ? 3 : 0) + askSpacers
    const modal = state.modal
    const panelLines: string[] = []
    if (modal !== null) {
      const marker =
        modal.tabFocus === 'content' &&
        modal.searchActive !== true &&
        (modal.selectCount ?? 0) === 0
          ? '▸ '
          : ''
      const titleText = `${marker}— ${modal.title} —`
      const titlePadding = ' '.repeat(Math.max(0, width - textWidth(titleText)))
      panelLines.push(theme.surface(`${theme.accent(titleText)}${titlePadding}`))
      const tabs = modal.tabs
      if (tabs !== undefined && tabs.length > 0) {
        const active = Math.max(0, Math.min(modal.tabIndex ?? 0, tabs.length - 1))
        const start = panelLines.length
        let cursor = 1
        const parts: string[] = []
        tabs.forEach((label, index) => {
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
          tabSpans.push({ index, start, begin: cursor, end: cursor + tabWidth })
          cursor += tabWidth + 1
        })
        panelLines.push(` ${parts.join(' ')}`)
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
        panelLines.push(`  ${theme.accent('/')} ${body}`)
        searchRow = panelLines.length - 1
      }
      modal.lines.forEach((line, index) => {
        const mapped = modal.selectIndices?.[index] ?? index
        const actionLine =
          modal.dismissible === true &&
          (modal.reserve ?? 0) > 0 &&
          index === modal.lines.length - 1
        const start = panelLines.length
        panelLines.push(
          paintModalLine(
            modal,
            line,
            index,
            theme,
            width,
            modalHover !== undefined && mapped === modalHover,
            actionLine && hoverKey === 'action',
          ),
        )
        if (index < selectCount) {
          modalSelectSpans.push({ index: mapped, start, end: panelLines.length })
        }
      })
    }
    const maxPanel = Math.max(
      1,
      height - 3 - bottomHeight - visibleSuggestions - bodyGap - 1,
    )
    let pinned = 0
    let reserve = 0
    let panelBodyHeight = 0
    if (modal !== null) {
      const chrome =
        1 +
        (modal.tabs !== undefined && modal.tabs.length > 0 ? 1 : 0) +
        (modal.search !== undefined ? 1 : 0)
      pinned = Math.max(0, Math.min(modal.pinned ?? chrome, panelLines.length))
      reserve = Math.max(0, Math.min(modal.reserve ?? 0, panelLines.length - pinned))
      if (pinned + reserve + 1 > maxPanel) {
        reserve = Math.max(0, Math.min(reserve, maxPanel - pinned - 1))
        if (pinned + reserve + 1 > maxPanel) pinned = Math.max(0, maxPanel - reserve - 1)
      }
      panelBodyHeight = Math.max(
        1,
        Math.min(Math.max(1, layout.panelHeight), maxPanel - pinned - reserve),
      )
    }
    const panelHeight = pinned + panelBodyHeight + reserve
    const baseHeight = Math.max(
      1,
      height -
        3 -
        lines.length +
        1 -
        bottomHeight -
        panelHeight -
        visibleSuggestions -
        bodyGap,
    )
    const empty = state.messages.every(item => item.role === 'system')
    const cardHover = hoverKey?.startsWith('card:') ? hoverKey : null
    const cached = !empty && timeline && timeline.width === width && timeline.editorial === editorial &&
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
    let body = cached?.body ?? []
    const insets = cached?.insets ?? []
    const spans = cached?.spans ?? []
    body.length = last?.lines ?? 0
    insets.length = body.length
    spans.length = last?.spans ?? 0
    function appendBody(line: string, inset: number): void {
      insets[body.length] = inset
      body.push(line)
    }
    let treeOpen = last?.treeOpen ?? false
    const agentOpener = (margin: number): string =>
      editorial
        ? space +
          theme.accent(padToWidth(copy.timeline.agent, margin - inset)) +
          theme.accent('◆ ')
        : theme.accent(padToWidth(copy.timeline.agent, margin)) +
          theme.accent('◆ ')

    if (editorial && layout.banner && empty && !modal) {
      const entry = (label: string, value: string): string => space + theme.accent(padToWidth(label, 11)) + truncate(value, Math.max(1, measure - 11))
      body.push('', entry(copy.empty.project, state.cwd || '.'),
        entry(copy.empty.model, state.status.model || copy.empty.notConfigured),
        entry(copy.empty.plugins, String(state.plugins.length)), '')
      if (baseHeight + bodyGap >= 12) body.push(entry(copy.empty.start, copy.empty.startHint),
        entry(copy.empty.appearance, copy.empty.appearanceHint),
        entry(copy.empty.sessions, copy.empty.sessionsHint), '')
    }
    if (!editorial && state.messages.length === 0 && layout.banner) {
      body = welcome(state, width)
    } else {
      const renderMessage = (message: ViewMessage, index: number): void => {
        if (message.role === 'user') treeOpen = false

        if (message.role === 'worked') {
          const margin = width >= 64 ? 9 : 0
          const gutter = ' '.repeat(margin)
          const available = Math.max(
            4,
            width - margin - 4 - (editorial ? inset : 0),
          )
          const wrapped = wrap(message.text, available)
          const paint = (line: string): string =>
            paintMetricText(line, theme, theme.faint)

          appendBody(`${gutter}${theme.faint('│')}`, Infinity)
          wrapped.forEach((line, lineIndex) => {
            if (lineIndex === 0) {
              appendBody(
                `${gutter}${theme.faint('└ ')}${theme.accent('◆ ')}${paint(line)}`,
                margin + 4,
              )
              return
            }
            appendBody(`${' '.repeat(margin + 4)}${paint(line)}`, margin + 4)
          })
          treeOpen = false
          return
        }

        if (message.role === 'interrupted') {
          const margin = width >= 64 ? 9 : 0
          const gutter = ' '.repeat(margin)
          const available = Math.max(
            4,
            width - margin - 4 - (editorial ? inset : 0),
          )
          const wrapped = wrap(message.text, available)
          const paint = (line: string): string =>
            paintMetricText(line, theme, theme.faint)
          if (!treeOpen && margin > 0) {
            if (index > 0 && layout.spacing === 1) body.push('')
            appendBody(agentOpener(margin), Infinity)
          }
          appendBody(`${gutter}${theme.faint('│')}`, Infinity)
          wrapped.forEach((line, lineIndex) => {
            if (lineIndex === 0) {
              appendBody(
                `${gutter}${theme.faint('└ ')}${theme.accent(`${INTERRUPTED_ICON} `)}${paint(line)}`,
                margin + 4,
              )
              return
            }
            appendBody(`${' '.repeat(margin + 4)}${paint(line)}`, margin + 4)
          })
          treeOpen = false
          return
        }

        if (message.role === 'system' && treeOpen) {
          const margin = width >= 64 ? 9 : 0
          const gutter = ' '.repeat(margin)
          const rail = `${gutter}${theme.faint('│ ')}`
          if (index > 0 && layout.spacing === 1) appendBody(rail, Infinity)
          const marker =
            message.tone === 'error'
              ? theme.red('▪ ')
              : message.tone === 'success'
                ? theme.green('▪ ')
                : theme.gray('▪ ')
          const prefix = `${gutter}${marker}`
          const available = Math.max(
            4,
            width - margin - PREFIX_WIDTH - (editorial ? inset : 0),
          )
          const paint = (line: string): string =>
            line.includes('\x1b') ? line : theme.faint(line)
          const wrapped = wrap(message.text, available)
          wrapped.forEach((line, lineIndex) => {
            appendBody(
              lineIndex === 0 ? `${prefix}${paint(line)}` : `${rail}${paint(line)}`,
              margin + PREFIX_WIDTH,
            )
          })
          return
        }

        const node = message.role !== 'user' && message.role !== 'system'
        const chain = node && treeOpen
        const margin = message.role !== 'system' && width >= 64 ? 9 : 0
        const gutter = ' '.repeat(margin)
        const rail = gutter + (node ? theme.faint('│ ') : '  ')
        const opensAgent = node && !chain && margin > 0
        if (node) treeOpen = true
        if (opensAgent) {
          if (index > 0 && layout.spacing === 1) body.push('')
          appendBody(agentOpener(margin), Infinity)
          if (layout.spacing === 1) appendBody(rail, Infinity)
        } else if (index > 0 && layout.spacing === 1) {
          appendBody(chain ? rail : '', Infinity)
        }
        const label = message.role === 'user' ? copy.timeline.user : ''
        const marker =
          node && margin
            ? theme.accent(
                message.role === 'assistant'
                  ? '◆ '
                  : message.role === 'tool'
                    ? '├ '
                    : '◇ ',
              )
            : rolePrefix(message, theme)
        const prefix = editorial && margin
          ? space + theme.accent(padToWidth(label, margin - inset)) + (message.role === 'user' ? '  ' : marker)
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

        if (message.role === 'assistant') {
          const rendered = renderMarkdown(message.text, available, theme)
          rendered.forEach((line, lineIndex) => {
            appendBody(lineIndex === 0 ? `${prefix}${line}` : `${rail}${line}`, lineIndex === 0 ? firstInset : railInset)
          })
          return
        }

        if (message.role === 'thinking') {
          const focused = state.focusCard === index || hoveredCard(message.id)
          const expanded = state.expandTools !== state.expandedCards.includes(message.id)
          const detail = message.text.length === 0 ? copy.timeline.thinkingEmpty : message.text
          const lines = message.text.length === 0 ? 0 : message.text.split('\n').length
          const start = body.length
          cardHeader('', expanded ? copy.timeline.thinkingExpanded :
            fillFormat(copy.timeline.thinkingCollapsed, { count: String(lines) }), focused)
          if (expanded) cardDetail(detail)
          spans.push({ id: message.id, start, end: body.length })
          return
        }

        if (message.role === 'tool') {
          const focused = state.focusCard === index || hoveredCard(message.id)
          const expanded = state.expandTools !== state.expandedCards.includes(message.id)
          const title = message.title ?? copy.timeline.toolFallback
          const detail = message.text
          const start = body.length
          cardHeader(title, expanded ? copy.timeline.toolExpanded :
            fillFormat(copy.timeline.toolCollapsed, { count: String(detail.split('\n').length) }), focused)
          if (expanded) cardDetail(detail)
          spans.push({ id: message.id, start, end: body.length })
          return
        }

        if (message.role === 'agent') {
          const status = message.agentStatus ?? (message.done ? 'done' : 'running')
          const statusLabel =
            status === 'cancelled'
              ? copy.timeline.agentCancelled
              : status === 'failed'
                ? copy.timeline.agentFailed
                : status === 'done'
                  ? copy.timeline.agentDone
                  : copy.timeline.agentRunning
          const title = message.title ?? copy.timeline.agentFallback
          const lines = message.text.split('\n').filter((line) => line.length > 0)
          const visible = state.expandTools ? lines : lines.slice(-4)
          cardHeader(title, ` ${statusLabel}`, false)
          for (const line of visible) cardDetail(line)
          return
        }

        const paint =
          message.role === 'system' && (message.tone ?? 'info') === 'info'
            ? (line: string) =>
                line.includes('\x1b') ? line : paintMetricText(line, theme, theme.faint)
            : (line: string) => line
        const wrapped = wrap(message.text, available)
        wrapped.forEach((line, lineIndex) => {
          appendBody(lineIndex === 0 ? `${prefix}${paint(line)}` : `${rail}${paint(line)}`, lineIndex === 0 ? firstInset : railInset)
        })
      }
      for (let index = unchanged; index < state.messages.length; index++) {
        const message = state.messages[index]
        if (message === undefined) continue
        renderMessage(message, index)
        ends.push({ lines: body.length, spans: spans.length, treeOpen })
      }
    }

    timeline = empty ? null : {
      messages: state.messages, width, editorial, focus: state.focusCard, hover: cardHover,
      expand: state.expandTools, expanded: state.expandedCards, body, insets, spans, ends,
    }

    if (state.compaction !== null) {
      const margin = width >= 64 ? 9 : 0
      const gutter = ' '.repeat(margin)
      appendBody(`${gutter}${theme.faint('│')}`, Infinity)
      appendBody(`${gutter}${theme.faint('└ ')}${compactionLine(state, width - margin - 2)}`, Infinity)
    } else if (state.busy) {
      const frames = ['-', '\\', '|', '/']
      const frame = frames[Math.floor(state.status.elapsedMs / 1000) % frames.length] ?? '-'
      const working = fillFormat(layout.workingFormat, {
        time: formatDuration(state.status.elapsedMs),
        tokens: formatTokens(state.status.tokens),
      })
      const painted = theme.enabled
        ? animateScan(working, state.animationFrame, {
            base: theme.accent,
            highlight: (value) => theme.bold(theme.highlight(value)),
            band: 3,
          })
        : working
      const margin = width >= 64 ? 9 : 0
      const gutter = ' '.repeat(margin)
      appendBody(`${gutter}${theme.faint('│')}`, Infinity)
      appendBody(`${gutter}${theme.faint('└ ')}${theme.accent(frame)} ${painted}`, margin + 4)
    }

    if (notice?.area === 'tree' && !modal && !ask && !state.scroll) {
      const margin = width >= 64 ? 9 : 0
      appendBody(' '.repeat(margin) + theme.faint('└ ') + theme.accent(truncate(notice.text, Math.max(1, width - margin - 2))), Infinity)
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
    selectionInsets = insets.slice(startIndex, end)
    while (visible.length < bodyHeight) visible.push('')
    lines.push(...visible)
    if (modal === null) {
      scrollbarSpans.push({
        target: 'content',
        row: lines.length - bodyHeight + 1,
        height: bodyHeight,
        total: body.length,
        offset: startIndex,
      })
    }
    if (bodyGap > 0) lines.push('')

    if (modal !== null) {
      const headerLines = panelLines.slice(0, pinned)
      const footerLines = panelLines.slice(panelLines.length - reserve)
      const bodyLines = panelLines.slice(pinned, panelLines.length - reserve)
      const bodyMaxScroll = Math.max(0, bodyLines.length - panelBodyHeight)
      let bodyOffset = Math.min(state.scroll, bodyMaxScroll)
      if (modal.ensureVisible !== undefined) {
        const span = modalSelectSpans.find((item) => item.index === modal.ensureVisible)
        if (span !== undefined) {
          const start = span.start - pinned
          const end = span.end - pinned
          if (start < bodyOffset) bodyOffset = start
          else if (end > bodyOffset + panelBodyHeight) bodyOffset = end - panelBodyHeight
          bodyOffset = Math.max(0, Math.min(bodyOffset, bodyMaxScroll))
        }
      }

      const panelStartRow = lines.length + 1
      for (const line of headerLines) lines.push(line)
      const bodyStartRow = lines.length + 1
      for (let index = 0; index < panelBodyHeight; index += 1) {
        lines.push(bodyLines[bodyOffset + index] ?? '')
      }
      for (const line of footerLines) lines.push(line)
      if (modal.dismissible === true && reserve > 0) actionRow = lines.length

      scrollbarSpans.push({
        target: 'modal',
        row: bodyStartRow,
        height: panelBodyHeight,
        total: bodyLines.length,
        offset: bodyOffset,
      })

      for (const tab of tabSpans) {
        if (tab.start < 0 || tab.start >= pinned) continue
        tabHits.push({
          index: tab.index,
          start: tab.begin,
          end: tab.end,
          row: panelStartRow + tab.start,
        })
      }
      for (const span of modalSelectSpans) {
        const local = span.start - pinned - bodyOffset
        if (local < 0 || local >= panelBodyHeight) continue
        listHits.push({ area: 'modal', index: span.index, row: bodyStartRow + local })
      }
      for (const cell of modal.cells ?? []) {
        const local = cell.row - bodyOffset
        if (local < 0 || local >= panelBodyHeight) continue
        cellHits.push({
          index: cell.index,
          start: cell.start,
          end: cell.end,
          row: bodyStartRow + local,
        })
      }
      if (searchRow > 0) {
        searchRow = searchRow < pinned ? panelStartRow + searchRow : 0
      }
    }

    cardHits = modal || state.ask ? [] : spans.flatMap(({ id, start, end: spanEnd }) => {
      const from = Math.max(start, startIndex)
      const to = Math.min(spanEnd, startIndex + bodyHeight)
      if (to <= from) return []
      return [
        {
          id,
          start: bodyRow + (from - startIndex),
          end: bodyRow + (to - startIndex) - 1,
        },
      ]
    })

    if (scrolled) {
      const text = state.unread > 0
        ? fillFormat(copy.backToBottomUnread, { count: String(state.unread) })
        : copy.backToBottom
      const label = ` ${text} `
      lines.push(`  ${hoverKey === 'bottom' ? theme.selection(theme.bold(label)) : theme.hover(label)}`)
      bottomRow = lines.length
    }

    const suggestionRows = selectRows(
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
    for (const row of suggestionRows) {
      lines.push(`  ${row.text}`)
      listHits.push({ area: 'suggestion', index: row.index, row: lines.length })
    }

    if (ask !== null) {
      for (const line of askQuestionLines) lines.push(`  ${theme.bold(line)}`)
      if (askGapAfterQuestion > 0) lines.push('')
      for (const row of askRows) {
        lines.push(`  ${row.text}`)
        listHits.push({ area: 'ask', index: row.index, row: lines.length })
      }
    }
    if (ask === null || keepInput) {
      inputRow = lines.length + 2
      // 补全只标记候选项，文本插入点仍属于输入栏。
      const active = !modal && !ask && state.focusCard < 0
      const innerWidth = Math.max(0, width - 2)
      if (editorial) {
        const saved = layout.prompt
        const prompt = saved === '> ' || saved === 'Enter >' ? '' : saved
        inputInset = inset + textWidth(prompt)
        const inputRule = space + theme.accent('─'.repeat(measure))
        lines.push(inputRule)
        lines.push(space + inputLine(state, measure, active, prompt))
        lines.push(inputRule)
      } else {
      inputInset = 1 + textWidth(layout.prompt)
      lines.push(theme.muted(`╭${'─'.repeat(innerWidth)}╮`))
      // 弹窗、询问或卡片浏览拥有焦点时，输入框只保留静态文本，
      // 避免主输入光标与另一个光标同时出现。
      lines.push(
        `${theme.muted('│')}${inputLine(
          state,
          innerWidth,
          active,
        )}${theme.muted('│')}`,
      )
      lines.push(theme.muted(`╰${'─'.repeat(innerWidth)}╯`))
      }
    }

    if (askGapBeforeFooter > 0) lines.push('')

    const status = buildStatus(state, width)
    lines.push(status.line)
    const statusRow = lines.length
    statusHits = { row: statusRow, mode: status.mode, model: status.model, effort: status.effort }

    lines.push(editorial && modal ? '' : shortcutLine(state, width))
    if (ask !== null && lines.length <= height) actionRow = lines.length

    const final = lines.slice(0, height)
    return hoverKey?.startsWith('link:') ? final.map(paintHoveredLink) : final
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
    if (mode !== 'fullscreen' || x !== terminal.columns) return null
    for (const span of scrollbarSpans) {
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
    const columns = terminal.columns
    const hovered = hoverKey === 'scrollbar'
    const thumbCell = hovered
      ? theme.page(theme.selection(theme.bold('█')))
      : theme.page(theme.muted('█'))
    const trackCell = hovered
      ? theme.page(theme.faint(theme.hover('│')))
      : theme.page(theme.faint('│'))
    if (columns > 0) {
      for (const span of scrollbarSpans) {
        if (!scrollbarShown(span, true)) continue
        const metrics = scrollbarMetrics(span)
        for (let index = 0; index < span.height; index += 1) {
          const position = span.row + index
          const isThumb =
            index >= metrics.thumbStart && index < metrics.thumbStart + metrics.thumb
          output += `\x1b[${position};${columns}H${isThumb ? thumbCell : trackCell}`
          rows.push(position)
        }
      }
    }
    for (const row of scrollbarRows) {
      if (!rows.includes(row) && columns > 0) {
        output += `\x1b[${row};${columns}H${theme.page(' ')}`
      }
    }
    scrollbarRows = rows
    return output
  }

  function renderFull(state: ViewState, prefix = ''): void {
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
    if (notice && notice.area !== 'tree' && !lastState?.modal && !lastState?.setup && !lastState?.ask) {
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
    if (mode !== 'fullscreen') {
      terminal.write(`${clean}\n`)
      return
    }
    notice = { text: clean, area }
    noticeTimer = setTimeout(() => {
      dismissNotice()
      if (lastState && mode === 'fullscreen') renderFull(lastState)
    }, 1500)
    if (lastState) renderFull(lastState)
  }

  return {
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
          if (lastState !== null && mode === 'fullscreen') renderFull(lastState)
        }, 5_100)
      }
      lastState = state
      const wantsFullscreen =
        state.mode === 'fullscreen' ||
        state.setup !== null ||
        state.transcript ||
        state.modal !== null

      if (wantsFullscreen) {
        let prefix = ''
        if (mode !== 'fullscreen') {
          prefix = ENTER_FULLSCREEN
          inlineCursorHidden = true
          prefix += WRAP_OFF
          if (layout.mouse) {
            prefix += MOUSE_ON
            mouseOn = true
          }
          previousFrame = []
          frameWidth = 0
          frameHeight = 0
          hoverKey = null
          mode = 'fullscreen'
        }
        renderFull(state, prefix)
        return
      }

      if (mode === 'fullscreen') {
        if (mouseOn) {
          terminal.write(MOUSE_OFF)
          mouseOn = false
        }
        terminal.write(WRAP_ON)
        terminal.write(LEAVE_FULLSCREEN)
        inlineCursorHidden = false
        hoverKey = null
        mode = 'inline'
        reprintAll(state)
        return
      }

      mode = 'inline'
      renderInline(state)
    },

    redraw() {
      previousFrame = []

      if (lastState === null) return

      if (
        lastState.mode === 'fullscreen' ||
        lastState.setup !== null ||
        lastState.transcript ||
        lastState.modal !== null
      ) {
        renderFull(lastState, '\x1b[2J\x1b[H')
        return
      }

      terminal.write('\x1b[2J\x1b[H')
      printed.clear()
      ended.clear()
      promptVisible = false
      atLineStart = true
      inlineAskLines = 0
      inlineAskKey = ''
      reprintAll(lastState)

      if (lastState.ask !== null) {
        printInlineAsk(lastState, lastState.ask)
      } else if (!lastState.busy) {
        terminal.write(inlinePrompt(lastState, terminal.columns))
        promptVisible = true
        atLineStart = false
      }
    },

    update(options) {
      timeline = null
      transcriptCache = null
      if (options.colors !== undefined) theme = createTheme(theme.enabled, options.colors)
      if (options.layout !== undefined) {
        layout = { ...layout, ...options.layout }
        const wanted = layout.mouse && mode === 'fullscreen'
        if (wanted !== mouseOn) {
          terminal.write(wanted ? MOUSE_ON : MOUSE_OFF)
          mouseOn = wanted
        }
      }

      previousFrame = []
      if (lastState !== null) {
        this.render(lastState)
      }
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
      if (column < 1 || column > terminal.columns || row < top || row >= top + height) return false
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
      if (lastState !== null) renderFull(lastState)
    },

    clearHover() {
      if (hoverKey === null) return
      hoverKey = null
      if (lastState !== null && mode === 'fullscreen') renderFull(lastState)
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

    close() {
      timeline = null
      transcriptCache = null
      dismissNotice()
      if (scrollbarTimer !== null) clearTimeout(scrollbarTimer)
      if (mouseOn) terminal.write(MOUSE_OFF)
      if (mode === 'fullscreen') terminal.write(`${WRAP_ON}${LEAVE_FULLSCREEN}`)
      if (inlineCursorHidden) terminal.write('\x1b[?25h')
      inlineCursorHidden = false
      hoverKey = null
      mode = null
    },
  }
}
