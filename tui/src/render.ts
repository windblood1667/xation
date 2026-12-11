import type { ViewMessage, ViewState } from './store.ts'
import type { RendererOptions, Theme } from './theme.ts'
import { createTheme, DEFAULT_LAYOUT } from './theme.ts'
import type { LayoutOptions } from './theme.ts'
import { formatDuration, formatTokens } from './format.ts'
import { renderMarkdown } from './markdown.ts'
import { commandSuggestions, isKnownCommand } from './commands.ts'
import { animateScan } from './animation.ts'
import { clampSelect, selectRows } from './select.ts'
import { textWidth, truncate, wrap } from './wrap.ts'

export interface Terminal {
  write(text: string): void
  readonly columns: number
  readonly rows: number
}

export interface ListHit {
  readonly area: 'modal' | 'setup' | 'suggestion' | 'ask'
  readonly index: number
}

export interface Renderer {
  render(state: ViewState): void
  redraw(): void
  update(options: Pick<RendererOptions, 'colors' | 'layout'>): void
  hover(x: number, y: number): void
  clearHover(): void
  hit(x: number, y: number): 'mode' | 'model' | 'effort' | 'bottom' | null
  hitLink(x: number, y: number): string | null
  hitCard(x: number, y: number): string | null
  hitList(x: number, y: number): ListHit | null
  hitCell(x: number, y: number): number | null
  hitTab(x: number, y: number): number | null
  hitSearch(x: number, y: number): boolean
  close(): void
}

const ENTER_FULLSCREEN = '\x1b[?1049h\x1b[?25l'
const LEAVE_FULLSCREEN = '\x1b[?25h\x1b[?1049l'
const WRAP_OFF = '\x1b[?7l'
const WRAP_ON = '\x1b[?7h'
const MOUSE_ON = '\x1b[?1003h\x1b[?1006h'
const MOUSE_OFF = '\x1b[?1006l\x1b[?1003l'
const PREFIX_WIDTH = 2

function paintModalLine(
  modal: { readonly selected?: number; readonly dangerLines?: readonly number[] },
  line: string,
  index: number,
  theme: Theme,
  hovered = false,
): string {
  const chosen = modal.selected === index || hovered
  const text = chosen ? `> ${line}` : `  ${line}`
  const danger = modal.dangerLines?.includes(index) === true
  if (danger) return modal.selected === index ? theme.red(theme.reversed(text)) : theme.red(text)
  if (modal.selected === index) return theme.reversed(text)
  return hovered ? theme.bold(text) : text
}

function rolePrefix(role: ViewMessage['role'], theme: Theme): string {
  switch (role) {
    case 'user':
      return theme.cyan('> ')
    case 'assistant':
      return theme.accent('· ')
    case 'thinking':
      return theme.dim('· ')
    case 'tool':
      return theme.magenta('- ')
    case 'system':
      return theme.dim('- ')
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

function stripAnsi(text: string): string {
  return text
    .replace(/\x1b\][^\x07]*\x07/g, '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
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
  let frameWidth = 0
  let frameHeight = 0
  let promptVisible = false
  let atLineStart = true
  let lastModalKey = ''
  let inlineAskLines = 0
  let inlineAskKey = ''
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
  let scrollbarSpans: Array<{
    readonly row: number
    readonly height: number
    readonly total: number
    readonly offset: number
  }> = []
  let scrollbarRows: number[] = []
  let lastScrollAt = 0
  let scrollbarTimer: ReturnType<typeof setTimeout> | null = null
  let hoverKey: string | null = null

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
                placeholder: '_Write your answer here...',
              },
            }
          : {}),
        height: Math.max(1, terminal.rows - 8),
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
      terminal.write(`${rolePrefix(message.role, theme)}${message.text}\n`)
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

  function renderInline(state: ViewState): void {
    clearPrompt()

    for (const message of state.messages) {
      const already = printed.get(message.id) ?? 0
      const rest = message.text.slice(already)

      if (rest.length > 0) {
        if (already === 0) terminal.write(rolePrefix(message.role, theme))
        terminal.write(rest)
        printed.set(message.id, message.text.length)
        atLineStart = rest.endsWith('\n')
      }

      if (message.done && !ended.has(message.id) && message.text.length > 0) {
        terminal.write('\n')
        ended.add(message.id)
        atLineStart = true
      }
    }

    const modalKey = state.modal === null ? '' : JSON.stringify(state.modal)
    if (state.modal !== null && modalKey !== lastModalKey) {
      if (!atLineStart) terminal.write('\n')
      terminal.write(`${theme.accent(`— ${state.modal.title} —`)}\n`)
      state.modal.lines.forEach((line, index) => {
        terminal.write(`${paintModalLine(state.modal as NonNullable<typeof state.modal>, line, index, theme)}\n`)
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

  function inputLine(state: ViewState, width: number): string {
    const prompt = layout.prompt
    const text = state.input
    const room = Math.max(1, width - textWidth(prompt) - 2)
    const cursor = clamp(state.cursor, 0, text.length)

    let start = 0
    if (text.length > room) start = Math.max(0, cursor - room + 1)

    const windowText = text.slice(start, start + room)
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

    const body = `${theme.accent(prompt)}${paint(before, start)}${theme.reversed(at)}${paint(
      after,
      start + localCursor + 1,
    )}`
    const used = textWidth(prompt + windowText) + 1
    const padding = Math.max(0, width - used)

    return `${body}${' '.repeat(padding)}`
  }

  function welcome(state: ViewState, width: number): string[] {
    const model = state.status.model || '未设置模型'
    const meta =
      `${modeColor(theme, state.status.mode)} ${theme.dim('·')} ` +
      `${theme.dim(`模型 ${model}`)} ${theme.dim('·')} ${theme.dim(`${state.plugins.length} 插件`)}`

    return [
      `  ${theme.bold('xation')}`,
      `  ${meta}`,
      `  ${theme.dim(state.cwd || '.')}`,
      '',
      `  ${theme.dim('Shift+Tab 循环模式 · Tab 补全命令 · Ctrl+E 展开过程')}`,
    ]
  }

  function contextTone(pct: number): (text: string) => string {
    if (pct >= 85) return theme.red
    if (pct >= 65) return theme.yellow
    return theme.green
  }

  function effortTone(level: string): (text: string) => string {
    switch (level) {
      case 'low':
        return theme.sky
      case 'medium':
        return theme.yellow
      case 'high':
        return theme.orange
      case 'xhigh':
        return theme.purple
      case 'max':
        return theme.red
      default:
        return theme.muted
    }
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
    const left = ` ${hoverKey === 'mode' ? theme.bold(paintedMode) : paintedMode}`
    const leftWidth = 1 + textWidth(modeText)

    const candidates: Array<{
      key: 'context' | 'effort' | 'tokens' | 'model'
      text: string
      width: number
    }> = []

    if (state.contextPct !== null) {
      const label = state.contextPct < 1 ? '<1' : String(state.contextPct)
      const text = `ctx ${label}%`
      candidates.push({ key: 'context', text: contextTone(state.contextPct)(text), width: textWidth(text) })
    }

    const effortLabel = state.effort ?? 'off'
    const effortBase = effortTone(effortLabel)
    const animatedEffort =
      state.effort === 'high' || state.effort === 'xhigh' || state.effort === 'max'
    const paintedEffort =
      animatedEffort && theme.enabled
        ? animateScan(effortLabel, state.animationFrame, {
            base: effortBase,
            highlight: (value) => theme.bold(theme.highlight(value)),
          })
        : effortBase(effortLabel)
    candidates.push({
      key: 'effort',
      text: hoverKey === 'effort' ? theme.bold(paintedEffort) : paintedEffort,
      width: textWidth(effortLabel),
    })

    if (state.sessionTokens > 0) {
      const text = `${formatTokens(state.sessionTokens)} tok`
      candidates.push({ key: 'tokens', text: theme.gray(text), width: textWidth(text) })
    }

    if (state.status.model.length > 0) {
      const label = truncate(state.status.model, 24)
      const painted = theme.cyan(label)
      candidates.push({
        key: 'model',
        text: hoverKey === 'model' ? theme.bold(painted) : painted,
        width: textWidth(label),
      })
    }

    const included: Array<{ key: string; width: number }> = []
    let rightWidth = 0

    for (const item of candidates) {
      const extra = (included.length === 0 ? 0 : 3) + item.width
      if (leftWidth + rightWidth + extra + 1 > width) break
      included.push({ key: item.key, width: item.width })
      rightWidth += extra
    }

    const gap = Math.max(1, width - leftWidth - rightWidth)
    let right = ''
    included.forEach((item, index) => {
      if (index > 0) right += ' · '
      const candidate = candidates.find((entry) => entry.key === item.key)
      right += candidate?.text ?? ''
    })

    let cursor = leftWidth + gap
    let model: { start: number; end: number } | null = null
    let effort: { start: number; end: number } | null = null
    included.forEach((item, index) => {
      if (index > 0) cursor += 3
      if (item.key === 'model') model = { start: cursor, end: cursor + item.width }
      if (item.key === 'effort') effort = { start: cursor, end: cursor + item.width }
      cursor += item.width
    })

    return {
      line: `${left}${' '.repeat(gap)}${right}`,
      mode: { start: 1, end: 1 + textWidth(modeText) },
      model,
      effort,
    }
  }

  function shortcutLine(state: ViewState, width: number): string {
    if (state.ask !== null) {
      return ` ${theme.dim('↑↓ 选择 · ←→ 光标 · Enter 提交 · Esc 取消')}`
    }

    const commandList = state.input.startsWith('/') ? commandSuggestions(state.input) : []
    const position =
      commandList.length > 0
        ? `${clampSelect(state.completionIndex, commandList.length) + 1}/${commandList.length} · `
        : ''
    const left = state.busy
      ? 'Ctrl-C 中断'
      : state.input.startsWith('/')
        ? `${position}↑↓ 选择 · Tab/Enter 补全`
        : 'Enter 发送 · /help 命令'
    const right = 'Shift+Tab 模式 · Ctrl+E 展开 · PgUp/PgDn 滚动'
    const gap = width - textWidth(left) - textWidth(right) - 1

    return ` ${theme.dim(left)}${' '.repeat(Math.max(1, gap))}${theme.dim(right)}`
  }

  function setupLines(state: ViewState, width: number, height: number): string[] {
    const setup = state.setup
    if (setup === null) return []

    const lines: string[] = ['', `  ${theme.bold('xation')}`, `  ${theme.accent('连接模型')}`, '']
    let hint = ''

    if (setup.phase === 'trust') {
      lines.push('  是否信任这个目录？', '')
      lines.push(`  ${theme.accent(setup.message ?? '')}`, '')
      lines.push(theme.dim('  信任后可以读取和修改这里的文件、执行命令。'), '')
      const rows = selectRows(
        {
          options: [{ label: '是，信任并继续' }, { label: '否，退出' }],
          index: setup.presetIndex,
          hoverIndex: hoverIndex('setup'),
        },
        theme,
      )
      for (const row of rows) {
        lines.push(`  ${row.text}`)
        listHits.push({ area: 'setup', index: row.index, row: lines.length })
      }
      hint = '↑↓ 选择 · Enter 确认 · Esc 退出'
    }

    if (setup.phase === 'provider') {
      lines.push('  选择提供商', '')
      const rows = selectRows(
        {
          options: setup.presets.map((preset) => ({ label: preset.label })),
          index: setup.presetIndex,
          hoverIndex: hoverIndex('setup'),
          height: Math.max(1, height - 10),
        },
        theme,
      )
      for (const row of rows) {
        lines.push(`  ${row.text}`)
        listHits.push({ area: 'setup', index: row.index, row: lines.length })
      }
      hint = '↑↓ 选择 · Enter 确认 · Esc 退出'
    }

    if (setup.phase === 'credentials') {
      lines.push(`  填写连接信息  ${setup.fieldIndex + 1}/${setup.fields.length}`, '')
      setup.fields.forEach((field, index) => {
        const current = index === setup.fieldIndex
        const raw = current ? state.input : field.value
        const shown = field.secret ? raw.replace(/./g, '*') : raw

        if (!current) {
          lines.push(`    ${field.label}  ${theme.dim(shown)}`)
          return
        }

        const cursor = clamp(state.cursor, 0, shown.length)
        const before = shown.slice(0, cursor)
        const at = shown.slice(cursor, cursor + 1) || ' '
        const after = shown.slice(cursor + 1)
        lines.push(
          `  ${theme.accent('>')} ${field.label}  ${before}${theme.reversed(at)}${after}`,
        )
      })
      if (setup.message !== null) lines.push('', `  ${theme.dim(setup.message)}`)
      hint = 'Enter 继续 · Esc 返回'
    }

    if (setup.phase === 'testing') {
      lines.push('  正在测试连接', '')
      const frames = ['-', '\\', '|', '/']
      const frame = frames[Math.floor(Date.now() / 250) % frames.length] ?? '-'
      lines.push(`  ${theme.accent(`${frame} 发送一条最小请求…`)}`)
      if (setup.message !== null) lines.push('', `  ${theme.dim(setup.message)}`)
      hint = '请稍等'
    }

    if (setup.phase === 'failed') {
      lines.push('  连接失败', '')
      const detail = wrap(setup.message ?? '没有拿到模型回复', Math.max(10, width - 4))
      for (const line of detail.slice(0, Math.max(1, height - 10))) {
        lines.push(`  ${theme.dim(line)}`)
      }
      const rows = selectRows(
        {
          options: [{ label: '重试' }, { label: '修改' }],
          index: setup.presetIndex,
          hoverIndex: hoverIndex('setup'),
        },
        theme,
      )
      for (const row of rows) {
        lines.push(`  ${row.text}`)
        listHits.push({ area: 'setup', index: row.index, row: lines.length })
      }
      hint = '↑↓ 选择 · Enter 确认 · Esc 返回'
    }

    while (lines.length < height - 1) lines.push('')
    lines.push(`  ${theme.dim(hint)}`)

    return lines.slice(0, height)
  }

  function transcriptLines(state: ViewState, width: number, height: number): string[] {
    const lines: string[] = [
      `  ${theme.bold('xation')}  ${theme.accent('转录')}  ${theme.dim(`${state.messages.length} 条`)}`,
      '',
    ]
    const body: string[] = []

    state.messages.forEach((message, index) => {
      if (index > 0) body.push('')
      const prefix = rolePrefix(message.role, theme)
      const paint = message.role === 'system' ? theme.dim : (line: string) => line
      const wrapped = wrap(message.text, Math.max(1, width - PREFIX_WIDTH))
      wrapped.forEach((line, lineIndex) => {
        body.push(lineIndex === 0 ? `${prefix}${paint(line)}` : `  ${paint(line)}`)
      })
    })

    const bodyHeight = Math.max(1, height - 3)
    const maxScroll = Math.max(0, body.length - bodyHeight)
    const offset = Math.min(state.transcriptScroll, maxScroll)
    const end = body.length - offset
    const visible = body.slice(Math.max(0, end - bodyHeight), end)
    while (visible.length < bodyHeight) visible.unshift('')
    lines.push(...visible)
    lines.push(`  ${theme.dim('↑↓ 滚动 · PgUp/PgDn 翻页 · Ctrl+O / Esc 返回')}`)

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
    scrollbarSpans = []
    bottomRow = 0
    const tabSpans: Array<{
      readonly index: number
      readonly start: number
      readonly begin: number
      readonly end: number
    }> = []
    if (state.setup !== null) return setupLines(state, width, height)
    if (state.transcript) return transcriptLines(state, width, height)
    const lines: string[] = ['']

    const hasBusyLine = state.busy
    const capacity = Math.max(0, height - 9)
    const suggestionLimit = Math.min(layout.suggestionLimit, capacity)
    const suggestions =
      state.modal === null && state.ask === null && suggestionLimit > 0
        ? commandSuggestions(state.input)
        : []
    const visibleSuggestions = Math.min(suggestions.length, suggestionLimit)
    const ask = state.ask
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
                      placeholder: '_Write your answer here...',
                    },
                  }
                : {}),
              height: Math.max(1, height - 8),
              ...(askHover === undefined ? {} : { hoverIndex: askHover }),
            },
            theme,
          )
    const keepInput = ask?.keepInput === true
    const bottomHeight = ask === null ? 3 : (1 + askRows.length) + (keepInput ? 3 : 0)
    const modal = state.modal
    const panelLines: string[] = []
    if (modal !== null) {
      const marker =
        modal.tabFocus === 'content' &&
        modal.searchActive !== true &&
        (modal.selectCount ?? 0) === 0
          ? theme.accent('▸ ')
          : ''
      panelLines.push(`${marker}${theme.accent(`— ${modal.title} —`)}`)
      const tabs = modal.tabs
      if (tabs !== undefined && tabs.length > 0) {
        const active = Math.max(0, Math.min(modal.tabIndex ?? 0, tabs.length - 1))
        const start = panelLines.length
        let cursor = 1
        const parts: string[] = []
        tabs.forEach((label, index) => {
          const width = textWidth(label) + 2
          const focusedTabs = modal.tabFocus === 'tabs'
          parts.push(
            index === active
              ? focusedTabs
                ? theme.reversed(` ${label} `)
                : theme.bold(theme.accent(` ${label} `))
              : hoverKey === `tab:${index}`
                ? theme.bold(theme.dim(` ${label} `))
                : theme.dim(` ${label} `),
          )
          tabSpans.push({ index, start, begin: cursor, end: cursor + width })
          cursor += width + 1
        })
        panelLines.push(` ${parts.join(' ')}`)
      }
      const selectCount = modal.selectCount ?? 0
      const modalHover = hoverIndex('modal')
      if (modal.search !== undefined) {
        const text = modal.search.length > 0 ? modal.search : (modal.searchPlaceholder ?? '搜索')
        const cursor = modal.searchActive === true ? theme.reversed(' ') : ''
        panelLines.push(
          `  ${theme.accent('/')} ${modal.searchActive === true ? `${text}${cursor}` : theme.dim(text)}`,
        )
        searchRow = panelLines.length - 1
      }
      modal.lines.forEach((line, index) => {
        const mapped = modal.selectIndices?.[index] ?? index
        const start = panelLines.length
        panelLines.push(
          paintModalLine(
            modal,
            line,
            index,
            theme,
            modalHover !== undefined && mapped === modalHover,
          ),
        )
        if (index < selectCount) {
          modalSelectSpans.push({ index: mapped, start, end: panelLines.length })
        }
      })
    }
    const maxPanel = Math.max(
      1,
      height - 3 - bottomHeight - (hasBusyLine ? 1 : 0) - visibleSuggestions - 1,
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
      height - 3 - bottomHeight - panelHeight - (hasBusyLine ? 1 : 0) - visibleSuggestions,
    )
    let body: string[] = []
    const spans: Array<{ readonly id: string; readonly start: number; readonly end: number }> = []

    if (state.messages.length === 0 && layout.banner) {
      body = welcome(state, width)
    } else {
      state.messages.forEach((message, index) => {
        if (index > 0 && layout.spacing === 1) body.push('')
        const prefix = rolePrefix(message.role, theme)

        if (message.role === 'assistant') {
          const rendered = renderMarkdown(message.text, Math.max(4, width - PREFIX_WIDTH), theme)
          rendered.forEach((line, lineIndex) => {
            body.push(lineIndex === 0 ? `${prefix}${line}` : `  ${line}`)
          })
          return
        }

        if (message.role === 'thinking') {
          const focused = state.focusCard === index || hoveredCard(message.id)
          const expanded = state.expandTools || state.expandedCards.includes(message.id)
          const cardPrefix = focused ? theme.accent('> ') : prefix
          const detail = message.text.length === 0 ? '（没有思考内容）' : message.text
          const lines = message.text.length === 0 ? 0 : message.text.split('\n').length
          const start = body.length
          if (!expanded) {
            body.push(`${cardPrefix}${theme.dim(`思考 · ${lines} 行 · 点击或 Ctrl+E 展开`)}`)
            spans.push({ id: message.id, start, end: body.length })
            return
          }
          body.push(`${cardPrefix}${theme.dim('思考 · 点击收起')}`)
          for (const line of detail.split('\n')) {
            body.push(`  ${theme.dim(truncate(line, Math.max(4, width - 2)))}`)
          }
          spans.push({ id: message.id, start, end: body.length })
          return
        }

        if (message.role === 'tool') {
          const focused = state.focusCard === index || hoveredCard(message.id)
          const expanded = state.expandTools || state.expandedCards.includes(message.id)
          const cardPrefix = focused ? theme.accent('> ') : prefix
          const title = message.title ?? '工具'
          const detail = message.text
          const start = body.length
          if (!expanded) {
            const lines = detail.split('\n').length
            body.push(
              `${cardPrefix}${theme.bold(title)}${theme.dim(` · ${lines} 行 · 点击或 Ctrl+E 展开`)}`,
            )
            spans.push({ id: message.id, start, end: body.length })
            return
          }

          body.push(`${cardPrefix}${theme.bold(title)}${theme.dim(' · 点击收起')}`)
          for (const line of detail.split('\n')) {
            body.push(`  ${theme.dim(truncate(line, Math.max(4, width - 2)))}`)
          }
          spans.push({ id: message.id, start, end: body.length })
          return
        }

        const paint = message.role === 'system' ? theme.dim : (line: string) => line
        const wrapped = wrap(message.text, Math.max(1, width - PREFIX_WIDTH))
        wrapped.forEach((line, lineIndex) => {
          body.push(lineIndex === 0 ? `${prefix}${paint(line)}` : `  ${paint(line)}`)
        })
      })
    }

    const previewMax = Math.max(0, body.length - baseHeight)
    const scrolled = modal === null && Math.min(state.scroll, previewMax) > 0
    const bodyHeight = Math.max(1, baseHeight - (scrolled ? 1 : 0))
    const maxScroll = Math.max(0, body.length - bodyHeight)
    const offset = modal === null ? Math.min(state.scroll, maxScroll) : 0
    const startIndex = Math.max(0, body.length - offset - bodyHeight)
    const end = body.length - offset
    const visible = body.slice(startIndex, end)
    while (visible.length < bodyHeight) visible.push('')
    lines.push(...visible)
    if (modal === null) {
      scrollbarSpans.push({
        row: lines.length - bodyHeight + 1,
        height: bodyHeight,
        total: body.length,
        offset: startIndex,
      })
    }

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

      scrollbarSpans.push({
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

    cardHits = spans.flatMap(({ id, start, end: spanEnd }) => {
      const from = Math.max(start, startIndex)
      const to = Math.min(spanEnd, startIndex + bodyHeight)
      if (to <= from) return []
      return [
        {
          id,
          start: 2 + (from - startIndex),
          end: 2 + (to - startIndex) - 1,
        },
      ]
    })

    if (hasBusyLine) {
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
      lines.push(`  ${theme.accent(frame)} ${painted}`)
    }

    if (scrolled) {
      const label = state.unread > 0 ? ` 回到底部 · ${state.unread} 条新内容 ` : ' 回到底部 '
      lines.push(`  ${theme.reversed(hoverKey === 'bottom' ? theme.bold(label) : label)}`)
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
      lines.push(`  ${theme.bold(ask.question)}`)
      for (const row of askRows) {
        lines.push(`  ${row.text}`)
        listHits.push({ area: 'ask', index: row.index, row: lines.length })
      }
    }
    if (ask === null || keepInput) {
      const innerWidth = Math.max(0, width - 2)
      lines.push(theme.accent(`╭${'─'.repeat(innerWidth)}╮`))
      lines.push(`${theme.accent('│')}${inputLine(state, innerWidth)}${theme.accent('│')}`)
      lines.push(theme.accent(`╰${'─'.repeat(innerWidth)}╯`))
    }

    const status = buildStatus(state, width)
    lines.push(status.line)
    const statusRow = lines.length
    statusHits = { row: statusRow, mode: status.mode, model: status.model, effort: status.effort }

    lines.push(shortcutLine(state, width))

    const final = lines.slice(0, height)
    return hoverKey?.startsWith('link:') ? final.map(paintHoveredLink) : final
  }

  function scrollbarShown(total: number, height: number): boolean {
    if (layout.scrollbar === 'hidden') return false
    if (layout.scrollbar === 'always') return height > 0
    if (total <= height) return false
    if (layout.scrollbar === 'overflow') return true
    return Date.now() - lastScrollAt < 5_000
  }

  function drawScrollbars(): void {
    const rows: number[] = []
    const columns = terminal.columns
    if (columns > 0) {
      for (const span of scrollbarSpans) {
        if (!scrollbarShown(span.total, span.height)) continue
        const track = span.height
        const thumb = Math.max(
          1,
          Math.min(track, Math.round((track * span.height) / Math.max(1, span.total))),
        )
        const maxOffset = Math.max(1, span.total - span.height)
        const start = Math.max(
          0,
          Math.min(track - thumb, Math.round((span.offset / maxOffset) * (track - thumb))),
        )
        for (let index = 0; index < track; index += 1) {
          const position = span.row + index
          const character = index >= start && index < start + thumb ? '█' : '│'
          terminal.write(`\x1b[${position};${columns}H${theme.dim(character)}`)
          rows.push(position)
        }
      }
    }
    for (const row of scrollbarRows) {
      if (!rows.includes(row) && columns > 0) {
        terminal.write(`\x1b[${row};${columns}H `)
      }
    }
    scrollbarRows = rows
  }

  function renderFull(state: ViewState): void {
    if (terminal.columns !== frameWidth || terminal.rows !== frameHeight) {
      terminal.write('\x1b[2J\x1b[H')
      previousFrame = []
      frameWidth = terminal.columns
      frameHeight = terminal.rows
    }

    const lines = frameLines(state)
    linkHits = lines.flatMap((line, index) => linksInLine(line, index + 1))

    let firstDifference = 0

    if (!fullRepaint) {
      while (
        firstDifference < lines.length &&
        firstDifference < previousFrame.length &&
        lines[firstDifference] === previousFrame[firstDifference]
      ) {
        firstDifference += 1
      }
    }

    for (let index = firstDifference; index < lines.length; index += 1) {
      terminal.write(`\x1b[${index + 1};1H\x1b[K${lines[index]}`)
    }
    terminal.write(`\x1b[${lines.length + 1};1H\x1b[J`)
    drawScrollbars()

    previousFrame = lines
  }

  function hoverTarget(x: number, y: number): string | null {
    if (mode !== 'fullscreen') return null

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

    if (y === statusHits.row) {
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

  return {
    render(state) {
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
        if (mode !== 'fullscreen') {
          terminal.write(ENTER_FULLSCREEN)
          terminal.write(WRAP_OFF)
          if (layout.mouse) {
            terminal.write(MOUSE_ON)
            mouseOn = true
          }
          previousFrame = []
          frameWidth = 0
          frameHeight = 0
          hoverKey = null
          mode = 'fullscreen'
        }
        renderFull(state)
        return
      }

      if (mode === 'fullscreen') {
        if (mouseOn) {
          terminal.write(MOUSE_OFF)
          mouseOn = false
        }
        terminal.write(WRAP_ON)
        terminal.write(LEAVE_FULLSCREEN)
        hoverKey = null
        mode = 'inline'
        reprintAll(state)
        return
      }

      mode = 'inline'
      renderInline(state)
    },

    redraw() {
      terminal.write('\x1b[2J\x1b[H')
      previousFrame = []

      if (lastState === null) return

      if (
        lastState.mode === 'fullscreen' ||
        lastState.setup !== null ||
        lastState.transcript ||
        lastState.modal !== null
      ) {
        renderFull(lastState)
        return
      }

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
      if (y !== statusHits.row) return null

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

    close() {
      if (scrollbarTimer !== null) clearTimeout(scrollbarTimer)
      if (mouseOn) terminal.write(MOUSE_OFF)
      if (mode === 'fullscreen') terminal.write(`${WRAP_ON}${LEAVE_FULLSCREEN}`)
      hoverKey = null
      mode = null
    },
  }
}
