import readline from 'node:readline'

import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import {
  applyEvent,
  applyKey,
  createEditor,
  createRenderer,
  initialState,
  parseKeys,
  readMode,
  writeMode,
} from '../../tui/src/index.ts'
import type { Key, Renderer, ViewEvent } from '../../tui/src/index.ts'

type Mode = 'manual' | 'acceptEdits' | 'plan' | 'auto'

const MODES: readonly Mode[] = ['manual', 'acceptEdits', 'plan', 'auto']

function modeFromEnv(): Mode {
  const value = process.env['XATION_MODE'] as Mode | undefined
  return value !== undefined && MODES.includes(value) ? value : 'manual'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

let loop: Client
let tools: Client
let mode: Mode = modeFromEnv()

const runtime = await serve({
  name: 'channel-terminal',
  version: '0.0.1',
  provides: { channel: '1.0.0' },
  requires: { 'chat-loop': '^1.0.0', tool: '^1.0.0' },
  methods: {},
})

loop = runtime.client('chat-loop')
tools = runtime.client('tool')

async function runTool(name: string, args: Record<string, unknown>): Promise<string> {
  const output = await tools.call('call', { name, args })
  return String(output)
}

async function turn(
  text: string,
  onText: (chunk: string) => void,
  onTool?: (name: string, output: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const options = signal === undefined ? {} : { signal }
  const editable = mode === 'acceptEdits' || mode === 'auto'

  for await (const event of loop.stream('turn', { text, allowEdits: editable }, options)) {
    const chunk = event as {
      readonly type?: string
      readonly text?: string
      readonly name?: string
      readonly output?: string
    }

    if (chunk.type === 'text') onText(chunk.text ?? '')
    if (chunk.type === 'tool') onTool?.(chunk.name ?? '', chunk.output ?? '')
  }
}

async function executeCommand(text: string): Promise<string | null> {
  if (!text.startsWith('/')) return null

  const command = text.split(' ')[0] ?? ''
  const rest = text.slice(command.length).trim()

  switch (command) {
    case '/help':
      return '命令：/ls [目录]  /read <文件>  /write <文件> <内容>  /mode <模式>  /tui'

    case '/mode': {
      if (!MODES.includes(rest as Mode)) {
        return '模式只能是 manual / acceptEdits / plan / auto'
      }
      mode = rest as Mode
      return `模式已切到 ${mode}`
    }

    case '/ls':
      return runTool('list', { path: rest.length > 0 ? rest : '.' })

    case '/read':
      if (rest.length === 0) return '用法：/read <文件>'
      return runTool('read', { path: rest })

    case '/write': {
      const space = rest.indexOf(' ')
      if (space === -1) return '用法：/write <文件> <内容>'
      const target = rest.slice(0, space)
      const content = rest.slice(space + 1)

      if (mode === 'plan') return 'plan 模式不允许写入'
      if (mode === 'manual') {
        return 'manual 模式下写入需要确认：交互界面里会问；管道模式请先 /mode acceptEdits'
      }
      return runTool('write', { path: target, content })
    }

    default:
      return `未知命令：${command}。敲 /help 看看`
  }
}

if (process.stdin.isTTY) {
  runInteractive()
} else {
  await runPipe()
}

function runInteractive(): void {
  let state = applyEvent(initialState(readMode()), { type: 'status', status: { mode } })
  let editor = createEditor()
  let active: AbortController | null = null
  let pending: { readonly onYes: () => void } | null = null

  const terminal = {
    write: (text: string): void => {
      process.stdout.write(text)
    },
    get columns(): number {
      return process.stdout.columns ?? 80
    },
    get rows(): number {
      return process.stdout.rows ?? 24
    },
  }

  const renderer: Renderer = createRenderer(terminal)

  function set(event: ViewEvent): void {
    state = applyEvent(state, event)
    renderer.render(state)
  }

  function shutdown(): never {
    renderer.close()
    runtime.close()
    process.exit(0)
  }

  async function submit(text: string): Promise<void> {
    if (text === '/tui') {
      const next = state.mode === 'inline' ? 'fullscreen' : 'inline'
      set({ type: 'mode', mode: next })
      writeMode(next)
      return
    }

    if (text.startsWith('/write ') && mode === 'manual') {
      const rest = text.slice('/write '.length)
      const space = rest.indexOf(' ')
      if (space !== -1) {
        const target = rest.slice(0, space)
        const content = rest.slice(space + 1)
        pending = {
          onYes: () => {
            void runTool('write', { path: target, content }).then(
              (output) => set({ type: 'tool', text: output }),
              (error: unknown) => set({ type: 'notice', text: `出错了：${messageOf(error)}` }),
            )
          },
        }
        set({ type: 'notice', text: `允许写入 ${target}？按 y 允许，其它键取消` })
        return
      }
    }

    if (text.startsWith('/')) {
      try {
        const output = await executeCommand(text)
        if (output !== null) {
          set({ type: 'tool', text: output })
          set({ type: 'status', status: { mode } })
        }
      } catch (error) {
        set({ type: 'notice', text: `出错了：${messageOf(error)}` })
      }
      return
    }

    if (active !== null) {
      set({ type: 'notice', text: '正在回答，等这一轮结束' })
      return
    }

    const id = `a-${Date.now()}`
    set({ type: 'user', text })
    set({ type: 'busy', busy: true })

    const controller = new AbortController()
    active = controller

    try {
      await turn(
        text,
        (chunk) => set({ type: 'assistant.delta', id, text: chunk }),
        (name, output) => set({ type: 'tool', text: `${name}：${output.slice(0, 120)}` }),
        controller.signal,
      )
      set({ type: 'assistant.end', id })
    } catch (error) {
      set({ type: 'notice', text: `出错了：${messageOf(error)}` })
    } finally {
      active = null
      set({ type: 'busy', busy: false })
    }
  }

  function handleKey(key: Key): void {
    if (key.type === 'ctrl-d') shutdown()

    if (pending !== null) {
      const approved = key.type === 'text' && (key.text === 'y' || key.text === 'Y')
      const callback = pending.onYes
      pending = null
      set({ type: 'notice', text: approved ? '已允许' : '已取消' })
      if (approved) callback()
      return
    }

    if (key.type === 'ctrl-c') {
      if (active !== null) {
        active.abort()
        return
      }
      if (editor.text.length > 0) {
        editor = createEditor(editor.history)
        set({ type: 'input', text: '' })
        return
      }
      shutdown()
    }

    const result = applyKey(editor, key)
    editor = result.editor
    set({ type: 'input', text: editor.text })

    if (result.submit !== undefined) void submit(result.submit)
  }

  process.stdout.on('resize', () => renderer.render(state))
  process.stdin.setRawMode(true)
  process.stdin.resume()
  process.stdin.on('data', (chunk: Buffer) => {
    for (const key of parseKeys(chunk)) handleKey(key)
  })

  renderer.render(state)
}

async function runPipe(): Promise<void> {
  const lines = readline.createInterface({ input: process.stdin, terminal: false })

  for await (const line of lines) {
    const text = line.trim()
    if (text.length === 0) continue

    try {
      if (text.startsWith('/')) {
        const output = await executeCommand(text)
        if (output !== null) process.stdout.write(`${output}\n`)
        continue
      }

      await turn(text, (chunk) => process.stdout.write(chunk))
      process.stdout.write('\n')
    } catch (error) {
      process.stderr.write(`${messageOf(error)}\n`)
    }
  }

  runtime.close()
  process.exit(0)
}
