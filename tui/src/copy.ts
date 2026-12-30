export type TuiLanguage = 'en' | 'zh-CN'

export interface TuiCopy {
  readonly workspace: string
  readonly welcome: {
    readonly noModel: string
    readonly modelLabel: string
    readonly pluginsLabel: string
    readonly hint: string
  }
  readonly shortcuts: {
    readonly ask: string
    readonly busy: string
    readonly command: string
    readonly normal: string
    readonly right: string
  }
  readonly setup: {
    readonly title: string
    readonly trustTitle: string
    readonly trustBody: string
    readonly trustYes: string
    readonly trustNo: string
    readonly chooseProvider: string
    readonly credentials: string
    readonly testing: string
    readonly testingMessage: string
    readonly wait: string
    readonly failed: string
    readonly failedDetail: string
    readonly retry: string
    readonly edit: string
    readonly selectConfirmExit: string
    readonly continueBack: string
    readonly confirmProvider: string
    readonly editProvider: string
    readonly confirmEdit: string
    readonly selectConfirmBack: string
    readonly languageTitle: string
    readonly languageBody: string
    readonly preferencesTitle: string
    readonly preferencesBody: string
    readonly preferencesHint: string
  }
  readonly transcript: {
    readonly title: string
    readonly count: (count: number) => string
    readonly help: string
  }
  readonly empty: {
    readonly project: string
    readonly model: string
    readonly plugins: string
    readonly notConfigured: string
    readonly start: string
    readonly startHint: string
    readonly appearance: string
    readonly appearanceHint: string
    readonly sessions: string
    readonly sessionsHint: string
  }
  readonly timeline: {
    readonly user: string
    readonly agent: string
    readonly thinkingEmpty: string
    readonly thinkingCollapsed: string
    readonly thinkingExpanded: string
    readonly toolFallback: string
    readonly toolCollapsed: string
    readonly toolExpanded: string
    readonly agentRunning: string
    readonly agentDone: string
    readonly agentCancelled: string
    readonly agentFailed: string
    readonly agentFallback: string
    readonly compacting: string
    readonly compacted: string
    readonly compactionFailed: string
    readonly compactionInterrupted: string
  }
  readonly placeholders: {
    readonly search: string
    readonly answer: string
  }
  readonly backToBottom: string
  readonly selectionCopied: string
  readonly backToBottomUnread: string
  readonly terminalTooSmall: (minimum: number) => string
  readonly commands: Readonly<Record<string, string>>
}

const EN: TuiCopy = {
  workspace: 'Workspace',
  welcome: {
    noModel: 'No model',
    modelLabel: 'Model',
    pluginsLabel: 'plugins',
    hint: '/ Commands · Tab Complete · Ctrl+E Expand',
  },
  shortcuts: {
    ask: 'Enter Confirm · Esc / Ctrl+C Cancel',
    busy: 'Esc / Ctrl+C Stop',
    command: '↑↓ Select · Tab Complete',
    normal: 'Enter Send · / Commands · Ctrl+E Expand',
    right: '',
  },
  setup: {
    title: 'Connect model',
    trustTitle: 'Trust this directory?',
    trustBody: 'Trusting allows reading and editing files and running commands here.',
    trustYes: 'Yes, trust and continue',
    trustNo: 'No, exit',
    chooseProvider: 'Choose a provider',
    credentials: 'Connection details',
    testing: 'Testing connection',
    testingMessage: 'Fetching the model list…',
    wait: 'Please wait',
    failed: 'Connection failed',
    failedDetail: 'No response from the model',
    retry: 'Retry',
    edit: 'Edit',
    selectConfirmExit: '↑↓ Select · Enter Confirm · Esc Exit',
    continueBack: '↑↓ Edit field · Enter Preview · Esc Back',
    confirmProvider: 'Enter Save provider · Esc Edit',
    editProvider: 'Edit provider',
    confirmEdit: 'Enter Save changes · Esc Edit',
    selectConfirmBack: '↑↓ Select · Enter Confirm · Esc Back',
    languageTitle: 'Choose language / 选择语言',
    languageBody: 'You can change this anytime in /settings.',
    preferencesTitle: 'Startup preferences',
    preferencesBody: 'Adjust defaults now or press Enter to continue.',
    preferencesHint: '↑↓ Select · ←→ Toggle · Enter Save · Esc Skip',
  },
  transcript: {
    title: 'Transcript',
    count: (count) => `${count} ${count === 1 ? 'message' : 'messages'}`,
    help: '↑↓ Scroll · PgUp/PgDn Page · Ctrl+O / Esc Back',
  },
  empty: {
    project: 'Project',
    model: 'Model',
    plugins: 'Plugins',
    notConfigured: 'Not configured',
    start: 'Start',
    startHint: 'Describe a task or type / for commands.',
    appearance: '/settings',
    appearanceHint: 'Appearance and language',
    sessions: '/sessions',
    sessionsHint: 'Resume a conversation',
  },
  timeline: {
    user: 'You',
    agent: 'Agent',
    thinkingEmpty: 'No details',
    thinkingCollapsed: 'Thinking · {count} · Click to expand',
    thinkingExpanded: 'Thinking · Collapse',
    toolFallback: 'Tool',
    toolCollapsed: ' · Click to expand',
    toolExpanded: ' · Collapse',
    agentRunning: 'Running',
    agentDone: 'Done',
    agentCancelled: 'Cancelled',
    agentFailed: 'Failed',
    agentFallback: 'Agent',
    compacting: 'Compacting context…',
    compacted: 'Compacted context',
    compactionFailed: 'Compaction failed',
    compactionInterrupted: 'Compaction interrupted',
  },
  placeholders: {
    search: 'Search',
    answer: 'Write your answer here...',
  },
  backToBottom: 'Back to bottom',
  selectionCopied: 'Copied to clipboard',
  backToBottomUnread: 'Back to bottom · {count} new',
  terminalTooSmall: (minimum) =>
    `Terminal too small (minimum ${minimum} rows). Enlarge the window to continue.`,
  commands: {
    '/help': 'Show commands',
    '/init': 'Generate XATION.md',
    '/cd': 'Change workspace without changing the session',
    '/clear': 'Start a new session, optionally choosing storage',
    '/compact': 'Manually compact context',
    '/rewind': 'Rewind conversation, files, or both',
    '/doctor': 'Check health and suggest next steps',
    '/autocompact': 'Set the auto-compaction threshold',
    '/recap': 'Summarize the current session',
    '/mode': 'Change permission mode',
    '/model': 'Switch saved model or set protocol',
    '/models': 'Switch saved model or set protocol',
    '/provider': 'Manage provider connections',
    '/connect': 'Add a provider connection and test it',
    '/settings': 'Open settings',
    '/setup': 'Reconfigure the model',
    '/tui': 'Switch between fullscreen and classic',
    '/effort': 'Adjust thinking effort',
    '/ls': 'List directory contents',
    '/read': 'Read a file',
    '/write': 'Write a file',
    '/attach': 'Attach an image for the next message',
    '/detach': 'Remove pending image attachments',
    '/undo': 'Undo the latest write',
    '/transcript': 'Browse the full transcript',
    '/cost': 'Show token usage and cost',
    '/context': 'Show context usage',
    '/usage': 'Show the daily token usage calendar',
    '/copy': 'Copy the latest answer',
    '/export': 'Export the current session',
    '/diff': 'Show workspace changes',
    '/skills': 'List available skills',
    '/hooks': 'Show hook configuration',
    '/agents': 'List or cancel subagent tasks',
    '/tasks': 'Show background tasks',
    '/history': 'Search input history',
    '/plan': 'Create, review, approve, or resume a plan',
    '/goal': 'Set or show a goal, resume it, or clear it',
    '/outline': 'Manage plan files',
    '/permissions': 'Show permission rules',
    '/trust': 'Show directory trust',
    '/market': 'Install, reload, or remove plugins',
    '/job': 'Manage background jobs',
    '/plugins': 'Show plugin status',
    '/status': 'Show version, model, session, and MCP at a glance',
    '/version': 'Show kernel and plugin versions',
    '/mcp': 'Show MCP configuration and server status',
    '/events': 'Show recent events',
    '/session': 'Show current session information',
    '/storage': 'Show session storage backends',
    '/convert': 'Convert session storage format',
    '/sessions': 'List and resume sessions',
    '/resume': 'Resume a session (latest or id)',
    '/config': 'Open settings (same as /settings)',
  },
}

const ZH_CN: TuiCopy = {
  workspace: '工作区',
  welcome: {
    noModel: '未设置模型',
    modelLabel: '模型',
    pluginsLabel: '插件',
    hint: 'Shift+Tab 循环模式 · Tab 补全命令 · Ctrl+E 展开过程',
  },
  shortcuts: {
    ask: '↑↓ 选择 · ←→ 光标 · Enter 提交 · Esc / Ctrl+C 取消',
    busy: 'Esc / Ctrl+C 中断',
    command: '↑↓ 选择 · Tab/Enter 补全',
    normal: 'Enter 发送 · /help 命令',
    right: 'Shift+Tab 模式 · Ctrl+E 展开 · PgUp/PgDn 滚动',
  },
  setup: {
    title: '连接模型',
    trustTitle: '是否信任这个目录？',
    trustBody: '信任后可以读取和修改这里的文件、执行命令。',
    trustYes: '是，信任并继续',
    trustNo: '否，退出',
    chooseProvider: '选择提供商',
    credentials: '填写连接信息',
    testing: '正在测试连接',
    testingMessage: '正在获取模型列表…',
    wait: '请稍等',
    failed: '连接失败',
    failedDetail: '没有拿到模型回复',
    retry: '重试',
    edit: '修改',
    selectConfirmExit: '↑↓ 选择 · Enter 确认 · Esc 退出',
    continueBack: '↑↓ 切换字段 · Enter 预览 · Esc 返回',
    confirmProvider: 'Enter 保存提供商 · Esc 返回编辑',
    editProvider: '编辑提供商',
    confirmEdit: 'Enter 保存修改 · Esc 返回编辑',
    selectConfirmBack: '↑↓ 选择 · Enter 确认 · Esc 返回',
    languageTitle: '选择语言 / Choose language',
    languageBody: '之后随时可以在 /settings 中修改。',
    preferencesTitle: '初始偏好',
    preferencesBody: '现在调整默认选项，或直接按 Enter 按默认继续。',
    preferencesHint: '↑↓ 选择 · ←→ 切换 · Enter 保存 · Esc 跳过',
  },
  transcript: {
    title: '转录',
    count: (count) => `${count} 条`,
    help: '↑↓ 滚动 · PgUp/PgDn 翻页 · Ctrl+O / Esc 返回',
  },
  empty: {
    project: '项目',
    model: '模型',
    plugins: '插件',
    notConfigured: '未设置',
    start: '开始',
    startHint: '输入任务，或按 / 查看命令。',
    appearance: '/settings',
    appearanceHint: '外观和语言',
    sessions: '/sessions',
    sessionsHint: '恢复会话',
  },
  timeline: {
    user: '你',
    agent: '助手',
    thinkingEmpty: '（没有思考内容）',
    thinkingCollapsed: '思考 · {count} 行 · 点击或 Ctrl+E 展开',
    thinkingExpanded: '思考 · 点击收起',
    toolFallback: '工具',
    toolCollapsed: ' · 点击或 Ctrl+E 展开',
    toolExpanded: ' · 点击收起',
    agentRunning: '运行中',
    agentDone: '完成',
    agentCancelled: '已取消',
    agentFailed: '失败',
    agentFallback: '子代理',
    compacting: '正在压缩上下文…',
    compacted: '上下文压缩完成',
    compactionFailed: '上下文压缩失败',
    compactionInterrupted: '上下文压缩已中断',
  },
  placeholders: {
    search: '搜索',
    answer: '在这里输入回答…',
  },
  backToBottom: '回到底部',
  selectionCopied: '已复制到剪贴板',
  backToBottomUnread: '回到底部 · {count} 条新内容',
  terminalTooSmall: (minimum) => `终端窗口太小（至少 ${minimum} 行）。放大窗口后继续。`,
  commands: {
    '/help': '显示命令',
    '/init': '生成 XATION.md',
    '/cd': '切换工作区，会话不变',
    '/clear': '开始新会话，可选存储格式',
    '/compact': '手动压缩上下文',
    '/rewind': '回退对话、文件或两者',
    '/doctor': '体检并给出建议',
    '/autocompact': '设置自动压缩阈值',
    '/recap': '回顾当前会话',
    '/mode': '切换权限模式',
    '/model': '切换已保存模型或设置协议',
    '/models': '切换已保存模型或设置协议',
    '/provider': '管理提供商连接',
    '/connect': '添加提供商连接并测试',
    '/settings': '打开设置',
    '/setup': '重新配置模型',
    '/tui': '切换 fullscreen / classic',
    '/effort': '调整思考强度',
    '/ls': '列出目录',
    '/read': '读取文件',
    '/write': '写入文件',
    '/attach': '为下一条消息附加图片',
    '/detach': '移除待发送图片',
    '/undo': '撤销最近写入',
    '/transcript': '浏览完整转录',
    '/cost': '查看 token 与成本',
    '/context': '查看上下文占用',
    '/usage': '按天查看 token 用量日历',
    '/copy': '复制最近一次回答',
    '/export': '导出当前会话',
    '/diff': '查看工作区改动',
    '/skills': '列出可用技能',
    '/hooks': '查看 hooks 配置',
    '/agents': '查看或取消子代理任务',
    '/tasks': '查看后台任务',
    '/history': '搜索输入历史',
    '/plan': '创建、查看、批准或继续计划',
    '/goal': '设置或查看目标，resume 继续，clear 清除',
    '/outline': '计划文件',
    '/permissions': '查看权限规则',
    '/trust': '查看目录信任',
    '/market': '安装、热重载、卸载插件',
    '/job': '后台任务',
    '/plugins': '插件状态',
    '/status': '版本、模型、会话、MCP 一屏',
    '/version': '内核与插件版本',
    '/mcp': 'MCP 配置与服务器状态',
    '/events': '最近事件',
    '/session': '当前会话信息',
    '/storage': '查看会话存储后端',
    '/convert': '转换会话存储格式',
    '/sessions': '列出并恢复会话',
    '/resume': '恢复会话（latest 或 id）',
    '/config': '打开设置（同 /settings）',
  },
}

export function copyFor(language: TuiLanguage): TuiCopy {
  return language === 'en' ? EN : ZH_CN
}
