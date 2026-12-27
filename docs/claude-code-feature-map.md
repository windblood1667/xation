# Claude Code 本地能力对照表

来源：
- 本机安装目录 `F:\!Softwares\Basic\Claude Code\data` 的配置、插件、键位、状态栏、项目记录。
- 本机二进制 `bin\x86_64\windows\claude.exe`（`claude --version` = 2.1.332）的命令注册表；斜杠命令逐条对照见 `docs/claude-code-command-map.md`。
- 官方文档 `code.claude.com/docs`。

下面按能力分组。状态是相对于本项目当前实现而言（2026-12-19 核对）。

## 1. 会话与历史

| 能力 | 本地证据 | 本项目状态 |
|---|---|---|
| 会话记录 | `data/projects/*.jsonl`、`data/sessions` | 已有：磁盘 JSONL、树形与内存三种存储，`session-router` 负责路由 |
| 续接会话 | 会话文件、`--resume` | 已有：`XATION_RESUME=latest`、`/resume`、`/sessions` |
| 历史输入 | `data/history.jsonl` | 已做：持久到 `~/.xation/history.jsonl`，`/history` 搜索 |
| 计划文件 | `data/plans/*.md` | 已做：`/plan` 自动保存、查看、批准执行、继续未完成计划和重启提示；`/outline` 仍可手管 |
| 文件检查点 | `data/file-history`、`fileCheckpointingEnabled` | 已做：写入前存旧内容，`/undo` 回退，每文件保留 20 份 |
| 后台任务 | `data/jobs/*`、`data/daemon` | 部分：独立 `job-runner` 插件管理进程任务（启动/日志/停止，`/tasks` 等价 `/job list`），没有守护与持久化 |
| 会话成本 / 用量 | `.claude.json` 的 `lastCost`、token 字段、`stats-cache.json` | 已做：真实 token + 可配置单价估算，`/cost` 查看；`/usage` 按天聚合用量日历 |
| 会话环境 | `data/session-env` | 未做 |
| 转录模式 / 搜索 | `keybindings.json` 的 `app:toggleTranscript`、`history:search` | 已做：`Ctrl+O` / `/transcript` 全屏浏览；搜索走 `/history` |

## 2. 模型与提供商

| 能力 | 本地证据 | 本项目状态 |
|---|---|---|
| Anthropic 官方 API | `settings.json` 的 `ANTHROPIC_*` | 已有：Anthropic 插件 |
| 任意 OpenAI 兼容端点 | 自定义 `ANTHROPIC_BASE_URL` 的模式 | 已有：OpenAI 兼容插件（Chat Completions 与 Responses） |
| 首次选择提供商 | 安装目录无 agents/skills，但首次引导状态在 `.claude.json` | 已有：整屏向导 + 用户 `providers.json` 预设 + 连通性测试；不内置厂商预设 |
| 模型切换 | `switchModelsOnFlag`、`modelSettings` | 已做：保存多个提供商与模型，`/model` 可搜索、刷新目录、手动添加，`--session` 仅本次会话切换，`/provider` 管理连接；支持协议选择与自动回退 |
| 思考强度 | 状态栏脚本的 `effort` / `ultracode` | 已有：`/effort` 按模型元数据声明档位，`auto` 交给模型默认，Anthropic 支持 `xhigh/max` |
| 上下文窗口与用量 | 状态栏脚本 `context_window.used_percentage` | 已有：真实输入 / 输出 token、窗口与 `/context` 明细；缺失时标注估算 |
| Bedrock / Vertex / Foundry | 官方文档 | 未做：需要新的真实模型实现，不能只加配置 |
| 计费与成本 | `lastCost` | 部分：按 token 与可配置单价估算，不是厂商账单明细 |

## 3. 代理与子代理

| 能力 | 本地证据 | 本项目状态 |
|---|---|---|
| 子代理（隔离上下文） | `.claude.json` 的 `hasOpenedAgentsView`、`agentLastUsed`；`cli.js` 的 in-process teammate | 已做：子代理独立为 `tool-agent` 工具提供者插件，可调用工作区工具、并行执行、按命名角色定义限制工具与模型，不写主会话记录 |
| 代理团队 / 任务面板 | `cli.js` 的 teammates / tasks | 部分：`/agents` 可查看任务并取消，没有持久化团队看板 |
| 代理进度与中断 | `ctrl+f kill agents` | 部分：`/agents` 可查看任务并单独取消；跨插件实时进度卡片与交互审批暂未回传 |

## 4. 扩展机制

| 能力 | 本地证据 | 本项目状态 |
|---|---|---|
| 插件市场 | `data/plugins/marketplaces`、`installed_plugins.json`、`known_marketplaces.json` | 部分：本地目录与 git 安装/删除/热重载，显式信任；npm、签名索引、完整依赖解析未做 |
| 插件配置 | `pluginConfigs`、`data/plugins/data/*` | 部分：界面插件自带 `tui.json`；插件可用 `settings.register` 把配置项注册到 `/config` |
| 技能 | 插件市场内的 `skills/*/SKILL.md` | 已做：读取 `~/.xation/skills` 与 `./.xation/skills`，模型通过 `skill` 工具加载，`/skills` 可列出、查看正文并启用/禁用 |
| 自定义斜杠命令 | `cli.js` 的 skill / command 展开 | 已做：读取 `commands/*.md`，支持 `$ARGUMENTS` |
| Hooks | `cli.js` 的 `UserPromptSubmit`、`plugin hooks.json` | 已做：提示提交 / 工具前后 / 结束，退出码 2 阻止；`/hooks` 可列出、查看规则并启用/禁用 |
| MCP 服务 | `.claude.json` 的 `mcpServers`、`mcpContextUris` | 已做：stdio + HTTP JSON/SSE、静态 Bearer；OAuth 授权流程未做 |
| LSP 集成 | `pluginUsageLspGraceAppliedIds`、`lspRecommendationIgnoredCount` | 已做：诊断 / 定义 / 悬停 / 引用 / 重命名 |
| 结构化编辑与检索 | 文件编辑、Grep / Glob、WebFetch / WebSearch 工具 | 已做：局部替换、文件匹配、正则检索、网页抓取与搜索 |
| 图片 / 截图输入 | 图片附件与视觉模型输入 | 已做：PNG/JPEG/WebP/GIF，`/attach <路径|clipboard>`、`/detach`；两个真实模型实现均转换为图片块，会话记录保存附件 |
| 项目约定文件 | `CLAUDE.md`、`hasClaudeMdExternalIncludesApproved` | 已做：读取 `XATION.md`，作为 system 消息进入模型 |
| 输出风格 | `cli.js` 的 output style | 未做 |

## 5. 权限与安全

| 能力 | 本地证据 | 本项目状态 |
|---|---|---|
| 默认权限模式 | `permissions.defaultMode` | 已有：四模式 |
| 工具允许 / 拒绝 | `allowedTools`、`disabledMcpjsonServers` | 已做：`permissions.json` 的 allow/ask/deny，支持通配，`/permissions` 查看（只读） |
| 目录信任 | `hasTrustDialogAccepted` | 已做：首次进入整屏确认，记住到 `trust.json` |
| 自动模式 | auto mode 提示与分类器 | 部分：auto 交给可配置审批器（当前模型/通用端点/放行/询问），出错转人工 |
| 沙箱 | `sandbox.*` 设置 | 部分：macOS sandbox-exec、Linux bwrap（有则用）；Windows 无内置沙箱，require 拒绝 |
| 密钥遮罩 | 首次引导 / 权限提示 | 已有：引导页密钥显示为 `*` |

## 6. 上下文管理

| 能力 | 本地证据 | 本项目状态 |
|---|---|---|
| 项目约定 | `CLAUDE.md` 外部包含 | 已做：`XATION.md` |
| 自动记忆 | `autoMemoryEnabled` | 部分：可选记录每轮摘要到 `memory.md` 并注入，默认关闭 |
| 自动压缩 | `autoCompactEnabled`、`compaction` | 已做：按上下文百分比或绝对 token 触发；真实用量优先，缺失时估算；模型总结较早消息，失败才降级为丢弃并说明；`/compact` 手动触发 |
| 上下文百分比 | 状态栏脚本 | 已有：真实值优先，状态栏与 `/context` 展示 |
| 计划续接 | `data/plans` | 已做：未完成计划重启后会提示恢复 |

## 7. 界面

| 能力 | 本地证据 | 本项目状态 |
|---|---|---|
| 全屏 / 经典视图 | `tui` 设置、`/tui fullscreen` | 已有 |
| 主题 | `theme`、`claudex-theme.json` | 已做：6 套插件自带布局/配色主题 + `~/.xation/themes` 用户主题 + 旧颜色文件兼容，`/settings` 切换，支持插件 UI 组件 |
| 键位自定义 | `keybindings.json`（上下文 + 动作） | 部分：`tui.json` 的 `bindings` 支持常见特殊键与 `ctrl-a`–`ctrl-z` 到动作或命令的映射；还没有独立上下文分组 |
| 状态栏命令 | `statusLine.command` + `statusline.sh` | 部分：内置优先级状态栏，不支持外部命令 |
| 提示动词 | `spinnerVerbs` | 部分：Working / Worked 文案模板可配 |
| 通知 | `preferredNotifChannel` | 已做：一轮结束响铃开关 |
| 终端进度条 | `terminalProgressBarEnabled` | 未做 |
| 语言 / 时间格式 | `language`、`timeFormat` | 部分：界面语言 `en` / `zh-CN` 已做；时间格式自定义未做 |
| 欢迎页 | `cli.js` 的 `Welcome to Claude Code` + mascot | 已做：自有整屏欢迎页，不使用花形字符 |
| 快捷键提示 | `? for shortcuts`、`auto-accept edits on (shift+tab to cycle)` | 已有：底栏提示 + Shift+Tab |

## 8. 后台与工作区

| 能力 | 本地证据 | 本项目状态 |
|---|---|---|
| 后台任务 / 进程守护 | `data/jobs`、`data/daemon` | 部分：`job-runner` 管理进程任务，没有守护与持久化 |
| Git worktree | `worktree.baseRef` | 已做：工具 `worktree` 的 list / create / remove |
| IDE 集成 | `data/ide` 锁文件、JetBrains / VS Code 探测 | 未做 |
| 远程会话 / 设备桥 | `cli.js` 的 deviceBridge | 未做 |
| 定时任务 | `cli.js` 的 scheduled run | 未做 |

## 9. 诊断与发布

| 能力 | 本地证据 | 本项目状态 |
|---|---|---|
| 体检命令 | `claude doctor` | 已做：用户侧 `/doctor` 体检并给出下一步；开发门禁为 `selftest` |
| 调试日志 | `data/debug` | 部分：插件 stderr 与诊断事件（`/events`） |
| 遥测 / 统计 | `data/telemetry`、`stats-cache.json` | 未做（用量日历只保存在本地） |
| 更新检查 | `data/.last-update-result.json` | 未做 |
| 变更日志 | `.claude.json` 的 `lastReleaseNotesSeen` | 部分：仓库有 `CHANGELOG.md`，应用内更新提示未做 |

## 已经补齐的历史缺口

- 子代理：`tool-agent` 插件提供 `agent` 工具，隔离子上下文，不递归带工具，可指定角色模型。
- 技能：`SKILL.md` 发现与按需加载，`/skills` 列出。
- 自定义命令：markdown 命令，`$ARGUMENTS` 展开；未知斜杠命令交给模型处理。
- 项目约定：`XATION.md` 作为 system 消息注入，不写进会话记录。
- 文件检查点：写入前保存旧内容，`/undo` 回退，按文件保留最近 20 份。
- Hooks：四类事件，退出码 2 阻止，其余输出附加到结果；`/hooks` 可查看。
- 规则化权限：`permissions.json` 的 allow / ask / deny，规则优先于模式；`/permissions` 可查看。
- worktree：文件工具新增 list / create / remove。
- 通知、主题文件、主题布局、插件 UI 组件、按键到动作/命令的映射。
- 自动压缩：模型总结较早消息，失败才降级为丢弃并说明。
- 自动记忆：可选记录每轮摘要并注入。
- 输入历史：持久文件 + `/history` 关键词搜索。
- 目录信任与计划文件：整屏确认、`/outline` 管理、`/plan` 全流程。
- 全屏转录浏览：`Ctrl+O` / `/transcript`。
- 成本统计：真实 token + 可配置单价，`/cost`；按天用量日历 `/usage`。
- 异步工具契约 + MCP stdio/HTTP/SSE 客户端。
- LSP：诊断、跳转定义、悬停、引用、重命名五个工具。
- 插件市场：本地目录 / git 安装、删除、热重载，显式信任。
- 图片渲染明确不做，交给插件；记录在 `docs/deferred.md`。
- 后台任务：独立监督插件，进程级启动 / 日志 / 停止。
- 图片输入：`/attach`、`/detach` 与两个真模型的图片块转换。
- Markdown、OSC 8 链接、工具卡片折叠/展开、思考卡片。
- 提供商：用户预设 + 引导内连通性测试 + 多连接与模型管理。

## 下一批建议顺序

1. 沙箱：Windows 实现（macOS / Linux 已有）。
2. 插件市场的 npm 安装与签名索引。
3. MCP 的 OAuth 授权流程（HTTP/SSE 已有）。
4. 后台任务的守护与持久化。
5. 外部状态栏命令、输出风格、时间格式。
6. `/permissions` 交互编辑。
7. `/agents` 持久化团队看板、会话环境、IDE 集成、定时任务。
