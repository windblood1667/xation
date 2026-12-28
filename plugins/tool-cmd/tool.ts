import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs'

import { buildSandbox, sandboxMode } from './sandbox.ts'
import type {
  ToolCall,
  ToolChunk,
  ToolDescriptor,
  Tools,
  ToolStreamOptions,
} from './contracts/tool/types.ts'

const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_MAX_BUFFER = 2_000_000
const DEFAULT_MAX_OUTPUT_CHARS = 20_000
const MIN_TRUNCATED_TAIL = 200
const FORCE_KILL_DELAY_MS = 300

export interface CommandToolOptions {
  readonly timeoutMs?: number
  readonly maxBuffer?: number
  readonly maxOutputChars?: number
}

interface Invocation {
  readonly program: string
  readonly args: readonly string[]
  readonly label: string
}

export interface CommandTool extends Tools {
  call(call: ToolCall, options?: ToolStreamOptions): Promise<string>
  stream(call: ToolCall, options?: ToolStreamOptions): AsyncIterable<ToolChunk>
  setWorkspace(input: string): { readonly workspace: string }
  currentWorkspace(): string
}

function shellInvocation(command: string): Invocation {
  if (process.platform === 'win32') {
    return {
      program: process.env['ComSpec'] ?? 'cmd.exe',
      args: ['/d', '/s', '/c', command],
      label: command,
    }
  }

  return {
    program: '/bin/sh',
    args: ['-c', command],
    label: command,
  }
}

function renderOutput(stdout: string, stderr: string): string {
  const out = stdout.replace(/\r\n/g, '\n')
  const err = stderr.replace(/\r\n/g, '\n')
  const parts: string[] = []
  if (out.length > 0) parts.push(out)
  if (err.length > 0) parts.push(out.length > 0 ? `[stderr]\n${err}` : err)
  return parts.join('\n').trimEnd()
}

function truncateOutput(text: string, limit: number): string {
  if (text.length <= limit) return text
  if (limit <= 80) return text.slice(0, limit)
  const headLength = Math.floor(limit * 0.4)
  const tailLength = Math.max(MIN_TRUNCATED_TAIL, limit - headLength - 40)
  const omitted = Math.max(0, text.length - headLength - tailLength)
  return `${text.slice(0, headLength)}\n…（中间省略 ${omitted} 字符）…\n${text.slice(-tailLength)}`
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

function createAsyncQueue<T>() {
  const values: T[] = []
  const waiters: Array<{
    resolve: (result: IteratorResult<T>) => void
    reject: (error: unknown) => void
  }> = []
  let ended = false
  let failure: { error: unknown } | null = null

  return {
    push(value: T): void {
      if (ended || failure !== null) return
      const waiter = waiters.shift()
      if (waiter !== undefined) {
        waiter.resolve({ value, done: false })
        return
      }
      values.push(value)
    },
    fail(error: unknown): void {
      if (ended || failure !== null) return
      failure = { error }
      while (waiters.length > 0) {
        waiters.shift()?.reject(error)
      }
    },
    close(): void {
      if (ended || failure !== null) return
      ended = true
      while (waiters.length > 0) {
        waiters.shift()?.resolve({ value: undefined, done: true })
      }
    },
    next(): Promise<IteratorResult<T>> {
      const item = values.shift()
      if (item !== undefined) return Promise.resolve({ value: item, done: false })
      if (failure !== null) {
        const err = failure.error
        failure = null
        ended = true
        return Promise.reject(err)
      }
      if (ended) return Promise.resolve({ value: undefined, done: true })
      return new Promise<IteratorResult<T>>((resolve, reject) => {
        waiters.push({ resolve, reject })
      })
    },
  }
}

function terminateTree(child: ChildProcess): () => void {
  const pid = child.pid
  if (pid === undefined) return () => {}

  if (process.platform === 'win32') {
    try {
      child.kill()
    } catch {
      // 进程可能已退出，忽略终止错误
    }
    try {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
      })
      killer.on('error', () => {
        // taskkill 不存在或进程已结束时无需再报错
      })
      killer.unref()
    } catch {
      // taskkill 启动失败时忽略，主进程句柄已发终止信号
    }
    return () => {}
  }

  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    // 进程组已退出
    return () => {}
  }

  const forceTimer = setTimeout(() => {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // 进程组已在宽限期内退出
    }
  }, FORCE_KILL_DELAY_MS)
  forceTimer.unref?.()

  return () => {
    clearTimeout(forceTimer)
  }
}

export function createCommandTool(
  workspaceInput: string,
  options: CommandToolOptions = {},
): CommandTool {
  let workspace = fs.realpathSync(workspaceInput)
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER
  const maxOutputChars = options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS

  const descriptor: ToolDescriptor = {
    name: 'run',
    kind: 'execute',
    description:
      '在工作目录执行命令。执行前会经过权限审批；传入 args 时按可执行文件运行，省略 args 时按 shell 命令运行',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: '要执行的命令名或完整 shell 命令',
        },
        args: {
          type: 'array',
          items: { type: 'string' },
          description: '可选参数；提供时不经过 shell',
        },
      },
      required: ['command'],
    },
  }

  function resolveInvocation(call: ToolCall): Invocation {
    if (call.name !== 'run') {
      throw new Error(`没有这个工具：${call.name}。下一步：用 list 查询可用工具`)
    }

    const rawCommand = call.args['command']
    if (typeof rawCommand !== 'string' || rawCommand.trim().length === 0) {
      throw new Error('run 需要非空的 command。下一步：提供要执行的命令')
    }

    let argv: string[] | undefined
    if (call.args['args'] !== undefined) {
      const rawArgs = call.args['args']
      if (!isStringArray(rawArgs)) {
        throw new Error(
          'run 的 args 必须是字符串数组。下一步：把参数逐项放进 args，或省略 args 直接传 shell 命令',
        )
      }
      argv = [...rawArgs]
    }

    return argv === undefined
      ? shellInvocation(rawCommand)
      : {
          program: rawCommand,
          args: argv,
          label: [rawCommand, ...argv].join(' '),
        }
  }

  async function* stream(
    call: ToolCall,
    streamOptions?: ToolStreamOptions,
  ): AsyncIterable<ToolChunk> {
    if (call.name !== 'run') {
      throw new Error(`没有这个工具：${call.name}。下一步：用 list 查询可用工具`)
    }
    if (streamOptions?.signal?.aborted) {
      throw new DOMException('已取消', 'AbortError')
    }

    const invocation = resolveInvocation(call)
    const plan = buildSandbox(
      process.platform,
      invocation.program,
      invocation.args,
      workspace,
      sandboxMode(),
    )

    const queue = createAsyncQueue<ToolChunk>()
    const stdoutChunks: string[] = []
    const stderrChunks: string[] = []
    let totalBytes = 0
    let aborted = false
    let timedOut = false
    let bufferExceeded = false
    let closed = false
    let settled = false
    let cancelForceKill: (() => void) | null = null

    const child = spawn(plan.program, [...plan.args], {
      cwd: workspace,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    })

    const requestStop = (): void => {
      if (cancelForceKill === null && !closed) {
        cancelForceKill = terminateTree(child)
      }
    }

    const timeoutTimer = setTimeout(() => {
      timedOut = true
      requestStop()
    }, timeoutMs)

    const onAbort = (): void => {
      aborted = true
      requestStop()
    }
    streamOptions?.signal?.addEventListener('abort', onAbort, { once: true })

    const cleanup = (): void => {
      clearTimeout(timeoutTimer)
      streamOptions?.signal?.removeEventListener('abort', onAbort)
      if (cancelForceKill !== null) {
        cancelForceKill()
        cancelForceKill = null
      }
    }

    const recordData = (chunk: Buffer, target: string[]): void => {
      if (settled || bufferExceeded) return
      totalBytes += chunk.byteLength
      if (totalBytes > maxBuffer) {
        bufferExceeded = true
        requestStop()
        return
      }
      const text = chunk.toString('utf8')
      target.push(text)
      if (text.length > 0) {
        queue.push({ type: 'output', text: text.replace(/\r\n/g, '\n') })
      }
    }

    child.stdout?.on('data', (chunk: Buffer) => recordData(chunk, stdoutChunks))
    child.stderr?.on('data', (chunk: Buffer) => recordData(chunk, stderrChunks))

    child.once('error', (error: NodeJS.ErrnoException) => {
      if (settled) return
      settled = true
      closed = true
      cleanup()
      if (error.code === 'ENOENT') {
        queue.fail(
          new Error(`找不到命令：${invocation.program}。下一步：确认命令已安装并且位于 PATH 中`),
        )
        return
      }
      queue.fail(
        new Error(
          `命令启动失败：${invocation.label.slice(0, 200)}：${error.message}。下一步：检查参数、权限和沙箱设置`,
        ),
      )
    })

    child.once('close', (code, exitSignal) => {
      closed = true
      if (settled) return
      settled = true
      cleanup()

      if (aborted) {
        queue.fail(new DOMException('已取消', 'AbortError'))
        return
      }
      if (timedOut) {
        queue.fail(
          new Error(
            `命令超时（${timeoutMs} 毫秒）：${invocation.label.slice(0, 200)}。下一步：缩短命令，或改用后台任务`,
          ),
        )
        return
      }
      if (bufferExceeded) {
        queue.fail(
          new Error(
            `命令输出超过上限：${invocation.label.slice(0, 200)}。下一步：重定向输出或缩小查询范围`,
          ),
        )
        return
      }

      const rawOutput = renderOutput(stdoutChunks.join(''), stderrChunks.join(''))
      if (code === null) {
        const reason = exitSignal === null ? '未知原因' : `信号 ${exitSignal}`
        const detail = rawOutput.slice(0, 2000)
        queue.fail(
          new Error(
            `命令没有正常结束：${invocation.label.slice(0, 200)}（${reason}）${detail.length > 0 ? `：${detail}` : ''}。下一步：检查命令是否被终止`,
          ),
        )
        return
      }

      const output = truncateOutput(rawOutput, maxOutputChars)
      if (code !== 0) {
        queue.push({
          type: 'result',
          output: output.length > 0 ? `${output}\n[退出码 ${code}]` : `[退出码 ${code}]`,
        })
      } else {
        queue.push({
          type: 'result',
          output: output.length > 0 ? output : '命令执行成功（无输出）',
        })
      }
      queue.close()
    })

    try {
      for (;;) {
        const step = await queue.next()
        if (step.done) break
        yield step.value
      }
    } finally {
      if (!closed) {
        aborted = true
        requestStop()
      }
      cleanup()
    }
  }

  async function call(toolCall: ToolCall, callOptions?: ToolStreamOptions): Promise<string> {
    let result = ''
    for await (const chunk of stream(toolCall, callOptions)) {
      if (chunk.type === 'result') result = chunk.output
    }
    return result
  }

  return {
    list: () => [descriptor],
    call,
    stream,
    setWorkspace(input) {
      const next = fs.realpathSync(input)
      workspace = next
      return { workspace: next }
    },
    currentWorkspace() {
      return workspace
    },
  }
}
