# Claude Code 斜杠命令对照（2.1.332）

来源：本机 `F:\!Softwares\Basic\Claude Code\bin\x86_64\windows\claude.exe`（`claude --version` = 2.1.332）。
下表从二进制的命令注册表提取，不是照文档抄的；`/help` 实际显示会再按账号、平台、插件和 feature flag 过滤。

对照对象：本仓库当前的 54 个内置斜杠命令，以及内置 `ask` / `agent` / `skill` 工具。

状态说明：

- **已有**：xation 有同名或行为等价的命令。
- **部分**：机制存在，但入口、范围或交互不同。
- **可补**：符合当前架构，用户价值明确，建议排期。
- **不做**：厂商账号、云服务、内部调试或只适合插件承担。

## 1. 已有或部分等价

| Claude Code | xation 对应 | 状态 |
|---|---|---|
| `/help` | `/help` | 已有 |
| `/config`、`/settings` | `/config`、`/settings` | 部分：xation 打开分标签设置页；Claude 是 `key=value` 写配置 |
| `/model`、`/provider`、`/connect`、`/setup` | `/model`、`/provider`、`/connect`、`/setup` | 已有：保存多套提供商与模型，`/model` 可搜索、刷新目录、手动添加，`/model --session` 仅本次会话切换，`/model protocol` 选择协议，`/provider` 管理连接 |
| `/effort` | `/effort` | 已有：`auto` 交给模型默认，显式档位按模型元数据声明；Anthropic 支持 `xhigh/max` |
| `/permissions` | `/permissions` | 部分：xation 只读规则；Claude 可交互增删 |
| `/resume` | `/resume`、`/sessions` | 已有 |
| `/clear` | `/clear` | 已有：旧会话保留在 `/sessions` |
| `/compact` | `/compact` + 自动压缩 | 已有：模型总结较早对话，失败时降级为丢弃 |
| `/usage`（`cost`/`stats`） | `/usage`、`/cost` | 部分：`/usage` 打开按天用量日历，`/cost` 看 token 与成本估算；套餐限额没有 |
| `/context` | `/context`、状态栏 `ctx` | 已有：上下文明细面板（窗口、已用、剩余、压缩阈值）；真实用量优先，缺失时标注“按消息估算”，工具/文件/记忆拆分仍按消息估算 |
| `/status` | `/status` | 已有：可切换“概览 / 插件 / MCP”标签，支持搜索和滚动 |
| `/mcp` | `/mcp`、`/mcp reload` | 已有：查看配置文件、服务器连接、警告，并可重载重连 |
| `/tui` | `/tui` | 已有 |
| `/plan` | `/plan` | 已做：进入计划模式、自动保存计划、批准后执行、继续未完成计划；`Shift+Tab` 仍可切模式 |
| `/background`、`/tasks`、`/stop` | `/job start/list/logs/stop`、`/tasks` | 部分：后台任务有，`/tasks` 等价于 `/job list`；命名和会话绑定不同 |
| `/plugin`、`/marketplace` | `/market` | 部分：安装、删除、热重载已有；没有启停开关、市场索引与签名 |
| `/hooks` | `hooks.json`、`/hooks` | 部分：配置有，`/hooks` 可列出、查看详情并启用/禁用规则；没有图形化编辑配置 |
| `/memory` | `XATION.md`、`system.md` | 部分：机制有，没有 `/memory` 编辑命令 |
| `/rewind`（`checkpoint`/`undo`） | `/rewind`、`/undo` | 部分：对话/文件/两者和分支摘要已有；没有会话内树导航 |
| `/skills` | 技能工具、`/skills` | 已有：模型按需加载，`/skills` 可列出、查看正文并启用/禁用技能 |
| `/init` | `/init` | 已有：生成 `XATION.md` |
| `/doctor` | `/doctor` | 已有：体检并给出下一步 |
| `/autocompact` | `/autocompact` | 已有：off / 百分比 / token；统一 token 口径，真实用量优先、缺失时估算 |

## 2. 建议补的命令

优先级按“用户每天会用到”和“架构上能直接落”排序。

### P0（已完成）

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
| `/context` | 上下文明细：系统提示、记忆、工具、消息各占多少 | 已做：真实用量优先，工具/文件/记忆细分仍按消息估算 |
| `/version` | 打印内核、契约、插件版本 | 已做：并进 `/status`，也保留单独命令 |
| `/mcp` | 配置文件、服务器连接、警告 | 已做：项目配置和工具聚合状态可见，支持 `/mcp reload` |
| `/diff` | 未提交变更和每轮 diff | 已做：默认显示 `git status --short`、`git diff --stat` 与完整 patch；`--stat` 只看统计 |
| `/export` | 导出当前会话为文件 | 已做：默认写时间戳文件且不覆盖；交互模式可选文件或剪贴板；显式路径已存在需 `--force` |
| `/rewind` | 回退对话和文件到某个检查点 | 已做：对话/文件/两者 + 分支摘要；对话回退创建新会话 |
| `/skills` | 列出已加载技能、来源和是否被使用 | 已做：`/skills` 列出技能，支持 `show` 查看正文与 `enable`/`disable` |
| `/permissions` 交互编辑 | 增删 allow/ask/deny 规则 | 未做：现在只能看和改 JSON |

### P2

| 命令 | 行为 | 说明 |
|---|---|---|
| `/rename` | 给当前会话起名 | 未做；会话列表可读性 |
| `/copy` | 复制上一条回答 | 已做：交互选择完整回答/代码块/引用，`/copy <编号> [文件]` 可复制或写文件 |
| `/recap` | 一句话回顾当前会话 | 已做；5 分钟空闲自动生成并持久化，恢复时显示已存回顾 |
| `/model` | 快速切模型，不打开 `/provider` | 已做：已保存模型选择器，支持搜索、刷新目录、手动添加、`/model protocol` 与 `--session` 仅本次会话切换 |
| `/plan` | 显式进入 plan 模式 | 已有 `Shift+Tab`，命令已补齐 |
| `/exit` | 正常退出 | `Ctrl+C`/`Ctrl+D` 已可用；未做 `/exit` 命令 |

## 3. 外观、行为与终端命令

这些不建议做成斜杠命令。按本项目的方向，外观和自定义文案通过 `~/.xation/tui.json`、主题文件或 `/settings` 管理，行为类走设置页或环境变量。

| Claude Code | 处理 |
|---|---|
| `/theme`、`/color`、`/statusline`、`/scroll-speed` | 不做命令；主题文件、`/settings` 与 `tui.json` 已有（外部状态栏命令未做） |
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
| 已移除/改名 | `/agents`（Claude 已移除；xation 有自己的 `/agents` 子代理面板）、`/extra-usage`（改名到 `/usage-credits`） |

## 5. 结论

- 日常“能干活”的主干，xation 已经覆盖大半：帮助、会话、恢复、模型、终端、权限、技能、后台任务、计划、上下文与用量。
- 当前有 54 个内置命令；P0 的 `/init`、`/clear`、`/compact`、`/doctor` 与 P1 的 `/status`、`/version`、`/mcp`、`/context`、`/rewind`、`/autocompact`、`/recap` 已完成，`/diff`、`/export`、`/skills`、`/copy`、`/hooks`、`/tasks` 已补齐主要交互；`/permissions` 仍是只读。
- 下一步值得补：`/permissions` 交互编辑、`/rename`、`/exit`，以及插件市场索引与更多模型厂商实现。
- Claude Code 的大量命令是账号、云、厂商集成和内部调试，不适合进入 xation 内核或基础插件；要么不做，要么由市场里的独立插件承担。
- 插件和 skills 会动态增加斜杠命令；上面的清单只覆盖内置命令。
