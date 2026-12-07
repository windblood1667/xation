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
import type { Key, Renderer, ViewEvent, ViewModal } from '../../tui/src/index.ts'

type Ask = (reason: string, modal: ViewModal) => Promise<boolean>

interface Verdict {
  readonly decision: 'allow' | 'deny' | 'ask'
  readonly reason: string
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

let loop: Client
let tools: Client
let policy: Client
let host: Client
let mode = 'unknown'

const runtime = await serve({
  name: 'channel-terminal',
  version: '0.0.1',
  provides: { channel: '1.0.0' },
  requires: { 'chat-loop': '^1.0.0', tool: '^1.0.0', policy: '^1.0.0', host: '^1.0.0' },
  methods: {},
})

loop = runtime.client('chat-loop')
tools = runtime.client('tool')
policy = runtime.client('policy')
host = runtime.client('host')
mode = String(await policy.call('getMode', {}))

interface PluginStatus {
  readonly name: string
  readonly version: string
  readonly state: string
  readonly provides?: Record<string, string>
  readonly requires?: Record<string, string>
}

async function pluginStatus(): Promise<PluginStatus[]> {
  return (await host.call('status', {})) as PluginStatus[]
}

function compactLine(plugin: PluginStatus): string {
  return `${plugin.name} ${plugin.state === 'active' ? '✓' : plugin.state}`
}

async function pluginLines(): Promise<string[]> {
  return (await pluginStatus()).map(compactLine)
}

async function pluginDetails(): Promise<string[]> {
  return (await pluginStatus()).map((plugin) => {
    const provides = Object.entries(plugin.provides ?? {})
      .map(([name, version]) => `${name}@${version}`)
      .join(', ')
    const requires = Object.entries(plugin.requires ?? {})
      .map(([name, range]) => `${name}@${range}`)
      .join(', ')

    const state = plugin.state === 'active' ? '✓' : plugin.state
    const parts = [`${plugin.name}@${plugin.version} ${state}`]
    if (provides.length > 0) parts.push(`提供: ${provides}`)
    if (requires.length > 0) parts.push(`需要: ${requires}`)
    return parts.join('  ')
  })
}

const startPlugins = await pluginLines()

async function decide(name: string, kind: string): Promise<Verdict> {
  return (await policy.call('decide', { tool: { name, kind } })) as Verdict
}

async function readPrevious(path: string): Promise<string | null> {
  try {
    return await runTool('read', { path })
  } catch {
    return null
  }
}

function previewDiff(previous: string | null, next: string): string[] {
  const oldLines = previous === null ? [] : previous.split('\n')
  const nextLines = next.split('\n')
  const lines: string[] = []

  lines.push(previous === null ? '（新文件）' : `旧文件 ${oldLines.length} 行`)
  lines.push(`+ 新内容 ${nextLines.length} 行`)

  for (const line of nextLines.slice(0, 8)) lines.push(`+ ${line}`)
  if (nextLines.length > 8) lines.push(`+ …还有 ${nextLines.length - 8} 行`)

  return lines
}

async function runTool(name: string, args: Record<string, unknown>): Promise<string> {
  return String(await tools.call('call', { name, args }))
}

async function turn(text: string, onText: (chunk: string) => void, signal?: AbortSignal): Promise<void> {
  const options = signal === undefined ? {} : { signal }

  for await (const event of loop.stream('turn', { text }, options)) {
    const chunk = event as {
      readonly type?: string
      readonly text?: string
      readonly name?: string
      readonly output?: string
    }

    if (chunk.type === 'text') onText(chunk.text ?? '')
  }
}

async function executeCommand(text: string, ask: Ask): Promise<string | null> {
  if (!text.startsWith('/')) return null

  const command = text.split(' ')[0] ?? ''
  const rest = text.slice(command.length).trim()

  switch (command) {
    case '/help':
      return '命令：/ls [目录]  /read <文件>  /write <文件> <内容>  /mode <模式>  /plugins  /tui'

    case '/plugins':
      return (await pluginDetails()).join('\n')

    case '/session': {
      const info = (await loop.call('sessionInfo', {})) as {
        id: string
        resumed: boolean
        messages: number
      }
      return `${info.id}（${info.resumed ? '已续接' : '新会话'}，${info.messages} 条记录）`
    }

    case '/mode': {
      if (rest.length === 0) return `当前模式：${mode}`
      try {
        mode = String(await policy.call('setMode', { mode: rest }))
        return `模式已切到 ${mode}`
      } catch (error) {
        return messageOf(error)
      }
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
      const verdict = await decide('write', 'edit')

      if (verdict.decision === 'deny') return `已拒绝：${verdict.reason}`

      if (verdict.decision === 'ask') {
        const previous = await readPrevious(target)
        const approved = await ask(verdict.reason, {
          title: `写入 ${target}`,
          lines: previewDiff(previous, content),
        })
        if (!approved) return '已取消'
        await policy.call('allowForSession', { name: 'write' })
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
  state = applyEvent(state, { type: 'plugins', plugins: startPlugins })
  let editor = createEditor()
  let active: AbortController | null = null
  let approval: ((approved: boolean) => void) | null = null
  let modalClose = false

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

  async function refreshPlugins(): Promise<void> {
    try {
      set({ type: 'plugins', plugins: await pluginLines() })
    } catch {
      // 状态刷新失败不影响对话
    }
  }

  function shutdown(): never {
    renderer.close()
    runtime.close()
    process.exit(0)
  }

  function askApproval(reason: string, modal: ViewModal): Promise<boolean> {
    set({ type: 'modal', modal })
    set({ type: 'notice', text: `${reason}：按 y 允许并记住本次会话，其它键取消` })
    return new Promise((resolve) => {
      approval = resolve
    })
  }

  async function submit(text: string): Promise<void> {
    if (text === '/tui') {
      const next = state.mode === 'inline' ? 'fullscreen' : 'inline'
      set({ type: 'mode', mode: next })
      writeMode(next)
      return
    }

    if (text === '/plugins') {
      const lines = await pluginDetails()
      set({ type: 'modal', modal: { title: '插件', lines } })
      set({ type: 'notice', text: '按任意键关闭' })
      modalClose = true
      return
    }

    if (text.startsWith('/')) {
      try {
        const output = await executeCommand(text, askApproval)
        if (output !== null) set({ type: 'tool', text: output })
        set({ type: 'status', status: { mode } })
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
        controller.signal,
      )
      set({ type: 'assistant.end', id })
    } catch (error) {
      set({ type: 'notice', text: `出错了：${messageOf(error)}` })
    } finally {
      active = null
      set({ type: 'busy', busy: false })
      void refreshPlugins()
    }
  }

  function handleKey(key: Key): void {
    if (key.type === 'ctrl-d') shutdown()

    if (modalClose) {
      modalClose = false
      set({ type: 'modal', modal: null })
      set({ type: 'notice', text: '' })
      return
    }

    if (approval !== null) {
      const resolve = approval
      approval = null
      const approved = key.type === 'text' && (key.text === 'y' || key.text === 'Y')
      set({ type: 'modal', modal: null })
      set({ type: 'notice', text: approved ? '已允许' : '已取消' })
      resolve(approved)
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
  const noApproval: Ask = async () => false

  for await (const line of lines) {
    const text = line.trim()
    if (text.length === 0) continue

    try {
      if (text.startsWith('/')) {
        const output = await executeCommand(text, noApproval)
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
