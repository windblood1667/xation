import type { ViewMessage, ViewState } from './store.ts'
import type { RendererOptions, Theme } from './theme.ts'
import { createTheme } from './theme.ts'
import { textWidth, truncate, wrap } from './wrap.ts'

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
      return theme.dim('· ')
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

function fit(text: string, width: number): string {
  const clipped = truncate(text, width)
  return clipped + ' '.repeat(Math.max(0, width - textWidth(clipped)))
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function createRenderer(
  terminal: Terminal,
  options: RendererOptions = {},
): Renderer {
  const theme = createTheme(options.color ?? true)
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
    const prompt = '> '
    let window = state.input

    while (window.length > 0 && textWidth(prompt + window) > width) {
      window = window.slice(1)
    }

    return `${theme.accent(prompt)}${window}`
  }

  function inputLine(state: ViewState, width: number): string {
    const prompt = '> '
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
    const boxWidth = Math.min(Math.max(34, width - 10), 68)
    const inner = boxWidth - 4
    const pad = ' '.repeat(Math.max(0, Math.floor((width - boxWidth) / 2)))
    const lines: string[] = []

    const row = (text: string): string =>
      `${pad}${theme.gray('│ ')}${fit(text, inner)}${theme.gray(' │')}`

    lines.push(`${pad}${theme.gray(`╭${'─'.repeat(boxWidth - 2)}╮`)}`)
    lines.push(row(theme.accent(theme.bold('✻ xation'))))
    lines.push(row(theme.dim('一切皆插件的 Agent Harness')))
    lines.push(row(''))
    lines.push(row(`${theme.dim('模型')}   ${state.status.model || '未设置'}`))
    lines.push(row(`${theme.dim('模式')}   ${modeColor(theme, state.status.mode)}`))
    lines.push(row(`${theme.dim('目录')}   ${state.cwd || '.'}`))
    lines.push(row(`${theme.dim('插件')}   ${state.plugins.length}`))
    lines.push(row(''))
    lines.push(row(theme.dim('输入内容开始 · /help 查看命令 · /tui default 切回普通视图')))
    lines.push(`${pad}${theme.gray(`╰${'─'.repeat(boxWidth - 2)}╯`)}`)

    return lines
  }

  function frameLines(state: ViewState): string[] {
    const width = terminal.columns
    const height = terminal.rows
    const lines: string[] = []

    const scrollHint = state.scroll > 0 ? `  ↑ ${state.scroll}` : ''
    const unreadHint = state.unread > 0 ? `  ${state.unread} 条新消息` : ''
    const rest = `  ${state.status.mode}  ${state.status.model || '未设置模型'}${scrollHint}${unreadHint}`
    lines.push(theme.accent(theme.bold('✻ xation')) + theme.gray(truncate(rest, Math.max(0, width - 10))))
    lines.push(theme.gray('─'.repeat(Math.max(0, width))))

    const bodyHeight = Math.max(1, height - 7)
    let body: string[] = []

    if (state.modal !== null) {
      body.push(theme.accent(`— ${state.modal.title} —`))
      for (const line of state.modal.lines) body.push(truncate(line, width))
    } else if (state.messages.length === 0) {
      body = welcome(state, width)
    } else {
      for (const message of state.messages) {
        const prefix = rolePrefix(message.role, theme)
        const wrapped = wrap(message.text, Math.max(1, width - PREFIX_WIDTH))
        wrapped.forEach((line, index) => {
          body.push(index === 0 ? `${prefix}${line}` : `  ${line}`)
        })
      }
    }

    const maxScroll = Math.max(0, body.length - bodyHeight)
    const offset = Math.min(state.scroll, maxScroll)
    const end = body.length - offset
    const visible = body.slice(Math.max(0, end - bodyHeight), end)
    while (visible.length < bodyHeight) visible.unshift('')
    lines.push(...visible)

    const status = `${modeColor(theme, state.status.mode)} ${theme.dim('·')} ${theme.dim(state.status.model || '未设置模型')} ${theme.dim('·')} ${theme.dim(`${state.plugins.length} 插件`)}`
    lines.push(status)

    const innerWidth = Math.max(0, width - 2)
    lines.push(theme.accent(`╭${'─'.repeat(innerWidth)}╮`))
    lines.push(`${theme.accent('│')}${inputLine(state, innerWidth)}${theme.accent('│')}`)
    lines.push(theme.accent(`╰${'─'.repeat(innerWidth)}╯`))

    const footer =
      state.modal !== null
        ? state.notice ?? '按任意键关闭'
        : state.busy
          ? '思考中…   Ctrl-C 中断'
          : `${state.notice ?? 'Enter 发送 · /help 命令 · /tui default 切回 · Ctrl-C 中断'}${state.scroll > 0 ? '  ·  Ctrl+End 回到底部' : ''}`

    lines.push(theme.dim(truncate(footer, width)))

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
