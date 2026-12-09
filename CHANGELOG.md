# 更新日志

## 未发布

### 新增

- 微内核（Go）：装载、依赖排序、拉起、握手、监督、登记，并以只读 `host` 能力暴露运行状态
- 插件 SDK（TypeScript）：控制通道、分帧、流式、取消、一次性令牌
- 插件：回声模型、OpenAI 兼容模型、Anthropic 模型、策略、设置、引导、事件、诊断、会话（磁盘 / 内存）、文件工具、对话循环、终端
- 模型驱动的工具调用：模型决定调用、循环执行、结果回传、继续生成
- 首个公共契约 `chat-model`：两个真实实现跑同一套一致性断言，换装内核零改动
- 第二个公共契约 `session`：磁盘 JSONL 与临时内存两种实现，支持 `XATION_RESUME` 续接
- 第三个公共契约 `tool`：文件工具与只读命令工具两种实现，跑同一套一致性断言
- 第四个公共契约 `channel`：终端管道模式与 JSON-lines 无界面通道两种实现
- 首次运行引导：`intro` 插件通过 `settings` 保存 API 地址与密钥，真模型插件按需读取，无需环境变量
- 事件与诊断：循环广播工具生命周期事件，诊断插件订阅并记录，`/events` 可查
- `lint:generic` 升级：能力图之外，新增未使用泛型、空成员、按插件名特判三条规则，并各有注入测试
- 终端界面：`/tui` 无参打印当前视图，`/tui fullscreen` / `/tui classic` 切换；全屏带固定底部输入框、半屏翻页、Ctrl+Home/End、未读提示、Ctrl+L 重绘；普通视图输入行按终端宽度截断，不再换行
- 终端外观：消息之间留空行、`Working… (1m 3s · 286 tok)` 状态行、`Worked for 3m 4s, took 3465 tok.` 总结行；Claude 风格左侧横幅与底部提示栏；Working 用主题色，Worked 深灰
- 状态栏：按“上下文 → 思考强度 → token → 模型”装箱，窄屏从右往左丢项；点模式循环权限模式，点模型打开设置页
- 真实用量：chat-model 契约新增 usage 块与可选 effort；OpenAI 兼容与 Anthropic 两个实现都回报输入 / 输出 token 与上下文窗口，loop 累计会话用量
- 交互：`Shift+Tab` 循环四模式；`/settings` 界面内设置页（↑↓ / Enter / Esc），改完立即写回 `tui.json` 并生效；`/effort` 设置思考强度
- 首次进入：整屏向导（选提供商 → 填地址/密钥/模型 → 发最小请求测试连接），成功后才算配置完成；`/setup` 可重走
- 扩展面：内置子代理工具、技能按需加载（`SKILL.md`）、markdown 自定义命令（`$ARGUMENTS`）、项目约定 `XATION.md`、文件检查点与 `/undo`、四类 hooks、规则化权限（`permissions.json` + `/permissions`）、git worktree 工具
- 界面配置：响铃开关、自定义主题文件（十六进制或 ANSI 色）、Ctrl 键位映射
- 上下文：超长时自动丢弃较早消息（保留 user 边界）；可选自动记忆，把每轮摘要写入 `memory.md` 并在下次注入
- 输入历史：持久到 `~/.xation/history.jsonl`，启动时载入，`/history [关键词]` 搜索
- 目录信任：首次在目录启动时整屏确认，记住到 `~/.xation/trust.json`；计划文件支持 `/outline list|show|save|delete`
- 转录浏览：`/transcript` 或 `Ctrl+O` 打开全屏转录，可滚动与翻页
- 成本：累计真实输入/输出 token，按 `XATION_PRICE_INPUT` / `XATION_PRICE_OUTPUT`（或设置文件 `model.priceInput` / `model.priceOutput`）估算，`/cost` 查看
- 工具契约改为可等待结果；MCP stdio 客户端接上外部服务器，工具以 `mcp__服务器__工具` 暴露
- LSP：按扩展名接语言服务器，提供诊断、跳转定义、悬停三个工具
- 插件市场：本地目录与 git 安装、列表、删除，安装必须显式 `--trust`，来源记录到信任文件
- 后台任务：独立 `job-runner` 插件，支持启动、列表、日志、停止进程
- 界面：助手消息 Markdown 渲染、OSC 8 可点击链接、工具卡片默认折叠、Ctrl+E 展开
- 思考流：chat-model 契约新增 thinking 块；OpenAI 兼容与 Anthropic 都回报，终端显示为可展开卡片
- 卡片焦点：Ctrl+J/K 在工具/思考卡片间移动，Enter 只展开当前卡片，Ctrl+E 全部展开
- 卡片鼠标展开：直接点击工具/思考卡片即可展开收起；折叠提示改为“点击或 Ctrl+E 展开”，不再只写 Enter
- 滚动：全屏对话支持鼠标滚轮；PgUp/PgDn 与 Ctrl+Home/End 保留，底部快捷键提示同步显示
- 全屏滚动：离开底部时输入框上方出现“回到底部”按钮，带新内容计数，点击回到底部
- 命令结果：改为系统消息显示，不再伪装成工具卡片；`/help` 多行列出全部命令
- 命令补全：输入 `/` 弹出候选，`Tab` 补全，有效命令在输入框里用强调色显示
- 引导：连接测试成功后直接进入界面，不再在输入框上方留“连接成功 · ok”
- 界面：移除输入框上方的临时提示行；错误、确认和命令结果统一作为普通系统消息，模式切换静默
- 新对话：顶部显示 `Shift+Tab` / `Tab` / `Ctrl+E` 按键提示
- TUI kit：新增标准选择列表 `> A` / `  B`，↑↓ 移动、Enter 选择、鼠标可点；鼠标悬停不改变键盘选中项
- `/settings` 与 `/config` 都打开设置页；设置列表、Tab 命令候选、`/setup` 的信任/提供商/失败页统一使用选择列表
- 命令候选改为滚动列表：匹配项不再截断到 6 条，选中项移动时窗口自动滚动
- 会话管理：`/sessions` 打开可滚动的会话选择列表，`/resume <id|latest>` 直接恢复；恢复后当前视图被会话记录替换
- 维护命令：`/init` 生成 `XATION.md`，`/clear` 开新会话，`/compact` 让模型总结较早对话，`/doctor` 体检并给出下一步
- 会话回顾：`/recap` 生成当前会话回顾；`/settings` 的“自动回顾”默认开启，恢复会话时自动生成
- 自动压缩：`/autocompact off|80%|120000` 统一走 token 口径；优先真实用量，缺失时按消息估算；百分比模式要求模型报告上下文窗口；触发后生成模型摘要，摘要失败才降级为丢弃并说明
- 模型提问：新增内置 `ask` 工具，选项列表后带自由输入行；用户可以用 ↑↓、←→、Enter 或鼠标回答，不再在聊天输入框里输入回答
- 设置页：响铃、审批器及审批器端点；主题、外观、提示符和自定义文案从界面编辑中移除，改在 `~/.xation/tui.json`；true/false 用 ←→ 或 Enter 切换
- 模型配置：新增 `/provider` 选择提供商，`/connect` 用内联输入框填写地址、密钥、模型并测试；不再需要把配置输入到聊天框
- 后台任务：状态在进程与输出流都关闭后才变为结束，避免 Windows 上锁住工作目录
- 模式颜色：按 Pi 调色板，manual 灰、plan 青绿、acceptEdits 紫、auto 橙；主题文件可单独覆盖这四个色
- 布局：内容从顶部向下排列，不再贴底；工具/思考步骤与最终回答按时间顺序分段，过程始终在最终回答之前
- 修复：空的结束事件不再生成空白助手/思考消息
- Markdown：表格按列对齐，diff 代码块按增删着色
- 代码块语法高亮：常见语言的类型脚本/JS/JSON/Go/Python/Shell
- 链接鼠标热区：点击 Markdown 链接用系统浏览器打开，非 http/https 拒绝
- LSP：新增引用查找与重命名，重命名只应用工作目录内的 WorkspaceEdit
- MCP：HTTP/SSE 传输、会话 ID、静态 Bearer 头
- 沙箱：命令工具在 macOS 用 sandbox-exec，Linux 用 bwrap；preferred 降级、require 拒绝
- 自动审批器：auto 模式把工具调用交给当前模型、通用端点或明确放行/询问；审批器配置集成到 `/settings`，不再用 `/approver` 命令
- 引导页：删除内置厂商/地址/模型预设，改读用户自己的 `providers.json`，默认只有自定义
- 系统提示：默认以 Xation 为身份，自动带上工作目录、模型名与可用工具；支持 `system.md` 或 JSON 的 `prompt` 字段覆盖，保留 `{{cwd}}` / `{{model}}` / `{{tools}}` 占位符
- Claude Code 本地能力盘点与差距表：`docs/claude-code-feature-map.md`
- Claude Code 2.1.332 内置斜杠命令对照与取舍：`docs/claude-code-command-map.md`
- 界面标记统一用 `> - · /` 等通用字符，不再依赖特殊符号字体
- 终端插件配置：自带的 `tui.json` + `tui.schema.json`，可改主题、间距、横幅、提示符与状态文案；坏配置回退默认值并在界面说明；`/config` 查看
- 修复：内核启动摘要不再写入已被界面插件接管的终端，避免覆盖界面
- 修复：已有数据根缺插件或运行时时，启动只补缺失项，不再因为目录已存在而整段跳过
- 修复：OpenAI 兼容模型把工具调用转成线上格式（`tool_calls` / `tool_call_id`），不再因字段名不符被端点拒绝
- 修复：思考模式端点在工具调用后要求回传 `reasoning_content` 时自动补齐并重试一次
- 修复：发行目录的插件只保留清单与打包文件，不再混入 TypeScript 源码与测试
- 目录形态发行：`dist/xation`（内核 + 运行时 + 全部插件）；可交叉产出 Windows PE32+ 与 Linux ELF x64；macOS 自动 ad-hoc 签名
- 体检 15 段：类型、代码规则、能力图、异常规则、内核、契约、插件、故障注入、安全、换装、集成、端到端、发行目录、文档、守卫自测

### 已知限制

- 策略插件只有基础四模式；更细的按参数规则、审计日志待做
- Windows / Linux 的发行打包与签名未验证
- 插件面板只有一行状态摘要，没有可展开的详情视图
