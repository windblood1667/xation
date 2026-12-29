import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

import type { LspBridge } from './lsp.ts'
import { insideWorkspace } from './paths.ts'
import { globFiles, grepFiles } from './search.ts'

const MAX_READ_BYTES = 200_000
const DEFAULT_READ_LINES = 200
const MAX_READ_LINES = 2000
const MAX_PAGINATED_FILE_BYTES = 20 * 1024 * 1024
const MAX_SNAPSHOT_BYTES = 2_000_000
const CHECKPOINT_KEEP = 20

function parsePositiveIntArg(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 1) {
    throw new Error(`read 的 ${field} 必须是大于等于 1 的整数。下一步：传入合法的 ${field} 后重试`)
  }
  return value
}

function readFileSlice(
  target: string,
  options: {
    readonly offset: number | undefined
    readonly limit: number | undefined
    readonly lineNumbers: boolean | undefined
    readonly size: number
  },
): string {
  const paginated = options.offset !== undefined || options.limit !== undefined
  const autoPaginated = !paginated && options.size > MAX_READ_BYTES

  if (!paginated && !autoPaginated) {
    const content = fs.readFileSync(target, 'utf8')
    if (options.lineNumbers !== true) return content
    return content
      .split(/\r?\n/)
      .map((line, index) => `${index + 1}: ${line}`)
      .join('\n')
  }

  if (options.size > MAX_PAGINATED_FILE_BYTES) {
    throw new Error(
      `文件超过分页读取上限（${options.size} 字节）。下一步：改用 grep 定向检索或缩小文件`,
    )
  }

  const lines = fs.readFileSync(target, 'utf8').split(/\r?\n/)
  const totalLines = lines.length
  const startLine = options.offset ?? 1
  const maxLines = Math.min(options.limit ?? DEFAULT_READ_LINES, MAX_READ_LINES)
  const showNumbers = options.lineNumbers ?? true

  if (startLine > totalLines) {
    return `[文件共 ${totalLines} 行，请求的起始行 ${startLine} 超出范围]`
  }

  const formatted: string[] = []
  let bytesUsed = 0
  let endLine = startLine - 1

  for (let index = startLine - 1; index < totalLines && formatted.length < maxLines; index += 1) {
    const lineNo = index + 1
    let lineText = lines[index] ?? ''
    const prefix = showNumbers ? `${lineNo}: ` : ''
    let entry = `${prefix}${lineText}`
    const remaining = MAX_READ_BYTES - bytesUsed - (formatted.length > 0 ? 1 : 0)

    if (entry.length > remaining) {
      if (formatted.length > 0) break
      const marker = '…（单行过长已截断）'
      const budget = Math.max(0, MAX_READ_BYTES - prefix.length - marker.length)
      lineText = `${lineText.slice(0, budget)}${marker}`
      entry = `${prefix}${lineText}`
    }

    formatted.push(entry)
    bytesUsed += entry.length + (formatted.length > 1 ? 1 : 0)
    endLine = lineNo
  }

  if (endLine < totalLines || autoPaginated) {
    const lead = autoPaginated ? `文件较大（${options.size} 字节），已自动分页：` : ''
    const nextHint = endLine < totalLines ? `；后续请用 offset=${endLine + 1}` : ''
    formatted.push(`[${lead}第 ${startLine}-${endLine} 行 / 共 ${totalLines} 行${nextHint}]`)
  }

  return formatted.join('\n')
}

import type { ToolCall, ToolDescriptor, Tools } from './contracts/tool/types.ts'
import { xationHome } from '../../sdk/src/index.ts'

export type { ToolCall, ToolDescriptor, Tools } from './contracts/tool/types.ts'

export interface CheckpointOptions {
  readonly enabled?: boolean
  readonly directory?: string
  readonly lsp?: LspBridge
  readonly now?: () => number
}

interface Checkpoint {
  readonly path: string
  readonly absolute: string
  readonly content: string
  readonly at: number
  readonly seq?: number
}

function inside(workspace: string, target: string): string {
  return insideWorkspace(workspace, target)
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
  let checkpointSeq = 0

  function checkpointFolder(target: string): string {
    const hash = crypto.createHash('sha256').update(target).digest('hex').slice(0, 16)
    return path.join(checkpointDir, hash)
  }

  function snapshot(target: string): void {
    if (!checkpointEnabled || !fs.existsSync(target)) return

    const stats = fs.statSync(target)
    if (!stats.isFile() || stats.size > MAX_SNAPSHOT_BYTES) return

    const content = fs.readFileSync(target, 'utf8')
    const folder = checkpointFolder(target)
    fs.mkdirSync(folder, { recursive: true })

    const seq = ++checkpointSeq
    const record: Checkpoint = {
      path: path.relative(workspace, target),
      absolute: target,
      content,
      at: options.now?.() ?? Date.now(),
      seq,
    }
    fs.writeFileSync(
      path.join(
        folder,
        `${record.at}-${String(seq).padStart(6, '0')}-${Math.random().toString(16).slice(2, 8)}.json`,
      ),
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
      if (
        current === undefined ||
        record.at < current.at ||
        (record.at === current.at && (record.seq ?? 0) < (current.seq ?? 0))
      ) {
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
          if (
            best === null ||
            record.at > best.at ||
            (record.at === best.at && (record.seq ?? 0) > (best.seq ?? 0))
          ) {
            best = record
          }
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
        ...(options.lsp?.tools ?? []),
        {
          name: 'read',
          kind: 'read',
          description: '读取工作目录内的文件；大文件可传 offset 和 limit 按行分页读取并附带行号',
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string', description: '相对工作目录的文件路径' },
              offset: { type: 'number', description: '起始行号（从 1 开始）；提供时按行分页并附带行号' },
              limit: { type: 'number', description: '最多返回的行数（分页时默认 200，上限 2000）' },
              lineNumbers: { type: 'boolean', description: '是否在每行前附带行号（分页时默认 true，整文件读取默认 false）' },
            },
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
          name: 'edit',
          kind: 'edit',
          description: '对工作目录内的文件做精确局部替换；每个 oldText 必须在文件中只出现一次',
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string', description: '相对工作目录的文件路径' },
              edits: {
                type: 'array',
                description: '要按顺序应用的替换',
                items: {
                  type: 'object',
                  properties: {
                    oldText: { type: 'string', description: '文件中原有的唯一文本' },
                    newText: { type: 'string', description: '替换后的文本' },
                  },
                  required: ['oldText', 'newText'],
                },
              },
            },
            required: ['path', 'edits'],
          },
        },
        {
          name: 'glob',
          kind: 'read',
          description: '按文件模式列出工作目录内的文件，例如 **/*.ts',
          parameters: {
            type: 'object',
            properties: {
              pattern: { type: 'string', description: '文件模式' },
              path: { type: 'string', description: '起始目录，默认当前目录' },
              limit: { type: 'number', description: '最多返回多少个文件，默认 200' },
            },
            required: ['pattern'],
          },
        },
        {
          name: 'grep',
          kind: 'read',
          description: '在文本文件中按正则搜索内容，返回路径、行号和上下文',
          parameters: {
            type: 'object',
            properties: {
              pattern: { type: 'string', description: '正则表达式' },
              path: { type: 'string', description: '搜索起始目录，默认当前目录' },
              glob: { type: 'string', description: '只搜索匹配的文件模式，默认 **/*' },
              caseSensitive: { type: 'boolean', description: '是否区分大小写，默认 true' },
              context: { type: 'number', description: '匹配行前后返回多少行，默认 0' },
              limit: { type: 'number', description: '最多返回多少条匹配，默认 200' },
            },
            required: ['pattern'],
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
          const offset = parsePositiveIntArg(call.args['offset'], 'offset')
          const limit = parsePositiveIntArg(call.args['limit'], 'limit')
          const rawLineNumbers = call.args['lineNumbers']
          if (rawLineNumbers !== undefined && typeof rawLineNumbers !== 'boolean') {
            throw new Error('read 的 lineNumbers 必须是布尔值。下一步：传入 true 或 false')
          }
          return readFileSlice(target, {
            offset,
            limit,
            lineNumbers: rawLineNumbers,
            size: stats.size,
          })
        }

        case 'write': {
          const target = inside(workspace, String(call.args['path'] ?? ''))
          const content = String(call.args['content'] ?? '')
          const parent = path.dirname(target)
          if (!fs.existsSync(parent)) {
            throw new Error(`目录不存在：${parent}。下一步：先创建目录，或换一个已存在的路径`)
          }
          if (!fs.existsSync(target)) {
            snapshot(target)
          } else {
            const stats = fs.statSync(target)
            if (stats.size > MAX_SNAPSHOT_BYTES || fs.readFileSync(target, 'utf8') !== content) {
              snapshot(target)
            }
          }
          fs.writeFileSync(target, content, 'utf8')
          return `已写入 ${path.relative(workspace, target)}（${content.length} 字符）`
        }

        case 'edit': {
          const target = inside(workspace, String(call.args['path'] ?? ''))
          if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
            throw new Error(`要修改的文件不存在：${target}。下一步：先用 read 确认路径`)
          }

          const raw = call.args['edits']
          if (!Array.isArray(raw) || raw.length === 0) {
            throw new Error('edit 需要至少一项替换。下一步：提供 edits 数组')
          }

          let content = fs.readFileSync(target, 'utf8')
          let applied = 0
          for (const entry of raw) {
            if (entry === null || typeof entry !== 'object') {
              throw new Error('edit 的替换项格式不对。下一步：每个替换项提供 oldText 和 newText')
            }
            const record = entry as { oldText?: unknown; newText?: unknown }
            const oldText = typeof record.oldText === 'string' ? record.oldText : ''
            const newText = typeof record.newText === 'string' ? record.newText : ''
            if (oldText.length === 0) {
              throw new Error('edit 的 oldText 不能为空。下一步：给出足够的上下文，让替换唯一命中')
            }

            const first = content.indexOf(oldText)
            if (first === -1) {
              throw new Error(`没有找到要替换的文本：${oldText.slice(0, 80)}。下一步：先 read 文件并复制准确原文`)
            }
            const second = content.indexOf(oldText, first + oldText.length)
            if (second !== -1) {
              throw new Error(`要替换的文本出现多次：${oldText.slice(0, 80)}。下一步：补充上下文，保证只命中一处`)
            }

            content = content.slice(0, first) + newText + content.slice(first + oldText.length)
            applied += 1
          }

          snapshot(target)
          fs.writeFileSync(target, content, 'utf8')
          return `已修改 ${path.relative(workspace, target)}（${applied} 处）`
        }

        case 'glob':
          return globFiles({
            workspace,
            pattern: String(call.args['pattern'] ?? ''),
            ...(call.args['path'] === undefined
              ? {}
              : { path: String(call.args['path']) }),
            ...(typeof call.args['limit'] === 'number'
              ? { limit: call.args['limit'] }
              : {}),
          })

        case 'grep':
          return grepFiles({
            workspace,
            pattern: String(call.args['pattern'] ?? ''),
            ...(call.args['path'] === undefined
              ? {}
              : { path: String(call.args['path']) }),
            ...(call.args['glob'] === undefined
              ? {}
              : { glob: String(call.args['glob']) }),
            ...(typeof call.args['caseSensitive'] === 'boolean'
              ? { caseSensitive: call.args['caseSensitive'] }
              : {}),
            ...(typeof call.args['context'] === 'number'
              ? { context: call.args['context'] }
              : {}),
            ...(typeof call.args['limit'] === 'number'
              ? { limit: call.args['limit'] }
              : {}),
          })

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
