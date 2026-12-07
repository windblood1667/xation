import fs from 'node:fs'
import path from 'node:path'

const MAX_READ_BYTES = 200_000

export type ToolKind = 'read' | 'edit' | 'execute' | 'network'

export interface ToolDescriptor {
  readonly name: string
  readonly kind: ToolKind
  readonly description: string
  readonly parameters: Record<string, unknown>
}

export interface ToolCall {
  readonly name: string
  readonly args: Record<string, unknown>
}

export interface Tools {
  list(): ToolDescriptor[]
  call(call: ToolCall): string
}

function inside(workspace: string, target: string): string {
  const absolute = path.resolve(workspace, target)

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

export function createTools(workspaceInput: string): Tools {
  const workspace = fs.realpathSync(workspaceInput)

  return {
    list() {
      return [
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
          fs.writeFileSync(target, content, 'utf8')
          return `已写入 ${path.relative(workspace, target)}（${content.length} 字符）`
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
          throw new Error(`没有这个工具：${call.name}。下一步：向 list 查询可用工具`)
      }
    },
  }
}
