import type { ViewMessage, ViewState } from './store.ts'
import type { RendererOptions, Theme } from './theme.ts'
import { createTheme, DEFAULT_LAYOUT } from './theme.ts'
import type { LayoutOptions } from './theme.ts'
import { formatDuration, formatTokens } from './format.ts'
import { textWidth, wrap } from './wrap.ts'

export interface Terminal {
  write(text: string): void
  readonly columns: number
  readonly rows: number
}

export interface Renderer {
  render(state: ViewState): void
  redraw(): void
  close(): void
}

const ENTER_FULLSCREEN = '\x1b[?1049h\x1b[?25l'
const LEAVE_FULLSCREEN = '\x1b[?25h\x1b[?1049l'
const PREFIX_WIDTH = 2

function rolePrefix(role: ViewMessage['role'], theme: Theme): string {
  switch (role) {
    case 'user':
      return theme.cyan('❯ ')
    case 'assistant':
      return theme.accent('✻ ')
    case 'tool':
      return theme.magenta('⏺ ')
    case 'system':
      return theme.accent('✻ ')
  }
}

function modeColor(theme: Theme, mode: string): string {
  switch (mode) {
    case 'plan':
      return theme.blue(mode)
    case 'acceptEdits':
      return theme.yellow(mode)
    case 'auto':
      return theme.magenta(mode)
    case 'yolo':
      return theme.red(mode)
    default:
      return theme.green(mode)
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function fillFormat(template: string, values: Record<string, string>): string {
  return template.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (whole, key: string) => values[key] ?? whole)
}

export function createRenderer(
  terminal: Terminal,
  options: RendererOptions = {},
): Renderer {
  const theme = createTheme(options.color ?? true, options.colors)
  const layout: LayoutOptions = { ...DEFAULT_LAYOUT, ...options.layout }
  const fullRepaint = options.fullRepaint ?? process.platform === 'win32'

  let mode: ViewState['mode'] | null = null
  let lastState: ViewState | null = null
  const printed = new Map<string, number>()
  const ended = new Set<string>()
  let previousFrame: string[] = []
  let lastNotice: string | null = null
  let promptVisible = false
  let atLineStart = true
  let lastModalKey = ''

  function clearPrompt(): void {
    if (!promptVisible) return
    terminal.write('\r\x1b[K')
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

    if (state.notice !== null && state.notice !== lastNotice) {
      terminal.write(`${theme.dim(`· ${state.notice}`)}\n`)
      lastNotice = state.notice
      atLineStart = true
    }

    const modalKey = state.modal === null ? '' : JSON.stringify(state.modal)
    if (state.modal !== null && modalKey !== lastModalKey) {
      if (!atLineStart) terminal.write('\n')
      terminal.write(`${theme.accent(`— ${state.modal.title} —`)}\n`)
      for (const line of state.modal.lines) terminal.write(`${line}\n`)
      lastModalKey = modalKey
      atLineStart = true
    }
    if (state.modal === null) lastModalKey = ''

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

    return `${theme.accent(prompt)}${window}`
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

    const body = `${theme.accent(prompt)}${before}${theme.reversed(at)}${after}`
    const used = textWidth(prompt + windowText) + 1
    const padding = Math.max(0, width - used)

    return `${body}${' '.repeat(padding)}`
  }

  function welcome(state: ViewState, width: number): string[] {
    const logo = [' ▐▛███▜▌', '▝▜█████▛▘', '  ▘▘ ▝▝']
    const gutter = 12
    const model = state.status.model || '未设置模型'
    const meta =
      `${modeColor(theme, state.status.mode)} ${theme.dim('·')} ` +
      `${theme.dim(`模型 ${model}`)} ${theme.dim('·')} ${theme.dim(`${state.plugins.length} 插件`)}`
    const details = [
      theme.bold('✻ xation'),
      meta,
      theme.dim(state.cwd || '.'),
    ]

    return logo.map(
      (left, index) =>
        `  ${theme.accent(left)}${' '.repeat(Math.max(1, gutter - textWidth(left)))}${details[index] ?? ''}`,
    )
  }

  function hintLine(state: ViewState, width: number): string {
    const left =
      state.modal !== null
        ? '按任意键关闭'
        : state.busy
          ? 'Ctrl-C 中断'
          : 'Enter 发送 · /help 命令'

    const right: string[] = []
    if (state.scroll > 0) right.push(`↑ ${state.scroll}`)
    if (state.unread > 0) right.push(`${state.unread} 条新消息`)
    right.push(state.status.model || '未设置模型')
    right.push(`${state.plugins.length} 插件`)

    const mode = state.status.mode
    const plainRight = `${mode} · ${right.join(' · ')}`
    const gap = width - textWidth(left) - textWidth(plainRight) - 1
    const spacer = ' '.repeat(Math.max(1, gap))

    return ` ${theme.dim(left)}${spacer}${modeColor(theme, mode)}${theme.dim(` · ${right.join(' · ')}`)}`
  }

  function frameLines(state: ViewState): string[] {
    const width = terminal.columns
    const height = terminal.rows
    const lines: string[] = ['']

    const notice =
      state.modal !== null
        ? state.notice ?? '按任意键关闭'
        : state.busy
          ? null
          : state.notice
    const hasNoticeLine = state.modal !== null || state.busy || state.notice !== null
    const bodyHeight = Math.max(1, height - 4 - (hasNoticeLine ? 1 : 0) - 1)
    let body: string[] = []

    if (state.modal !== null) {
      body.push(theme.accent(`— ${state.modal.title} —`))
      for (const line of state.modal.lines) body.push(line)
    } else if (state.messages.length === 0 && layout.banner) {
      body = welcome(state, width)
    } else {
      state.messages.forEach((message, index) => {
        if (index > 0 && layout.spacing === 1) body.push('')
        const prefix = rolePrefix(message.role, theme)
        const wrapped = wrap(message.text, Math.max(1, width - PREFIX_WIDTH))
        wrapped.forEach((line, lineIndex) => {
          body.push(lineIndex === 0 ? `${prefix}${line}` : `  ${line}`)
        })
      })
    }

    const maxScroll = Math.max(0, body.length - bodyHeight)
    const offset = Math.min(state.scroll, maxScroll)
    const end = body.length - offset
    const visible = body.slice(Math.max(0, end - bodyHeight), end)
    while (visible.length < bodyHeight) visible.unshift('')
    lines.push(...visible)

    if (hasNoticeLine) {
      if (state.modal !== null) lines.push(theme.accent(`  ${notice ?? ''}`))
      else if (state.busy)
        lines.push(
          `  ${theme.accent('✻')} ${theme.bold(
            fillFormat(layout.workingFormat, {
              time: formatDuration(state.status.elapsedMs),
              tokens: formatTokens(state.status.tokens),
            }),
          )}`,
        )
      else lines.push(theme.dim(`  · ${notice ?? ''}`))
    }

    const innerWidth = Math.max(0, width - 2)
    lines.push(theme.accent(`╭${'─'.repeat(innerWidth)}╮`))
    lines.push(`${theme.accent('│')}${inputLine(state, innerWidth)}${theme.accent('│')}`)
    lines.push(theme.accent(`╰${'─'.repeat(innerWidth)}╯`))

    lines.push(hintLine(state, width))

    return lines.slice(0, height)
  }

  function renderFull(state: ViewState): void {
    const lines = frameLines(state)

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

    previousFrame = lines
  }

  return {
    render(state) {
      lastState = state

      if (state.mode === 'fullscreen') {
        if (mode !== 'fullscreen') {
          terminal.write(ENTER_FULLSCREEN)
          previousFrame = []
          mode = 'fullscreen'
        }
        renderFull(state)
        return
      }

      if (mode === 'fullscreen') {
        terminal.write(LEAVE_FULLSCREEN)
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

      if (lastState.mode === 'fullscreen') {
        renderFull(lastState)
        return
      }

      printed.clear()
      ended.clear()
      promptVisible = false
      atLineStart = true
      reprintAll(lastState)

      if (!lastState.busy) {
        terminal.write(inlinePrompt(lastState, terminal.columns))
        promptVisible = true
        atLineStart = false
      }
    },

    close() {
      if (mode === 'fullscreen') terminal.write(LEAVE_FULLSCREEN)
      mode = null
    },
  }
}
