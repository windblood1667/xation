export type LoopLanguage = 'en' | 'zh-CN'

const EN = {
  defaultModel: 'unknown model',
  promptHookBlocked: (output: string) => `hook blocked this prompt: ${output}`,
  compactNoWindow:
    '\n[compact] Current model did not report a context window; the percentage threshold is inactive for now. Next step: /doctor or use /autocompact <token>\n',
  sessionSummaryTitle: '[Session summary]',
  compactSourceUsage: 'actual usage',
  compactSourceEstimate: 'estimated tokens',
  compactSummarized: (source: string, dropped: number) =>
    `\n[compact] Compacted ${dropped} earlier messages into a summary using ${source}\n`,
  compactDropped: (source: string, dropped: number) =>
    `\n[compact] Summary failed; dropped ${dropped} earlier messages using ${source}\n`,
  toolHookBlocked: (name: string, output: string) =>
    `hook blocked ${name}: ${output}`,
  subagentMissingTask: 'The subagent needs a task argument. Next step: put the task in the task field',
  subagentNoAnswer: 'The subagent returned no content.',
  agentUnknown: (name: string, available: string) =>
    `No such agent: ${name}. Next step: available agents are ${available}`,
  agentCancelled: '(subagent cancelled)',
  agentToolNotAllowed: (agent: string, tool: string) =>
    `Subagent ${agent} is not allowed to use ${tool}. Next step: update the agent definition tools`,
  skillMissing: (name: string, available: string) =>
    `No such skill: ${name}. Next step: available skills are ${available}`,
  askMissingQuestion: 'ask needs a question argument. Next step: put the question in the question field',
  askCancelled: '(cancelled)',
  askNoAnswer: '(user did not answer)',
  unknownTool: (name: string) =>
    `No such tool: ${name}. Next step: only call tools from the list`,
  denied: (reason: string) => `Denied: ${reason}`,
  deniedByUser: (name: string) => `Denied: user did not allow ${name}`,
  toolFailed: (error: string) => `Tool failed: ${error}`,
}

const ZH_CN: typeof EN = {
  defaultModel: '未知模型',
  promptHookBlocked: (output) => `hook 阻止了这次提交：${output}`,
  compactNoWindow:
    '\n[compact] 当前模型没有报告上下文窗口，百分比阈值暂不生效。下一步：/doctor 或改用 /autocompact <token>\n',
  sessionSummaryTitle: '[会话摘要]',
  compactSourceUsage: '真实用量',
  compactSourceEstimate: '估算 token',
  compactSummarized: (source, dropped) =>
    `\n[compact] 按${source}把较早的 ${dropped} 条消息压缩成摘要\n`,
  compactDropped: (source, dropped) =>
    `\n[compact] 摘要失败，按${source}丢弃较早的 ${dropped} 条消息\n`,
  toolHookBlocked: (name, output) => `hook 阻止了 ${name}：${output}`,
  subagentMissingTask: '子代理需要 task 参数。下一步：把任务写进 task 字段',
  subagentNoAnswer: '子代理没有返回内容。',
  agentUnknown: (name, available) =>
    `没有这个子代理：${name}。下一步：可用角色是 ${available}`,
  agentCancelled: '（子代理已取消）',
  agentToolNotAllowed: (agent, tool) =>
    `子代理 ${agent} 未被允许使用 ${tool}。下一步：修改子代理定义里的工具清单`,
  skillMissing: (name, available) =>
    `没有这个技能：${name}。下一步：可用技能是 ${available}`,
  askMissingQuestion: 'ask 需要 question 参数。下一步：把问题写进 question',
  askCancelled: '（已取消）',
  askNoAnswer: '（用户没有回答）',
  unknownTool: (name) => `没有这个工具：${name}。下一步：只调用列表里的工具`,
  denied: (reason) => `已拒绝：${reason}`,
  deniedByUser: (name) => `已拒绝：用户没有允许执行 ${name}`,
  toolFailed: (error) => `工具执行失败：${error}`,
}

export type LoopCopy = typeof EN & { readonly language: LoopLanguage }

export function loopCopy(language: LoopLanguage): LoopCopy {
  return { language, ...(language === 'zh-CN' ? ZH_CN : EN) }
}
