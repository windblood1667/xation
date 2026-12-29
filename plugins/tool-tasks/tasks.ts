import type { ToolCall, ToolDescriptor, Tools } from './contracts/tool/types.ts'

export type TaskStatus = 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed'

export interface TaskStep {
  readonly title: string
  readonly status: TaskStatus
}

const VALID_STATUSES: readonly TaskStatus[] = ['pending', 'in_progress', 'done', 'skipped', 'failed']
const MAX_STEPS = 12

export function parseTaskSteps(raw: unknown): TaskStep[] {
  if (!Array.isArray(raw)) {
    throw new Error(
      'tool-tasks 参数错误：steps 必须是数组。下一步：传入包含 title 和 status 的步骤列表',
    )
  }
  if (raw.length === 0 || raw.length > MAX_STEPS) {
    throw new Error(
      `tool-tasks 参数错误：steps 数量须在 1 到 ${MAX_STEPS} 之间。下一步：精简或合并步骤后重试`,
    )
  }

  return raw.map((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(
        `tool-tasks 参数错误：第 ${index + 1} 项必须是对象。下一步：每项提供 title 和 status`,
      )
    }
    const record = entry as Record<string, unknown>
    const title = typeof record['title'] === 'string' ? record['title'].trim() : ''
    if (title.length === 0) {
      throw new Error(
        `tool-tasks 参数错误：第 ${index + 1} 项缺少 title。下一步：填写简短的步骤标题`,
      )
    }
    const status = record['status']
    if (typeof status !== 'string' || !VALID_STATUSES.includes(status as TaskStatus)) {
      throw new Error(
        `tool-tasks 参数错误：第 ${index + 1} 项 status 必须是 ${VALID_STATUSES.join(' / ')} 之一。下一步：修正状态后重试`,
      )
    }
    return { title, status: status as TaskStatus }
  })
}

export function formatTaskSummary(steps: readonly TaskStep[]): string {
  const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length
  const total = steps.length
  const pct = total === 0 ? 0 : Math.round((doneCount / total) * 100)
  const current = steps.find((s) => s.status === 'in_progress')
  const head = current
    ? `已更新任务清单：${doneCount}/${total}（${pct}%）· 当前：${current.title}`
    : `已更新任务清单：${doneCount}/${total}（${pct}%）`
  const lines = steps.map((s) => {
    const icon =
      s.status === 'done'
        ? '✓'
        : s.status === 'in_progress'
          ? '▸'
          : s.status === 'failed'
            ? '×'
            : s.status === 'skipped'
              ? '–'
              : '○'
    return `${icon} ${s.title} (${s.status})`
  })
  return [head, ...lines].join('\n')
}

function descriptor(): ToolDescriptor {
  return {
    name: 'update_tasks',
    kind: 'read',
    description:
      '更新当前会话的多步骤任务清单（1-12 步），在界面顶部显示子步骤状态、当前执行项与完成比例。多步骤任务开始时列出全部步骤，每推进或完成一步时及时调用更新。',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_STEPS,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: '简短步骤标题（2-10 字）' },
              status: {
                type: 'string',
                enum: [...VALID_STATUSES],
                description: '步骤状态：pending / in_progress / done / skipped / failed',
              },
            },
            required: ['title', 'status'],
            additionalProperties: false,
          },
        },
      },
      required: ['steps'],
      additionalProperties: false,
    },
  }
}

export function createTaskTools(): Tools {
  return {
    list: () => [descriptor()],
    call(call: ToolCall): string {
      if (call.name !== 'update_tasks') {
        throw new Error(`tool-tasks 未知工具：${call.name}。下一步：仅调用 update_tasks`)
      }
      const steps = parseTaskSteps(call.args['steps'])
      return formatTaskSummary(steps)
    },
  }
}
