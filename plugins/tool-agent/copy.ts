export type SubagentLanguage = 'en' | 'zh-CN'

const EN = {
  defaultModel: 'unknown model',
  subagentMissingTask: 'The subagent needs a task argument. Next step: put the task in the task field',
  subagentNoAnswer: 'The subagent returned no content.',
  agentUnknown: (name: string, available: string) =>
    `No such agent: ${name}. Next step: available agents are ${available}`,
  agentCancelled: '(subagent cancelled)',
  agentToolNotAllowed: (agent: string, tool: string) =>
    `Subagent ${agent} is not allowed to use ${tool}. Next step: update the agent definition tools`,
  agentUnknownTask: (id: string) =>
    `No such subagent: ${id}. Next step: use /agents to list running tasks`,
  skillMissing: (name: string, available: string) =>
    `No such skill: ${name}. Next step: available skills are ${available}`,
  unknownTool: (name: string) =>
    `No such tool: ${name}. Next step: only call tools from the list`,
  denied: (reason: string) => `Denied: ${reason}`,
  approvalUnavailable: (agent: string, tool: string, reason: string) =>
    `Subagent ${agent} cannot ask for interactive approval for ${tool} (${reason}). Next step: allow the tool in policy rules or switch mode`,
  agentApprovalDenied: (agent: string, tool: string) =>
    `Subagent ${agent} was denied permission to run ${tool}.`,
  agentMaxSteps: (agent: string, limit: number) =>
    `Subagent ${agent} stopped after reaching maxSteps (${limit}).`,
  agentCircuitBroken: (agent: string, count: number, detail: string) =>
    `Subagent ${agent} stopped after ${count} consecutive identical tool failures (${detail}). Next step: inspect the error and adjust the task`,
  toolHookBlocked: (name: string, output: string) =>
    `hook blocked ${name}: ${output}`,
  toolFailed: (error: string) => `Tool failed: ${error}`,
}

const ZH_CN: typeof EN = {
  defaultModel: '未知模型',
  subagentMissingTask: '子代理需要 task 参数。下一步：把任务写进 task 字段',
  subagentNoAnswer: '子代理没有返回内容。',
  agentUnknown: (name, available) =>
    `没有这个子代理：${name}。下一步：可用角色是 ${available}`,
  agentCancelled: '（子代理已取消）',
  agentToolNotAllowed: (agent, tool) =>
    `子代理 ${agent} 未被允许使用 ${tool}。下一步：修改子代理定义里的工具清单`,
  agentUnknownTask: (id) => `没有这个子代理：${id}。下一步：用 /agents 查看运行中的任务`,
  skillMissing: (name, available) =>
    `没有这个技能：${name}。下一步：可用技能是 ${available}`,
  unknownTool: (name) => `没有这个工具：${name}。下一步：只调用列表里的工具`,
  denied: (reason) => `已拒绝：${reason}`,
  approvalUnavailable: (agent, tool, reason) =>
    `子代理 ${agent} 无法为 ${tool} 弹出交互审批（${reason}）。下一步：在权限规则中放行该工具或切换模式`,
  agentApprovalDenied: (agent, tool) => `用户拒绝了子代理 ${agent} 调用 ${tool}。`,
  agentMaxSteps: (agent, limit) => `子代理 ${agent} 已达到角色步数上限（${limit} 步）并安全停止。`,
  agentCircuitBroken: (agent, count, detail) =>
    `子代理 ${agent} 连续 ${count} 次遇到相同工具错误已触发熔断（${detail}）。下一步：检查报错原因并调整任务`,
  toolHookBlocked: (name, output) => `hook 阻止了 ${name}：${output}`,
  toolFailed: (error) => `工具执行失败：${error}`,
}

export type SubagentCopy = typeof EN & { readonly language: SubagentLanguage }

export function subagentCopy(language: SubagentLanguage): SubagentCopy {
  return { language, ...(language === 'zh-CN' ? ZH_CN : EN) }
}
