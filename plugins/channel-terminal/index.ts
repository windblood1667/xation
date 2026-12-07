import readline from 'node:readline'

import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { applyEvent, createEditor, createRenderer, initialState, parseKeys, applyKey } from '../../tui/src/index.ts'
import type { Key, Renderer, ViewEvent } from '../../tui/src/index.ts'

let loop: Client

const runtime = await serve({
  name: 'channel-terminal',
  version: '0.0.1',
  provides: { channel: '1.0.0' },
  requires: { 'chat-loop': '^1.0.0' },
  methods: {},
})

loop = runtime.client('chat-loop')

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function turn(
  text: string,
  onText: (chunk: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const options = signal === undefined ? {} : { signal }

  for await (const event of loop.stream('turn', { text }, options)) {
    const chunk = event as { readonly type?: string; readonly text?: string }
    if (chunk.type === 'text') onText(chunk.text ?? '')
  }
}

if (process.stdin.isTTY) {
  runInteractive()
} else {
  await runPipe()
}

function runInteractive(): void {
  let state = initialState()
  let editor = createEditor()
  let active: AbortController | null = null
  let renderer: Renderer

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

  renderer = createRenderer(terminal)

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
      set({ type: 'mode', mode: state.mode === 'inline' ? 'fullscreen' : 'inline' })
      set({ type: 'notice', text: state.mode === 'inline' ? '已切到普通视图' : '已切到全屏视图' })
      return
    }

    if (text.startsWith('/')) {
      set({ type: 'notice', text: `未知命令：${text}` })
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
      await turn(text, (chunk) => process.stdout.write(chunk))
    } catch (error) {
      process.stderr.write(`${messageOf(error)}\n`)
    }

    process.stdout.write('\n')
  }

  runtime.close()
  process.exit(0)
}
