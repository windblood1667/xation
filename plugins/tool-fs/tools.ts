import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

import type { LspBridge } from './lsp.ts'
import type { McpBridge } from './mcp.ts'

const MAX_READ_BYTES = 200_000
const CHECKPOINT_KEEP = 20

import type { ToolCall, ToolDescriptor, Tools } from '../../contracts/tool/types.ts'
import { xationHome } from '../../sdk/src/index.ts'

export type { ToolCall, ToolDescriptor, Tools } from '../../contracts/tool/types.ts'

export interface CheckpointOptions {
  readonly enabled?: boolean
  readonly directory?: string
  readonly mcp?: McpBridge
  readonly lsp?: LspBridge
  readonly now?: () => number
}

interface Checkpoint {
  readonly path: string
  readonly absolute: string
  readonly content: string
  readonly at: number
}

function inside(workspace: string, target: string): string {  const absolute = path.resolve(workspace, target)

  if (absolute !== workspace && !absolute.startsWith(workspace + path.sep)) {
    throw new Error(`路径越界：${target}。下一步：只访问工作目录内的文件`)
  }

  let probe = absolute
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe)
    if (parent === probe) break
    probe = parent
  }

  const real = fs.realpathSync(probe)
  if (real !== workspace && !real.startsWith(workspace + path.sep)) {
    throw new Error(`路径经过符号链接跑到了工作目录外：${target}。下一步：改用目录内的真实路径`)
  }

  return absolute
}

function git(workspace: string, args: readonly string[]): string {
  const result = spawnSync('git', args, {
    cwd: workspace,
    encoding: 'utf8',
    timeout: 30_000,
  })

  if (result.error !== undefined || result.status !== 0) {
    const detail = (result.stderr || result.stdout || result.error?.message || '').trim()
    throw new Error(
      `git ${args.join(' ')} 失败：${detail || '没有输出'}。下一步：确认这是 git 仓库且工作区干净`,
    )
  }

  return (result.stdout || '').trim()
}

function branchName(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value) || value.includes('..') || value.startsWith('-')) {
    throw new Error(`分支名不合法：${value}。下一步：只用字母、数字、点、下划线、斜杠`)
  }
  return value
}

export interface ToolsWithWorkspace extends Tools {
  setWorkspace(input: string): { readonly workspace: string }
  currentWorkspace(): string
}

export function createTools(workspaceInput: string, options: CheckpointOptions = {}): ToolsWithWorkspace {
  let workspace = fs.realpathSync(workspaceInput)
  const checkpointEnabled =
    options.enabled ?? process.env['XATION_CHECKPOINTING'] !== '0'
  const checkpointDir =
    options.directory ??
    process.env['XATION_CHECKPOINT_DIR'] ??
    path.join(xationHome(), 'checkpoints')

  function checkpointFolder(target: string): string {
    const hash = crypto.createHash('sha256').update(target).digest('hex').slice(0, 16)
    return path.join(checkpointDir, hash)
  }

  function snapshot(target: string): void {
    if (!checkpointEnabled || !fs.existsSync(target)) return

    const stats = fs.statSync(target)
    if (!stats.isFile()) return

    const content = fs.readFileSync(target, 'utf8')
    const folder = checkpointFolder(target)
    fs.mkdirSync(folder, { recursive: true })

    const record: Checkpoint = {
      path: path.relative(workspace, target),
      absolute: target,
      content,
      at: options.now?.() ?? Date.now(),
    }
    fs.writeFileSync(
      path.join(folder, `${record.at}-${Math.random().toString(16).slice(2, 8)}.json`),
      JSON.stringify(record),
      'utf8',
    )

    const files = fs
      .readdirSync(folder)
      .filter((name) => name.endsWith('.json'))
      .sort()
    for (const name of files.slice(0, Math.max(0, files.length - CHECKPOINT_KEEP))) {
      fs.rmSync(path.join(folder, name), { force: true })
    }
  }

  function allCheckpoints(): Checkpoint[] {
    if (!fs.existsSync(checkpointDir)) return []
    const records: Checkpoint[] = []
    for (const entry of fs.readdirSync(checkpointDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const directory = path.join(checkpointDir, entry.name)
      for (const name of fs.readdirSync(directory)) {
        if (!name.endsWith('.json')) continue
        try {
          const record = JSON.parse(
            fs.readFileSync(path.join(directory, name), 'utf8'),
          ) as Checkpoint
          if (!record.absolute.startsWith(workspace + path.sep)) continue
          records.push(record)
        } catch {
          // 坏掉的检查点跳过，不影响其余记录
        }
      }
    }
    return records
  }

  function rewindBefore(at: number): { readonly files: number } {
    const firstAfter = new Map<string, Checkpoint>()
    for (const record of allCheckpoints()) {
      if (record.at <= at) continue
      const current = firstAfter.get(record.absolute)
      if (current === undefined || record.at < current.at) {
        firstAfter.set(record.absolute, record)
      }
    }

    let files = 0
    for (const [absolute, checkpoint] of firstAfter) {
      snapshot(absolute)
      fs.writeFileSync(absolute, checkpoint.content, 'utf8')
      files += 1
    }
    return { files }
  }

  function latestCheckpoint(target?: string): Checkpoint | null {
    if (!checkpointEnabled || !fs.existsSync(checkpointDir)) return null

    const folders = target === undefined
      ? fs.readdirSync(checkpointDir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
      : [null]

    let best: Checkpoint | null = null
    for (const folder of folders) {
      const directory =
        target === undefined
          ? path.join(checkpointDir, folder?.name ?? '')
          : checkpointFolder(target)
      if (!fs.existsSync(directory)) continue

      for (const name of fs.readdirSync(directory)) {
        if (!name.endsWith('.json')) continue
        try {
          const record = JSON.parse(
            fs.readFileSync(path.join(directory, name), 'utf8'),
          ) as Checkpoint
          if (!record.absolute.startsWith(workspace + path.sep)) continue
          if (target !== undefined && record.absolute !== target) continue
          if (best === null || record.at > best.at) best = record
        } catch {
          // 坏掉的检查点跳过，不影响其余记录
        }
      }
    }

    return best
  }

  return {
    list() {
      return [
        ...(options.mcp?.tools ?? []),
        ...(options.lsp?.tools ?? []),
        {
          name: 'read',
          kind: 'read',
          description: '读取工作目录内的文件',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string', description: '相对工作目录的文件路径' } },
            required: ['path'],
          },
        },
        {
          name: 'write',
          kind: 'edit',
          description: '写入工作目录内的文件',
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string', description: '相对工作目录的文件路径' },
              content: { type: 'string', description: '要写入的完整内容' },
            },
            required: ['path', 'content'],
          },
        },
        {
          name: 'rewind',
          kind: 'edit',
          description: '把最近一次写入前的文件内容恢复；不传路径时回退最近一次写入；给 at 时回退到该时间点',
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string', description: '相对工作目录的文件路径，可省略' },
              at: { type: 'number', description: '回退到该时间点（毫秒）之后第一次写入前的状态' },
            },
          },
        },
        {
          name: 'worktree',
          kind: 'execute',
          description: '管理 git worktree：list 列出，create 新建，remove 删除',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'list / create / remove' },
              path: { type: 'string', description: '工作目录内的相对路径' },
              branch: { type: 'string', description: '新建时的分支名，可省略' },
            },
            required: ['action'],
          },
        },
        {
          name: 'list',
          kind: 'read',
          description: '列出目录内容',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string', description: '相对工作目录的目录路径，默认当前目录' } },
          },
        },
      ]
    },

    call(call) {
      switch (call.name) {
        case 'read': {
          const target = inside(workspace, String(call.args['path'] ?? ''))
          const stats = fs.statSync(target)
          if (!stats.isFile()) throw new Error(`${target} 不是文件。下一步：用 list 查看目录`)
          if (stats.size > MAX_READ_BYTES) {
            throw new Error(`文件太大（${stats.size} 字节）。下一步：读取更小的文件，或先分块`)
          }
          return fs.readFileSync(target, 'utf8')
        }

        case 'write': {
          const target = inside(workspace, String(call.args['path'] ?? ''))
          const content = String(call.args['content'] ?? '')
          const parent = path.dirname(target)
          if (!fs.existsSync(parent)) {
            throw new Error(`目录不存在：${parent}。下一步：先创建目录，或换一个已存在的路径`)
          }
          if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== content) {
            snapshot(target)
          }
          fs.writeFileSync(target, content, 'utf8')
          return `已写入 ${path.relative(workspace, target)}（${content.length} 字符）`
        }

        case 'rewind': {
          const at = Number(call.args['at'] ?? '')
          if (Number.isFinite(at) && at > 0) {
            const result = rewindBefore(at)
            return result.files === 0
              ? `没有找到 ${new Date(at).toISOString()} 之后的文件检查点，文件未改变`
              : `已回退 ${result.files} 个文件到 ${new Date(at).toISOString()}`
          }

          const wanted = String(call.args['path'] ?? '').trim()
          const target = wanted.length === 0 ? undefined : inside(workspace, wanted)
          const checkpoint = latestCheckpoint(target)

          if (checkpoint === null) {
            throw new Error(
              `没有可回退的检查点${target === undefined ? '' : `：${wanted}`}。下一步：先写入一次文件再回退`,
            )
          }

          snapshot(checkpoint.absolute)
          fs.writeFileSync(checkpoint.absolute, checkpoint.content, 'utf8')
          return `已回退 ${checkpoint.path} 到 ${new Date(checkpoint.at).toISOString()}`
        }

        case 'worktree': {
          const action = String(call.args['action'] ?? 'list')
          const relative = String(call.args['path'] ?? '').trim()

          if (action === 'list') return git(workspace, ['worktree', 'list', '--porcelain'])

          if (relative.length === 0) {
            throw new Error(`worktree ${action} 需要 path。下一步：给出工作目录内的相对路径`)
          }

          const target = inside(workspace, relative)
          if (target === workspace) {
            throw new Error('worktree 不能直接占用工作目录本身。下一步：用一个子目录，例如 .worktrees/name')
          }

          if (action === 'create') {
            const branchValue = String(call.args['branch'] ?? '').trim()
            fs.mkdirSync(path.dirname(target), { recursive: true })
            const command = ['worktree', 'add']
            if (branchValue.length > 0) command.push('-b', branchName(branchValue))
            command.push(target)
            return git(workspace, command)
          }

          if (action === 'remove') return git(workspace, ['worktree', 'remove', target])

          throw new Error(`未知 worktree 操作：${action}。下一步：用 list / create / remove`)
        }

        case 'list': {
          const target = inside(workspace, String(call.args['path'] ?? '.'))
          const entries = fs.readdirSync(target, { withFileTypes: true })
          return entries
            .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
            .sort()
            .join('\n')
        }

        default:
          if (call.name.startsWith('mcp__') && options.mcp !== undefined) {
            return options.mcp.call(call.name, call.args)
          }
          if (options.lsp !== undefined) {
            const file = String(call.args['path'] ?? '')
            const line = Number(call.args['line'] ?? 0)
            const character = Number(call.args['character'] ?? 0)
            if (call.name === 'lsp_diagnostics') return options.lsp.diagnostics(file)
            if (call.name === 'lsp_definition') return options.lsp.definition(file, line, character)
            if (call.name === 'lsp_hover') return options.lsp.hover(file, line, character)
            if (call.name === 'lsp_references') return options.lsp.references(file, line, character)
            if (call.name === 'lsp_rename') {
              return options.lsp.rename(file, line, character, String(call.args['newName'] ?? ''))
            }
          }
          throw new Error(`没有这个工具：${call.name}。下一步：向 list 查询可用工具`)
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
