import { spawnSync } from 'node:child_process'
import fs from 'node:fs'

import { buildSandbox, sandboxMode } from './sandbox.ts'
import type { ToolCall, ToolDescriptor, Tools } from '../../contracts/tool/types.ts'

const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_MAX_BUFFER = 2_000_000
const DEFAULT_MAX_OUTPUT_CHARS = 20_000
const MIN_TRUNCATED_TAIL = 200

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

function renderOutput(stdout: string | null, stderr: string | null): string {
  const out = (stdout ?? '').replace(/\r\n/g, '\n')
  const err = (stderr ?? '').replace(/\r\n/g, '\n')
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

  return {
    list: () => [descriptor],

    call(call: ToolCall) {
      if (call.name !== 'run') {
        throw new Error(`没有这个工具：${call.name}。下一步：用 list 查询可用工具`)
      }

      const rawCommand = call.args['command']
      if (typeof rawCommand !== 'string' || rawCommand.trim().length === 0) {
        throw new Error('run 需要非空的 command。下一步：提供要执行的命令')
      }
      const command = rawCommand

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

      const invocation =
        argv === undefined
          ? shellInvocation(command)
          : {
              program: command,
              args: argv,
              label: [command, ...argv].join(' '),
            }
      const plan = buildSandbox(
        process.platform,
        invocation.program,
        invocation.args,
        workspace,
        sandboxMode(),
      )

      const result = spawnSync(plan.program, [...plan.args], {
        cwd: workspace,
        timeout: timeoutMs,
        maxBuffer,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      if (result.error !== undefined) {
        const code = (result.error as NodeJS.ErrnoException).code
        if (code === 'ETIMEDOUT') {
          throw new Error(
            `命令超时（${timeoutMs} 毫秒）：${invocation.label.slice(0, 200)}。下一步：缩短命令，或改用后台任务`,
          )
        }
        if (code === 'ENOENT') {
          throw new Error(
            `找不到命令：${invocation.program}。下一步：确认命令已安装并且位于 PATH 中`,
          )
        }
        if (code === 'ENOBUFS') {
          throw new Error(
            `命令输出超过上限：${invocation.label.slice(0, 200)}。下一步：重定向输出或缩小查询范围`,
          )
        }
        throw new Error(
          `命令启动失败：${invocation.label.slice(0, 200)}：${result.error.message}。下一步：检查参数、权限和沙箱设置`,
        )
      }

      const output = truncateOutput(
        renderOutput(result.stdout, result.stderr),
        maxOutputChars,
      )

      if (result.status === null) {
        const reason = result.signal === null ? '未知原因' : `信号 ${result.signal}`
        const detail = renderOutput(result.stdout, result.stderr).slice(0, 2000)
        throw new Error(
          `命令没有正常结束：${invocation.label.slice(0, 200)}（${reason}）${detail.length > 0 ? `：${detail}` : ''}。下一步：检查命令是否被终止`,
        )
      }

      if (result.status !== 0) {
        return output.length > 0
          ? `${output}\n[退出码 ${result.status}]`
          : `[退出码 ${result.status}]`
      }

      return output.length > 0 ? output : '命令执行成功（无输出）'
    },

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
