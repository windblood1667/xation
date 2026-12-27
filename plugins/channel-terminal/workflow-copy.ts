import type { TuiLanguage } from '../../tui/src/index.ts'

export type WorkflowStatus = 'draft' | 'active' | 'done'

const EN = {
  interactiveOnly: 'Use /plan in the interactive terminal to create and approve plans',
  enter: 'Plan mode is on. Describe the task; only read operations run until you approve the saved plan.',
  saved: (name: string) =>
    `Plan saved as ${name}. Review it with /plan show ${name}, then run /plan approve ${name}.`,
  approved: (name: string) => `Plan ${name} approved; switching to accept edits and executing it.`,
  resumed: (name: string) => `Resuming plan ${name}.`,
  stopped: (mode: string) => `Plan mode ended; restored mode ${mode}.`,
  status: (name: string, status: WorkflowStatus, mode: string) =>
    `Active plan: ${name} (${status}); current mode: ${mode}`,
  noActive: 'No active plan. Use /plan <task> to create one.',
  noPlan: (name: string) => `No such plan: ${name}`,
  listEntry: (name: string, status: WorkflowStatus, at: string) => `${at}  ${name}  [${status}]`,
  showUsage: 'Usage: /plan show [name]',
  deleteUsage: 'Usage: /plan delete <name>',
  deleted: (name: string) => `Plan deleted: ${name}`,
  done: (name: string) => `Plan marked done: ${name}`,
  activeOnStartup: (name: string) =>
    `Unfinished plan: ${name}. Run /plan resume ${name} to continue.`,
  executionLabel: (name: string) => `Execute plan ${name}`,
  executionPrompt: (name: string, body: string, resume: boolean) =>
    [
      resume
        ? `继续执行计划 ${name}。先检查当前工作区与已有改动，从尚未完成的部分继续，完成后运行验证。`
        : `执行已批准的计划 ${name}。按步骤直接实施并验证；需要确认的命令继续遵循当前权限模式。`,
      '',
      body.trim(),
    ].join('\n'),
}

const ZH_CN: typeof EN = {
  interactiveOnly: '请在交互终端使用 /plan 创建并批准计划',
  enter: '已进入计划模式。请描述任务；批准保存的计划前只允许读取。',
  saved: (name) =>
    `计划已保存为 ${name}。用 /plan show ${name} 查看，确认后运行 /plan approve ${name}。`,
  approved: (name) => `已批准计划 ${name}，切换到允许修改模式并开始执行。`,
  resumed: (name) => `继续执行计划 ${name}。`,
  stopped: (mode) => `已退出计划模式，恢复为 ${mode}。`,
  status: (name, status, mode) => `当前计划：${name}（${status}）；权限模式：${mode}`,
  noActive: '当前没有活动计划；用 /plan <任务> 创建。',
  noPlan: (name) => `没有这个计划：${name}`,
  listEntry: (name, status, at) => `${at}  ${name}  [${status}]`,
  showUsage: '用法：/plan show [名字]',
  deleteUsage: '用法：/plan delete <名字>',
  deleted: (name) => `已删除计划：${name}`,
  done: (name) => `已把计划标记完成：${name}`,
  activeOnStartup: (name) => `有未完成计划：${name}；运行 /plan resume ${name} 继续。`,
  executionLabel: (name) => `执行计划 ${name}`,
  executionPrompt: (name, body, resume) =>
    [
      resume
        ? `继续执行计划 ${name}。先检查当前工作区与已有改动，从尚未完成的部分继续，完成后运行验证。`
        : `执行已批准的计划 ${name}。按步骤直接实施并验证；需要确认的命令继续遵循当前权限模式。`,
      '',
      body.trim(),
    ].join('\n'),
}

export function workflowCopy(language: TuiLanguage) {
  return language === 'zh-CN' ? ZH_CN : EN
}
