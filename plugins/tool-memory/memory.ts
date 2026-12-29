import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'
import type { ToolCall, ToolDescriptor, Tools } from './contracts/tool/types.ts'

export type MemoryScope = 'user' | 'project'
export type MemoryAction = 'append' | 'replace' | 'delete' | 'rollback'
export type MemoryStrength = 'hard' | 'default' | 'override'

const VALID_SCOPES: readonly MemoryScope[] = ['user', 'project']
const VALID_ACTIONS: readonly MemoryAction[] = ['append', 'replace', 'delete', 'rollback']
const VALID_STRENGTHS: readonly MemoryStrength[] = ['hard', 'default', 'override']

export interface MemoryPaths {
  readonly userFile: string
  readonly projectFile: string
}

export interface MemoryOptions {
  readonly userHome?: () => string
  readonly workspace?: () => string
}

function defaultUserHome(): string {
  return xationHome()
}

function defaultWorkspace(): string {
  return path.resolve(process.env['XATION_WORKSPACE'] ?? process.cwd())
}

function fileForScope(scope: MemoryScope, options: MemoryOptions): string {
  if (scope === 'user') {
    const home = (options.userHome ?? defaultUserHome)()
    return path.join(home, 'memories', 'USER.md')
  }
  const workspace = (options.workspace ?? defaultWorkspace)()
  return path.join(workspace, '.xation', 'memories', 'PROJECT.md')
}

function checkpointDirFor(file: string): string {
  return path.join(path.dirname(file), '.checkpoints')
}

function listCheckpoints(file: string): string[] {
  const dir = checkpointDirFor(file)
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((entry) => entry.endsWith('.md'))
    .sort()
}

function saveCheckpoint(file: string): string | null {
  if (!fs.existsSync(file)) return null
  const dir = checkpointDirFor(file)
  fs.mkdirSync(dir, { recursive: true })
  const existing = listCheckpoints(file)
  const seq = String(existing.length + 1).padStart(4, '0')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const target = path.join(dir, `${seq}-${stamp}.md`)
  fs.copyFileSync(file, target)
  return target
}

function writeAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(temp, content, 'utf8')
  fs.renameSync(temp, file)
}

function readOptional(file: string): string {
  if (!fs.existsSync(file)) return ''
  return fs.readFileSync(file, 'utf8')
}

function scopeLabel(scope: MemoryScope): string {
  return scope === 'user' ? '个人记忆 (USER.md)' : '项目记忆 (PROJECT.md)'
}

function parseScope(value: unknown, fallback?: MemoryScope): MemoryScope {
  if (value === undefined && fallback !== undefined) return fallback
  if (typeof value === 'string' && VALID_SCOPES.includes(value as MemoryScope)) {
    return value as MemoryScope
  }
  throw new Error(
    `tool-memory 参数错误：scope 必须是 user 或 project。下一步：传入合法的 scope 后重试`,
  )
}

function parseAction(value: unknown): MemoryAction {
  if (typeof value === 'string' && VALID_ACTIONS.includes(value as MemoryAction)) {
    return value as MemoryAction
  }
  throw new Error(
    `tool-memory 参数错误：action 必须是 ${VALID_ACTIONS.join(' / ')} 之一。下一步：指定要执行的动作后重试`,
  )
}

function parseStrength(value: unknown): MemoryStrength | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'string' && VALID_STRENGTHS.includes(value as MemoryStrength)) {
    return value as MemoryStrength
  }
  throw new Error(
    `tool-memory 参数错误：strength 必须是 ${VALID_STRENGTHS.join(' / ')} 之一。下一步：改正 strength 或省略该字段`,
  )
}

function formatEntry(
  content: string,
  strength: MemoryStrength | null,
  source: string,
): string {
  const trimmed = content.trim()
  const tags: string[] = []
  if (strength !== null) tags.push(strength)
  if (source.length > 0) tags.push(`source: ${source}`)
  const prefix = tags.length > 0 ? `[${tags.join(' · ')}] ` : ''
  if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
    const body = trimmed.slice(2).trim()
    return `- ${prefix}${body}`
  }
  return `- ${prefix}${trimmed}`
}

function renderSection(scope: MemoryScope, file: string): string {
  const content = readOptional(file).trim()
  const checkpoints = listCheckpoints(file).length
  const header = `## ${scopeLabel(scope)}（路径：${file}，检查点：${checkpoints}）`
  if (content.length === 0) return `${header}\n（暂无记录）`
  return `${header}\n${content}`
}

function descriptors(): readonly ToolDescriptor[] {
  return [
    {
      name: 'memory_read',
      kind: 'read',
      description:
        '读取分层长期记忆（个人级 USER.md 与项目级 PROJECT.md），包含检查点数量，用于了解跨项目偏好与当前项目已拍板的工程规范。',
      parameters: {
        type: 'object',
        properties: {
          scope: {
            type: 'string',
            enum: ['user', 'project', 'both'],
            description: '读取哪一层记忆；默认 both（同时读取个人与项目记忆）',
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'memory_edit',
      kind: 'edit',
      description:
        '修改分层长期记忆（个人级 USER.md 或项目级 PROJECT.md）。每次写入前自动保存检查点并支持 rollback 回滚；调用时必须提供清晰、口语化的 reason 说明你想记住什么以及原因，完成后向用户准确概括本次改动。',
      parameters: {
        type: 'object',
        properties: {
          scope: {
            type: 'string',
            enum: ['user', 'project'],
            description: '写入层：user 为跨项目个人记忆，project 为仅限当前项目的记忆',
          },
          action: {
            type: 'string',
            enum: ['append', 'replace', 'delete', 'rollback'],
            description: '操作类型：append 新增、replace 精确替换、delete 精确删除、rollback 回滚到上一检查点',
          },
          content: {
            type: 'string',
            description: 'append 或 replace 时要写入的文本内容',
          },
          target: {
            type: 'string',
            description: 'replace 或 delete 时要精确匹配的原文片段',
          },
          reason: {
            type: 'string',
            description: '给用户看的审批说明：说明你要记下什么、为什么，尽量自然口语化',
          },
          source: {
            type: 'string',
            description: '可选来源标注（如 WriteX, Xation），用于跨项目提醒时说明出处',
          },
          strength: {
            type: 'string',
            enum: ['hard', 'default', 'override'],
            description: '可选强度：hard 硬偏好、default 默认倾向（新项目需确认）、override 项目覆盖',
          },
        },
        required: ['scope', 'action', 'reason'],
        additionalProperties: false,
      },
    },
  ]
}

function handleRead(args: Record<string, unknown>, options: MemoryOptions): string {
  const rawScope = args['scope']
  if (rawScope === undefined || rawScope === 'both') {
    const userFile = fileForScope('user', options)
    const projectFile = fileForScope('project', options)
    return [renderSection('user', userFile), '', renderSection('project', projectFile)].join('\n')
  }
  const scope = parseScope(rawScope)
  return renderSection(scope, fileForScope(scope, options))
}

function handleEdit(args: Record<string, unknown>, options: MemoryOptions): string {
  const scope = parseScope(args['scope'])
  const action = parseAction(args['action'])
  const reason = typeof args['reason'] === 'string' ? args['reason'].trim() : ''
  if (reason.length === 0) {
    throw new Error(
      'tool-memory 参数错误：缺少 reason。下一步：说明你要记住什么以及原因后重新申请审批',
    )
  }

  const file = fileForScope(scope, options)
  const label = scopeLabel(scope)

  if (action === 'rollback') {
    const checkpoints = listCheckpoints(file)
    const latest = checkpoints.at(-1)
    if (latest === undefined) {
      throw new Error(
        `tool-memory 无法回滚：${label} 还没有可恢复的检查点。下一步：先用 memory_read 确认当前状态`,
      )
    }
    const checkpointPath = path.join(checkpointDirFor(file), latest)
    const restored = fs.readFileSync(checkpointPath, 'utf8')
    writeAtomic(file, restored)
    fs.unlinkSync(checkpointPath)
    return [
      `已回滚 ${label} 至检查点 ${latest}。`,
      `原因：${reason}`,
      `剩余检查点：${checkpoints.length - 1}`,
    ].join('\n')
  }

  const current = readOptional(file)

  if (action === 'append') {
    const content = typeof args['content'] === 'string' ? args['content'].trim() : ''
    if (content.length === 0) {
      throw new Error(
        'tool-memory 参数错误：append 必须提供 content。下一步：填写要新增的记忆条目后重试',
      )
    }
    const source = typeof args['source'] === 'string' ? args['source'].trim() : ''
    const strength = parseStrength(args['strength'])
    const entry = formatEntry(content, strength, source)
    const checkpoint = saveCheckpoint(file)
    const next = current.trimEnd().length === 0 ? `${entry}\n` : `${current.trimEnd()}\n${entry}\n`
    writeAtomic(file, next)
    return [
      `已更新 ${label}（新增）。`,
      `内容：${entry}`,
      `原因：${reason}`,
      checkpoint === null ? '检查点：首次创建，无需备份' : `检查点：${path.basename(checkpoint)}`,
    ].join('\n')
  }

  const target = typeof args['target'] === 'string' ? args['target'] : ''
  if (target.length === 0) {
    throw new Error(
      `tool-memory 参数错误：${action} 必须提供 target。下一步：先用 memory_read 查看原文并传入要匹配的片段`,
    )
  }
  if (!current.includes(target)) {
    throw new Error(
      `tool-memory 找不到目标内容：${label} 中不存在指定片段。下一步：先用 memory_read 核对原文再重试`,
    )
  }

  const checkpoint = saveCheckpoint(file)

  if (action === 'replace') {
    const content = typeof args['content'] === 'string' ? args['content'] : ''
    if (content.trim().length === 0) {
      throw new Error(
        'tool-memory 参数错误：replace 必须提供 content。下一步：填写替换后的内容后重试',
      )
    }
    const next = current.replace(target, content)
    writeAtomic(file, next)
    return [
      `已更新 ${label}（替换）。`,
      `原因：${reason}`,
      `检查点：${checkpoint === null ? '无' : path.basename(checkpoint)}`,
    ].join('\n')
  }

  const removed = current.replace(target, '').replace(/\n{3,}/g, '\n\n')
  writeAtomic(file, removed.trim().length === 0 ? '' : `${removed.trimEnd()}\n`)
  return [
    `已更新 ${label}（删除）。`,
    `原因：${reason}`,
    `检查点：${checkpoint === null ? '无' : path.basename(checkpoint)}`,
  ].join('\n')
}

export function createMemoryTools(options: MemoryOptions = {}): Tools {
  return {
    list: () => descriptors(),
    call(call: ToolCall): string {
      if (call.name === 'memory_read') return handleRead(call.args, options)
      if (call.name === 'memory_edit') return handleEdit(call.args, options)
      throw new Error(
        `tool-memory 未知工具：${call.name}。下一步：仅调用 memory_read 或 memory_edit`,
      )
    },
  }
}
