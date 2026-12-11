export interface CommandInfo {
  readonly name: string
  readonly description: string
}

export const COMMANDS: readonly CommandInfo[] = [
  { name: '/help', description: '显示命令' },
  { name: '/init', description: '生成 XATION.md' },
  { name: '/cd', description: '切换工作区，会话不变' },
  { name: '/clear', description: '开始新会话，可选存储格式' },
  { name: '/compact', description: '手动压缩上下文' },
  { name: '/rewind', description: '回退对话、文件或两者' },
  { name: '/doctor', description: '体检并给出建议' },
  { name: '/autocompact', description: '设置自动压缩阈值' },
  { name: '/recap', description: '回顾当前会话' },
  { name: '/mode', description: '切换权限模式' },
  { name: '/model', description: '切换模型或提供商' },
  { name: '/provider', description: '选择模型提供商' },
  { name: '/connect', description: '配置模型连接并测试' },
  { name: '/settings', description: '打开设置' },
  { name: '/setup', description: '重新配置模型' },
  { name: '/tui', description: '切换 fullscreen / classic' },
  { name: '/effort', description: '调整思考强度' },
  { name: '/ls', description: '列出目录' },
  { name: '/read', description: '读取文件' },
  { name: '/write', description: '写入文件' },
  { name: '/undo', description: '撤销最近写入' },
  { name: '/transcript', description: '浏览完整转录' },
  { name: '/cost', description: '查看 token 与成本' },
  { name: '/context', description: '查看上下文占用' },
  { name: '/usage', description: '按天查看 token 用量日历' },
  { name: '/copy', description: '复制最近一次回答' },
  { name: '/export', description: '导出当前会话' },
  { name: '/diff', description: '查看工作区改动' },
  { name: '/skills', description: '列出可用技能' },
  { name: '/hooks', description: '查看 hooks 配置' },
  { name: '/tasks', description: '查看后台任务' },
  { name: '/history', description: '搜索输入历史' },
  { name: '/outline', description: '计划文件' },
  { name: '/permissions', description: '查看权限规则' },
  { name: '/trust', description: '查看目录信任' },
  { name: '/market', description: '安装、热重载、卸载插件' },
  { name: '/job', description: '后台任务' },
  { name: '/plugins', description: '插件状态' },
  { name: '/status', description: '版本、模型、会话、MCP 一屏' },
  { name: '/version', description: '内核与插件版本' },
  { name: '/mcp', description: 'MCP 配置与服务器状态' },
  { name: '/events', description: '最近事件' },
  { name: '/session', description: '当前会话信息' },
  { name: '/storage', description: '查看会话存储后端' },
  { name: '/convert', description: '转换会话存储格式' },
  { name: '/sessions', description: '列出并恢复会话' },
  { name: '/resume', description: '恢复会话（latest 或 id）' },
  { name: '/config', description: '打开设置（同 /settings）' },
]

export function isKnownCommand(token: string): boolean {
  return COMMANDS.some((command) => command.name === token)
}

function commandPrefix(input: string): string | null {
  return /^\/[A-Za-z]*$/.test(input) ? input : null
}

export function matchingCommands(input: string): readonly CommandInfo[] {
  if (commandPrefix(input) === null) return []
  return COMMANDS.filter((command) => command.name.startsWith(input))
}

export function commandSuggestions(
  input: string,
  limit = Number.POSITIVE_INFINITY,
): readonly CommandInfo[] {
  const matches = matchingCommands(input)
  if (matches.length === 0 || isKnownCommand(input)) return []
  return matches.slice(0, limit)
}

export function completeCommand(input: string): string | null {
  const prefix = commandPrefix(input)
  if (prefix === null) return null

  const matches = matchingCommands(prefix)
  if (matches.length === 0) return null
  if (matches.length === 1) return matches[0]?.name === prefix ? null : (matches[0]?.name ?? null)
  if (isKnownCommand(prefix)) return null

  let common = matches[0]?.name ?? prefix
  for (const command of matches) {
    while (common.length > 0 && !command.name.startsWith(common)) common = common.slice(0, -1)
  }

  if (common.length > prefix.length) return common
  return matches[0]?.name ?? null
}
