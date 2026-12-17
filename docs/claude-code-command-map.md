# Claude Code 斜杠命令对照（2.1.332）

来源：本机 `F:\!Softwares\Basic\Claude Code\bin\x86_64\windows\claude.exe`（`claude --version` = 2.1.332）。
下表从二进制的命令注册表提取，不是照文档抄的；`/help` 实际显示会再按账号、平台、插件和 feature flag 过滤。

对照对象：本仓库当前的 52 个内置斜杠命令，以及内置 `ask` / `agent` / `skill` 工具。

状态说明：

- **已有**：xation 有同名或行为等价的命令。
- **部分**：机制存在，但入口、范围或交互不同。
- **可补**：符合当前架构，用户价值明确，建议排期。
- **不做**：厂商账号、云服务、内部调试或只适合插件承担。

## 1. 已有或部分等价

| Claude Code | xation 对应 | 状态 |
|---|---|---|
| `/help` | `/help` | 已有 |
| `/config`、`/settings` | `/config`、`/settings` | 部分：xation 打开设置页；Claude 是 `key=value` 写配置 |
| `/model`、`/provider`、`/connect`、`/setup` | `/model`、`/provider`、`/connect`、`/setup` | 已有：保存多套提供商与模型，`/model` 快速切换，`/model protocol` 选择协议，`/provider` 分组管理 |
| `/effort` | `/effort` | 已有 |
| `/permissions` | `/permissions` | 部分：xation 只读规则；Claude 可交互增删 |
| `/resume` | `/resume` | 已有 |
| `/clear` | `/clear` | 已有：旧会话保留在 `/sessions` |
| `/compact` | `/compact` + 自动压缩 | 已有：模型总结较早对话，失败时降级为丢弃 |
| `/usage`（`cost`/`stats`） | `/cost` | 部分：token 和成本有，套餐限额没有 |
| `/context` | 状态栏 `ctx` | 部分：只有百分比，没有明细 |
| `/status` | `/status` | 已有：一屏汇总版本、模型、工作区、会话、信任和 MCP |
| `/mcp` | `/mcp` | 已有：列出配置文件、服务器连接状态和警告 |
| `/tui` | `/tui` | 已有 |
| `/plan` | `/plan` | 已做：进入计划模式、自动保存计划、批准后执行、继续未完成计划；`Shift+Tab` 仍可切模式 |
| `/background`、`/tasks`、`/stop` | `/job start/list/logs/stop` | 部分：后台任务有，命名和会话绑定不同 |
| `/plugin`、`/marketplace` | `/market` | 部分：安装/删除有，启停与热重载没有 |
| `/hooks` | `hooks.json` | 部分：配置有，没有 `/hooks` 查看命令 |
| `/memory` | `XATION.md`、`system.md` | 部分：机制有，没有 `/memory` 编辑命令 |
| `/rewind`（`checkpoint`/`undo`） | `/rewind`、`/undo` | 部分：对话/文件/两者和分支摘要已有；没有会话内树导航 |
| `/skills` | 技能工具 | 部分：模型可按需加载，没有列表命令 |
| `/init` | `/init` | 已有：生成 `XATION.md` |
| `/doctor` | `/doctor` | 已有：体检并给出下一步 |
| `/autocompact` | `/autocompact` | 已有：off / 百分比 / token；统一 token 口径，真实用量优先、缺失时估算 |

## 2. 建议补的命令

优先级按“用户每天会用到”和“架构上能直接落”排序。

### P0（本轮已做）

| 命令 | 行为 | 状态 |
|---|---|---|
| `/init` | 扫描项目，生成或更新 `XATION.md` | 已做：已有文件不覆盖 |
| `/clear` | 开新会话，旧会话保留在 `/sessions` | 已做 |
| `/compact` | 模型总结较早对话并替换当前视图 | 已做；摘要失败时降级为丢弃并说明 |
| `/doctor` | 用户侧体检：插件、模型、信任、hooks、MCP、会话目录、运行时 | 已做 |

### P1

| 命令 | 行为 | 说明 |
|---|---|---|
| `/status` | 版本、模型、会话、插件、MCP、配置告警一屏 | 已做：把 `/plugins`、`/session`、`/config` 合成一个入口 |
| `/context` | 上下文明细：系统提示、记忆、工具、消息各占多少 | 状态栏只有百分比，排查长上下文时不够 |
| `/version` | 打印内核、契约、插件版本 | 已做：并进 `/status`，也保留单独命令 |
| `/mcp` | 配置文件、服务器连接、警告 | 已做：项目配置和工具聚合状态可见 |
| `/diff` | 未提交变更和每轮 diff | 现在只能让模型跑 git；有只读命令工具可复用 |
| `/export` | 导出当前会话为文件 | 会话 JSONL 已存在，缺用户可用的导出 |
| `/rewind` | 回退对话和文件到某个检查点 | 已做：对话/文件/两者 + 分支摘要；对话回退创建新会话 |
| `/skills` | 列出已加载技能、来源和是否被使用 | 技能是文件 + 工具，缺可发现性 |
| `/permissions` 交互编辑 | 增删 allow/ask/deny 规则 | 现在只能看和改 JSON |

### P2

| 命令 | 行为 | 说明 |
|---|---|---|
| `/rename` | 给当前会话起名 | 会话列表可读性 |
| `/copy` | 复制上一条回答 | 第二批候选：终端已有选择复制，命令更直接 |
| `/recap` | 一句话回顾当前会话 | 已做；5 分钟空闲自动生成并持久化，恢复时显示已存回顾 |
| `/model` | 快速切模型，不打开 `/provider` | 已做：列出已保存的提供商/模型，支持搜索、直接输入新模型名和 `/model protocol` |
| `/plan` | 显式进入 plan 模式 | 已有 `Shift+Tab`，命令是补全 |
| `/exit` | 正常退出 | `Ctrl+C`/`Ctrl+D` 已可用，命令是习惯对齐 |

## 3. 外观、行为与终端命令

这些不建议做成斜杠命令。按本项目的方向，外观和自定义文案直接改 `~/.xation/tui.json`，行为类走设置页或环境变量。

| Claude Code | 处理 |
|---|---|
| `/theme`、`/color`、`/statusline`、`/scroll-speed` | 不做命令；主题文件与 `tui.json` 已有 |
| `/vim`、`/voice`、`/focus`、`/brief`、`/wellbeing`、`/fast` | 暂不做；需要时做成配置或插件 |
| `/terminal-setup` | 不做；不同终端各自设置 |
| `/autocompact` | 已做：off / 百分比 / token，统一 token 口径 |
| `/advisor`、`/auto-mode-setup` | 审批器已在 `/settings`，分类器配置不单独开命令 |
| `/keybindings`、`/keybindings-help` | 键位映射已有 `tui.json` 的 `bindings`（支持动作、特殊按键与命令） |
| `/output-style` | 暂不做；和系统提示模板重叠 |

## 4. 不做：厂商、账号、云和内部调试

这些要么绑定 Anthropic 账号/云服务，要么是 Claude Code 内部排障入口，放进 xation 会破坏“通用运行时”的边界。

| 类别 | 命令 |
|---|---|
| 账号与套餐 | `/login`、`/logout`、`/usage-credits`、`/upgrade`、`/rate-limit-options`、`/extra-usage`、`/privacy-settings`、`/access`、`/pro-trial-expired`、`/use-case`、`/project` |
| Claude 云与远程 | `/desktop`、`/mobile`、`/remote-control`、`/remote-env`、`/teleport`、`/session` 的云端部分、`/web-setup`、`/cloud-plugins`、`/artifacts` |
| 厂商集成 | `/chrome`、`/claude-api`、`/claude-in-chrome`、`/install-github-app`、`/install-slack-app`、`/import`、`/install`、`/update`、`/restart` |
| 云端代理与工作流 | `/ultraplan`、`/ultrareview`、`/autofix-pr`、`/autopilot`、`/bugfix`、`/dashboard`、`/docs`、`/investigate`、`/send-to-project`、`/schedule`、`/workflows`、`/workflow-launch-exec`、`/fork`、`/batch` |
| 内部与调试 | `/heapdump`、`/ant-trace`、`/debug-tool-call`、`/simulate-usage`、`/mock-limits`、`/oauth-refresh`、`/perf-issue`、`/render-debug`、`/input-debug`、`/thrash`、`/design-consent`、`/design-login`、`/design-revoke`、`/radio`、`/stickers`、`/powerup`、`/insights`、`/team-onboarding` |
| 已移除/改名 | `/agents`（已移除）、`/extra-usage`（改名到 `/usage-credits`） |

## 5. 结论

- 日常“能干活”的主干，xation 已经有一半：帮助、会话、恢复、模型、终端、权限、技能、后台任务。
- 本轮已补 **`/init`、`/clear`、`/compact`、`/doctor`**，并新增 `/autocompact`（off / 上下文百分比 / 绝对 token）和 `/recap`（5 分钟空闲自动生成并持久化，恢复时显示已存回顾）。压缩已从“只丢弃”升级为“模型摘要，失败才降级”。
- 之后补了 `/status`、`/version`、`/mcp`：版本、模型、工作区、会话、信任和 MCP 状态都能一屏看到。
- 下一步值得补的是 `/context`、`/diff`、`/export`、`/skills`。
- Claude Code 的大量命令是账号、云、厂商集成和内部调试，不适合进入 xation 内核或基础插件；要么不做，要么由市场里的独立插件承担。
- 插件和 skills 会动态增加斜杠命令；上面的清单只覆盖内置命令。
