import type { TuiLanguage } from '../../tui/src/index.ts'

const EN = {
  title: 'Subagents:',
  none: 'No subagent tasks yet',
  entry: (
    index: number,
    id: string,
    name: string,
    status: string,
    steps: number,
    task: string,
  ) => `${index}. ${id}  ${name}  ${status}  ${steps} steps  ${task}`,
  cancelUsage: 'Usage: /agents cancel <id|all>',
  cancelled: (count: number) => `Cancelled ${count} subagent task(s)`,
  alreadyEnded: (id: string) => `${id} is not running`,
  unknown: (id: string) => `No such subagent: ${id}; run /agents to list tasks`,
  cancelFailed: (error: string) => `Failed to cancel subagent: ${error}`,
}

const ZH_CN: typeof EN = {
  title: '子代理：',
  none: '还没有子代理任务',
  entry: (index, id, name, status, steps, task) =>
    `${index}. ${id}  ${name}  ${status}  ${steps} 步  ${task}`,
  cancelUsage: '用法：/agents cancel <编号|all>',
  cancelled: (count) => `已取消 ${count} 个子代理任务`,
  alreadyEnded: (id) => `${id} 没有在运行`,
  unknown: (id) => `没有这个子代理：${id}；用 /agents 查看任务`,
  cancelFailed: (error) => `取消子代理失败：${error}`,
}

export function agentCopy(language: TuiLanguage) {
  return language === 'zh-CN' ? ZH_CN : EN
}
