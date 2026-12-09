import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { buildSandbox, sandboxMode } from './sandbox.ts'
import type { ToolCall, ToolDescriptor, Tools } from '../../contracts/tool/types.ts'

const COMMANDS = new Set(process.platform === 'win32' ? [] : ['ls', 'cat', 'pwd', 'wc'])
const GIT_READONLY = new Set([
  'status',
  'log',
  'diff',
  'show',
  'branch',
  'rev-parse',
  '--version',
])

export interface CommandTool extends Tools {
  setWorkspace(input: string): { readonly workspace: string }
  currentWorkspace(): string
}

export function createCommandTool(workspaceInput: string): CommandTool {
  let workspace = fs.realpathSync(workspaceInput)

  const descriptor: ToolDescriptor = {
    name: 'run',
    kind: 'execute',
    description: '执行只读命令：ls / cat / pwd / wc，以及 git 的只读子命令',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '命令名' },
        args: { type: 'array', items: { type: 'string' }, description: '参数，相对路径' },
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

      const command = String(call.args['command'] ?? '')
      const args = Array.isArray(call.args['args']) ? call.args['args'].map(String) : []

      if (!COMMANDS.has(command) && command !== 'git') {
        throw new Error(
          `命令不在允许列表：${command}。下一步：只用 ls / cat / pwd / wc / git`,
        )
      }

      if (command === 'git' && !GIT_READONLY.has(args[0] ?? '')) {
        throw new Error(
          `git 子命令不在允许列表：${args[0] ?? ''}。下一步：只用 status / log / diff / show / branch`,
        )
      }

      for (const arg of args) {
        if (path.isAbsolute(arg) || arg.includes('..')) {
          throw new Error(`参数越界：${arg}。下一步：只用工作目录内的相对路径`)
        }
      }

      const plan = buildSandbox(process.platform, command, args, workspace, sandboxMode())

      try {
        const output = execFileSync(plan.program, [...plan.args], {
          cwd: workspace,
          timeout: plan.sandboxed ? 15_000 : 5000,
          maxBuffer: 200_000,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        return output.slice(0, 20_000)
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(`命令失败：${command} ${args.join(' ')}：${reason}。下一步：检查参数或沙箱设置`)
      }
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
