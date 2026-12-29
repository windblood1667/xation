export type SubagentLanguage = 'en' | 'zh-CN'

const EN = {
  defaultModel: 'unknown model',
  subagentMissingTask: 'The subagent needs a task argument',
  subagentNoAnswer: 'The subagent returned no content.',
  agentUnknown: (name: string, available: string) =>
    `No such agent: ${name}`,
  agentCancelled: '(subagent cancelled)',
  agentToolNotAllowed: (agent: string, tool: string) =>
    `Subagent ${agent} is not allowed to use ${tool}`,
  agentUnknownTask: (id: string) =>
    `No such subagent: ${id}`,
  skillMissing: (name: string, available: string) =>
    `No such skill: ${name}`,
  unknownTool: (name: string) =>
    `No such tool: ${name}`,
  denied: (reason: string) => `Denied: ${reason}`,
  approvalUnavailable: (agent: string, tool: string, reason: string) =>
    `Subagent ${agent} cannot ask for interactive approval for ${tool} (${reason})`,
  agentApprovalDenied: (agent: string, tool: string) =>
    `Subagent ${agent} was denied permission to run ${tool}.`,
  agentMaxSteps: (agent: string, limit: number) =>
    `Subagent ${agent} stopped after reaching maxSteps (${limit}).`,
  agentCircuitBroken: (agent: string, count: number, detail: string) =>
    `Subagent ${agent} stopped after ${count} consecutive identical tool failures (${detail})`,
  toolHookBlocked: (name: string, output: string) =>
    `hook blocked ${name}: ${output}`,
  toolFailed: (error: string) => `Tool failed: ${error}`,
}

const ZH_CN: typeof EN = {
  defaultModel: '未知模型',
  subagentMissingTask: '子代理需要 task 参数',
  subagentNoAnswer: '子代理没有返回内容。',
  agentUnknown: (name, available) =>
    `没有这个子代理：${name}`,
  agentCancelled: '（子代理已取消）',
  agentToolNotAllowed: (agent, tool) =>
    `子代理 ${agent} 未被允许使用 ${tool}`,
  agentUnknownTask: (id) => `没有这个子代理：${id}`,
  skillMissing: (name, available) =>
    `没有这个技能：${name}`,
  unknownTool: (name) => `没有这个工具：${name}`,
  denied: (reason) => `已拒绝：${reason}`,
  approvalUnavailable: (agent, tool, reason) =>
    `子代理 ${agent} 无法为 ${tool} 弹出交互审批（${reason}）`,
  agentApprovalDenied: (agent, tool) => `用户拒绝了子代理 ${agent} 调用 ${tool}。`,
  agentMaxSteps: (agent, limit) => `子代理 ${agent} 已达到角色步数上限（${limit} 步）并安全停止。`,
  agentCircuitBroken: (agent, count, detail) =>
    `子代理 ${agent} 连续 ${count} 次遇到相同工具错误已触发熔断（${detail}）`,
  toolHookBlocked: (name, output) => `hook 阻止了 ${name}：${output}`,
  toolFailed: (error) => `工具执行失败：${error}`,
}

export type SubagentCopy = typeof EN & { readonly language: SubagentLanguage }

export function subagentCopy(language: SubagentLanguage): SubagentCopy {
  return { language, ...(language === 'zh-CN' ? ZH_CN : EN) }
}
