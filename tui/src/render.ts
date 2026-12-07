import type { ViewMessage, ViewState } from './store.ts'
import { textWidth, truncate, wrap } from './wrap.ts'

export interface Terminal {
  write(text: string): void
  readonly columns: number
  readonly rows: number
}

export interface Renderer {
  render(state: ViewState): void
  close(): void
}

const ENTER_FULLSCREEN = '\x1b[?1049h\x1b[?25l'
const LEAVE_FULLSCREEN = '\x1b[?25h\x1b[?1049l'
const PREFIX_WIDTH = 4

function rolePrefix(role: ViewMessage['role']): string {
  switch (role) {
    case 'user':
      return '你› '
    case 'assistant':
      return 'ai› '
    case 'tool':
      return '工› '
    case 'system':
      return '系› '
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function createRenderer(terminal: Terminal): Renderer {
  let mode: ViewState['mode'] | null = null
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
      terminal.write(`${rolePrefix(message.role)}${message.text}\n`)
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
        if (already === 0) terminal.write(rolePrefix(message.role))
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
      terminal.write(`· ${state.notice}\n`)
      lastNotice = state.notice
      atLineStart = true
    }

    const modalKey = state.modal === null ? '' : JSON.stringify(state.modal)
    if (state.modal !== null && modalKey !== lastModalKey) {
      if (!atLineStart) terminal.write('\n')
      terminal.write(`— ${state.modal.title} —\n`)
      for (const line of state.modal.lines) terminal.write(`${line}\n`)
      lastModalKey = modalKey
      atLineStart = true
    }
    if (state.modal === null) lastModalKey = ''

    const streaming = state.messages.some((message) => !message.done)

    if (!state.busy && !streaming) {
      if (!atLineStart) terminal.write('\n')
      terminal.write(`> ${state.input}`)
      promptVisible = true
      atLineStart = false
    }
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

    const body = `${prompt}${before}\x1b[7m${at}\x1b[27m${after}`
    const used = textWidth(prompt + windowText) + 1
    const padding = Math.max(0, width - used)

    return `${body}${' '.repeat(padding)}`
  }

  function frameLines(state: ViewState): string[] {
    const width = terminal.columns
    const height = terminal.rows
    const lines: string[] = []

    const scrollHint = state.scroll > 0 ? `   ↑ ${state.scroll}` : ''
    const header = `xation   ${state.status.mode}   ${state.status.model}   ${state.plugins.length} 插件${scrollHint}`
    lines.push(truncate(header, width))
    lines.push('─'.repeat(Math.max(0, width)))

    const bodyHeight = Math.max(1, height - 6)
    const body: string[] = []

    if (state.modal !== null) {
      body.push(`— ${state.modal.title} —`)
      for (const line of state.modal.lines) body.push(truncate(line, width))
    } else {
      for (const message of state.messages) {
        const prefix = rolePrefix(message.role)
        for (const line of wrap(message.text, Math.max(1, width - PREFIX_WIDTH))) {
          body.push(`${prefix}${line}`)
        }
      }
    }

    const maxScroll = Math.max(0, body.length - bodyHeight)
    const offset = Math.min(state.scroll, maxScroll)
    const end = body.length - offset
    const visible = body.slice(Math.max(0, end - bodyHeight), end)
    while (visible.length < bodyHeight) visible.unshift('')
    lines.push(...visible)

    const innerWidth = Math.max(0, width - 2)
    lines.push(`╭${'─'.repeat(innerWidth)}╮`)
    lines.push(`│${inputLine(state, innerWidth)}│`)
    lines.push(`╰${'─'.repeat(innerWidth)}╯`)

    const footer =
      state.modal !== null
        ? state.notice ?? '按任意键关闭'
        : state.busy
          ? '思考中…   Ctrl-C 中断'
          : state.notice ?? 'Enter 发送 · /tui 普通视图 · ↑↓ 历史 · Ctrl-C 中断 · Ctrl-D 退出'

    lines.push(truncate(footer, width))

    return lines.slice(0, height)
  }

  function renderFull(state: ViewState): void {
    const lines = frameLines(state)

    let firstDifference = 0
    while (
      firstDifference < lines.length &&
      firstDifference < previousFrame.length &&
      lines[firstDifference] === previousFrame[firstDifference]
    ) {
      firstDifference += 1
    }

    for (let index = firstDifference; index < lines.length; index += 1) {
      terminal.write(`\x1b[${index + 1};1H\x1b[K${lines[index]}`)
    }
    terminal.write(`\x1b[${lines.length + 1};1H\x1b[J`)

    previousFrame = lines
  }

  return {
    render(state) {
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

    close() {
      if (mode === 'fullscreen') terminal.write(LEAVE_FULLSCREEN)
      mode = null
    },
  }
}
