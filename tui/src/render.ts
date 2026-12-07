import type { ViewMessage, ViewState } from './store.ts'
import { truncate, wrap } from './wrap.ts'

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

export function createRenderer(terminal: Terminal): Renderer {
  let mode: ViewState['mode'] | null = null
  const printed = new Map<string, number>()
  const ended = new Set<string>()
  let previousFrame: string[] = []
  let lastNotice: string | null = null
  let promptVisible = false
  let atLineStart = true
  let lastModalKey = ""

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

  function clearPrompt(): void {
    if (!promptVisible) return
    terminal.write('\r\x1b[K')
    promptVisible = false
    atLineStart = true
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

  function frameLines(state: ViewState): string[] {
    const width = terminal.columns
    const height = terminal.rows

    const header = truncate(
      `pluga   ${state.status.mode}   ${state.status.model}   ${Math.round(state.status.elapsedMs / 1000)}s`,
      width,
    )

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

    const bodyHeight = Math.max(1, height - 5)
    const visible = body.slice(-bodyHeight)
    while (visible.length < bodyHeight) visible.unshift('')

    const footer =
      state.modal !== null
        ? '按 y 允许并记住本次会话，其它键取消'
        : state.busy
          ? '思考中…   Ctrl-C 中断'
          : `${state.notice ?? ''}   /tui 切换视图   Ctrl-D 退出`

    const plugins =
      state.plugins.length > 0 ? truncate(`插件 ${state.plugins.join(' · ')}`, width) : ''

    return [
      header,
      '─'.repeat(Math.max(0, width)),
      ...visible,
      plugins,
      truncate(`> ${state.input}`, width),
      truncate(footer, width),
    ]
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
