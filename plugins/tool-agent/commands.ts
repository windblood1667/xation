export interface AgentCommandRequest {
  readonly text?: unknown
  readonly language?: unknown
}

export interface AgentCommandTarget {
  readonly list: () => Array<{
    readonly id: string
    readonly name: string
    readonly status: string
    readonly steps: number
    readonly task: string
  }>
  readonly cancel: (id: string) => { readonly cancelled: number }
}

export interface ManagedAgentRole {
  readonly name: string
  readonly description: string
  readonly scope: string
  readonly model?: string
  readonly tools?: readonly string[]
  readonly maxSteps?: number
}

export async function executeAgentCommand(
  service: AgentCommandTarget,
  roles: readonly ManagedAgentRole[],
  input: AgentCommandRequest,
): Promise<{ readonly handled: boolean; readonly output: string }> {
  const text = String(input.text ?? '').trim()
  const command = text.split(/\s+/)[0] ?? ''
  if (command !== '/agents') return { handled: false, output: '' }
  const rest = text.slice(command.length).trim()
  const isZh = input.language === 'zh-CN'
  const action = rest.split(/\s+/)[0] ?? 'list'
  const remainder = rest.slice(action.length).trim()

  if (rest.length === 0 || action === 'list') {
    const sections = roles.map((r) => {
      const meta = [
        r.scope,
        r.model !== undefined && r.model.length > 0 ? `model=${r.model}` : '',
        r.maxSteps !== undefined && r.maxSteps > 0 ? `maxSteps=${r.maxSteps}` : '',
        r.tools !== undefined && r.tools.length > 0 ? `tools=${r.tools.join(',')}` : '',
      ]
        .filter((part) => part.length > 0)
        .join(' · ')
      return `- ${r.name} [${meta}]: ${r.description}`
    })
    const agents = service.list()
    const taskLines = agents.map((a, i) =>
      isZh
        ? `${i + 1}. ${a.id}  ${a.name}  ${a.status}  ${a.steps} 步  ${a.task}`
        : `${i + 1}. ${a.id}  ${a.name}  ${a.status}  ${a.steps} steps  ${a.task}`,
    )
    if (sections.length === 0 && taskLines.length === 0) {
      return { handled: true, output: isZh ? '还没有子代理任务' : 'No subagent tasks yet' }
    }
    const outputLines: string[] = [isZh ? '子代理：' : 'Subagents:']
    if (sections.length > 0) outputLines.push(...sections)
    if (taskLines.length > 0) {
      if (sections.length > 0) outputLines.push('')
      outputLines.push(...taskLines)
    }
    return { handled: true, output: outputLines.join('\n') }
  }
  if (action === 'cancel') {
    if (remainder.length === 0) {
      return {
        handled: true,
        output: isZh ? '用法：/agents cancel <编号|all>' : 'Usage: /agents cancel <id|all>',
      }
    }
    try {
      const result = service.cancel(remainder)
      const count = result.cancelled
      if (count > 0 || remainder === 'all') {
        return {
          handled: true,
          output: isZh ? `已取消 ${count} 个子代理任务` : `Cancelled ${count} subagent task(s)`,
        }
      }
      return {
        handled: true,
        output: isZh ? `${remainder} 没有在运行` : `${remainder} is not running`,
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return {
        handled: true,
        output: isZh ? `取消子代理失败：${reason}` : `Failed to cancel subagent: ${reason}`,
      }
    }
  }
  return {
    handled: true,
    output: isZh ? '用法：/agents cancel <编号|all>' : 'Usage: /agents cancel <id|all>',
  }
}
