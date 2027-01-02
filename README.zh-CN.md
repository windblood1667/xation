<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/terminal-concepts/xation-lettering/Xation-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/terminal-concepts/xation-lettering/Xation-light.svg">
  <img alt="Xation" src="docs/terminal-concepts/xation-lettering/Xation-light.svg" width="280">
</picture>

<p><strong>你的 Agent，你做主。</strong><br>
一个"一切皆插件"的 Agent Harness，由极简 Go 微内核驱动。</p>

<p>
  <a href="https://github.com/windblood1667/xation/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/windblood1667/xation/ci.yml?branch=main&label=CI&color=5054D8&labelColor=212134"></a>
  <a href="https://github.com/windblood1667/xation/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/windblood1667/xation?label=release&color=5054D8&labelColor=212134"></a>
  <a href="https://github.com/windblood1667/xation/actions/workflows/nightly.yml"><img alt="Nightly" src="https://img.shields.io/github/actions/workflow/status/windblood1667/xation/nightly.yml?label=nightly&color=7175FF&labelColor=212134"></a>
  <a href="LICENSE"><img alt="License: MITNC-1.1" src="https://img.shields.io/badge/license-MITNC--1.1-5054D8?labelColor=212134"></a>
  <a href="#跑起来"><img alt="Node.js >= 24" src="https://img.shields.io/badge/node-%3E%3D24-212134?logo=node.js&logoColor=7175FF"></a>
  <a href="#跑起来"><img alt="Go >= 1.27" src="https://img.shields.io/badge/go-%3E%3D1.27-212134?logo=go&logoColor=7175FF"></a>
</p>

<p>
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

<p>
  <a href="#跑起来">快速开始</a> ·
  <a href="#交互命令">交互命令</a> ·
  <a href="#扩展">扩展</a> ·
  <a href="#用真模型">模型</a> ·
  <a href="#打包">打包</a> ·
  <a href="docs/plugin-authoring.zh-CN.md">编写插件</a> ·
  <a href="LICENSE">许可证</a>
</p>

</div>

---

内核是一个原生程序（Go），只做五件事：**装载、依赖排序、拉起与握手、监督、登记**。模型、终端、对话循环、工具、会话、权限——全部是插件，各自跑在独立进程里；依赖直接指向经过验证的插件名与语义化版本范围（内核只提供只读 `host` 服务），多实现通过门面插件（`model-router`、`tool-hub`、`session-router`、`command-hub`）开放聚合，宿主不在数据路径上。

## 现状

- 微内核（Go）+ 插件 SDK（TypeScript）
- 默认插件：对话循环、开放式模型路由（`model-router`）、工具聚合、文件工具、命令工具、联网工具、MCP、会话路由、终端、策略、设置、引导、诊断、后台任务等（发行组合默认 OpenAI 兼容模型；Anthropic、回声模型、树形会话、用量日历等可选或通过全家桶预设同时启用）
- 端到端可用：输入一句话，回答流式逐字出现
- 模型后端插件：`plugins/model-openai`（OpenAI 兼容流式）、`plugins/model-anthropic`（Anthropic）与 `plugins/model-echo`（离线回声），通过 `plugins/model-router` 开放式主动登记并支持多协议共存切换
- 体检 26 段，全绿

## 跑起来

需要 Node 24+ 和 Go 1.27+（macOS/Linux 的 Go 放 `.toolchain`，Windows 放 `.toolchain-win`；若系统为 Go 1.24+，`tools/go.sh` 会保留默认校验库并自动下载校验 Go 1.27 工具链）。

```bash
pnpm install      # macOS / Linux
npm install       # Windows（pnpm 在该文件系统上建符号链接会失败）

pnpm demo         # 离线，回声模型；不联网不花钱
pnpm selftest     # 26 段体检
```

Windows 上用 `npm run demo` / `npm run selftest`；`selftest` 会自动找到 Git Bash 的 `sh`，不需要手动改 PATH。

`pnpm demo` 做的就是你看到的这件事：

```
$ printf '你好\n' | xation boot --runtime node --console channel-terminal plugins
✓ model-echo@0.0.1（active）
✓ loop-basic@0.0.1（active）
✓ channel-terminal@0.0.1（active）
> 你说的是：你好。
已全部退出
```

## 交互命令

- 全屏消息区和转录页支持鼠标左键拖选，无需按 Fn。选中文字后按 `Ctrl+C` 复制，`Esc` 取消选区。`/settings` → “选中即复制”（Copy on select）默认关闭，开启后松开鼠标即复制。无选区时 `Ctrl+C` 和 `Esc` 保持原有行为。

- `/goal <目标>` —— 立即执行，并在每轮结束后单独调用当前模型检查结果。未达成且有可行下一步时自动继续，不设固定轮数；判断会额外消耗模型用量。遇到需用户决策、判断失败或超时时暂停。仍遵守原有审批规则。
- `/goal` 查看目标、已判断轮数和最近理由，`/goal resume` 继续，`/goal clear` 停止并清除。按 Esc 中断后保留目标。目标保存在数据根的 `goals/`，按工作区和会话隔离，恢复旧会话不会自动开跑。

- `/ls [目录]`、`/read <文件>`、`/write <文件> <内容>`、`/undo [文件]` —— 文件工具；写入前自动留检查点，`/undo` 回退最近一次（或指定文件）的写入
- `/copy [list | <编号> [文件]]` —— 复制上一条回答；交互模式下直接 `/copy` 会列出完整回答、代码块和引用供选择；`/copy list` 列出片段与编号，`/copy <编号>` 复制片段，`/copy <编号> <文件>` 把片段写入文件
- `/export [路径] [--force]` —— 导出当前会话为文本；交互模式下直接 `/export` 可选择保存到文件或复制到剪贴板；默认写到数据根 `exports/` 的时间戳文件且不覆盖；显式路径已存在时拒绝，只有加 `--force` 才覆盖
- `/diff [--stat]` —— 显示当前工作区的 `git status --short`、`git diff --stat` 和完整 patch；`--stat` 只看统计；非 git 目录会给出提示
- `/skills [show <名字> | enable <名字> | disable <名字>]` —— 列出技能及启用状态、查看正文、启用或禁用；禁用的技能不会出现在模型工具中
- `/hooks [show <编号> | enable <编号> | disable <编号>]` —— 列出 hooks、查看规则、启用或禁用；禁用的规则不会执行
- `/tasks` —— 等价于 `/job list`，查看后台任务
- `/attach <图片路径|clipboard>`、`/detach [序号|all]` —— 为下一条消息附加或移除图片；支持 PNG、JPEG、WebP、GIF，一次最多 4 张、每张最多 5MB
- `/rewind` —— 选一条用户消息作为回退点；可选“对话 + 文件 / 只回退对话 / 只回退文件 / 对话 + 文件并总结被放弃部分”。总结走压缩摘要，不是 `/recap`
- `/history [关键词]` —— 最近输入历史；带关键词时做包含匹配
- `/plan [任务]`、`/plan show|approve|resume|list|done|delete` —— 计划全流程；计划模式中的回答自动保存，批准后转为可修改执行，未完成计划可在重启后继续
- `/outline [list|show|save|delete]` —— 计划文件；`save` 不写正文时保存上一轮回答
- 助手消息按 Markdown 渲染：标题、列表、粗体、行内代码、代码块、表格；代码块按常见语言给关键字/字符串/注释/数字上色，diff 代码块按增删着色，链接是 OSC 8 可点击链接，也可以用鼠标点开（只允许 http/https）。
- 工具调用显示为卡片，默认折叠成一行（工具名 + 行数）；点击卡片或 `Ctrl+E` 展开/收起，`Ctrl+J/K` 可移动焦点后按 `Enter` 切换单张。
- 思考流单独显示为“思考”卡片，同样支持鼠标点击、`Ctrl+E` 与焦点展开；两个真模型实现分别解析 OpenAI 的 reasoning_content 与 Anthropic 的 thinking_delta。
- 全屏视图支持鼠标滚轮滚动，也可用 `PgUp` / `PgDn` 翻页、`Ctrl+Home` / `Ctrl+End` 到顶/底；转录视图用 ↑↓ 或滚轮滚动。
- 鼠标悬停会高亮日历日期、列表项、标签、卡片和底部返回/关闭提示；点击提示行即可返回上一层，不用强制按 Esc。
- `Esc` 与 `Ctrl+C` 共用取消语义：先关闭当前弹窗或返回上一层；没有弹窗时会中断正在运行的 Agent。输入框有草稿时清空草稿，空输入下 `Ctrl+C` 退出。
- `/trust` / `/trust add` —— 查看当前目录是否已信任；`/trust add` 信任当前目录，项目 MCP 配置要再 `/cd .` 才会加载
- `/transcript` 或 `Ctrl+O` —— 全屏浏览完整转录；↑↓ 滚动、PgUp/PgDn 翻页、再按一次返回
- `/cost` —— 本次进程累计输入/输出 token 与按单价估算的成本
- `/usage` —— 打开按天聚合的用量日历，查看每天用量色块与当天明细（需要 `usage-calendar` 插件，交互终端可用）
- `/context` —— 打开上下文明细面板：窗口、已用、剩余、自动压缩阈值；模型未回报真实用量时明确标注“按消息估算”
- `/init` —— 扫描项目并生成 `XATION.md`；已存在时不覆盖
- `/cd [目录]` —— 切换工作区，会话不变；工具、策略、后台任务、循环和终端一起切换，LSP 与 MCP 连接按新目录重连；不带参数显示当前工作区。重启后回到启动目录
- `/clear` —— 开始新会话；装了多个存储后端时先问用哪种，旧会话保留在 `/sessions`
- `/compact` —— 手动压缩当前上下文。手动和自动压缩时显示“正在压缩上下文…”动画，完成或降级后短暂显示结果，不写入对话。生成摘要时按 Esc 或 Ctrl+C 可中断并保留原上下文；摘要失败时降级为丢弃较早消息并说明。
- `/recap` —— 让模型生成一段当前会话回顾，并持久化到 `~/.xation/recaps/`；恢复会话时显示已保存的回顾，不重复生成
- 自动回顾默认开启：一轮回答结束、用户 5 分钟没有发消息后，模型生成回顾并作为灰色系统消息保存；`XATION_RECAP_IDLE_MS` 可改等待时间，`/settings` 可关闭
- 回顾模型：`/settings` 的“回顾模型”可选 `current`（跟随当前模型）或 `endpoint`（任意 OpenAI 兼容端点，填地址、模型名、密钥）。本地端点可以把回顾成本降到零，不影响主模型
- `/doctor` —— 体检插件、模型、信任、hooks、MCP、会话目录和运行时
- 插件日志 —— 交互终端下内核与所有子进程（包括终端插件自身）的日志和崩溃堆栈写入 `~/.xation/logs/kernel.log`，不会盖住 `/tui classic` 或全屏界面；终端异常时屏幕只显示一行可读提示，排查启动或崩溃问题请查看该日志
- `/autocompact off|80%|120000` —— 设置自动压缩：关闭、按上下文百分比或按绝对 token 数
- `/mode <模式>` —— 交给策略插件；`manual` 写文件或执行命令前弹审批，可选允许本次或本会话允许相同调用
- `/plugins` —— 当前插件与状态（来自内核的只读 `host` 能力）
- `/status` —— 可切换“概览 / 插件 / MCP”标签的状态面板，←→/↑↓ 切换、Enter 刷新、Esc 关闭
- `/version` —— 内核与插件版本
- `/mcp` —— 打开状态面板的 MCP 标签，查看配置文件、服务器连接和警告
- `/mcp reload` —— 重新读取 MCP 配置文件并重连服务器，不重启应用
- `/events` —— 最近的工具生命周期事件（由诊断插件记录）
- `/agents`、`/agents cancel <编号|all>` —— 查看子代理任务和进度，并单独取消运行中的任务
- `/session` —— 当前会话 id、是否续接、已有多少条记录、用的哪种存储
- `/sessions` —— 列出保存的会话和存储类型，↑↓ 选择、Enter 恢复、鼠标可点；Esc 关闭
- `/storage` —— 查看可用的会话存储后端、默认后端和当前会话用的后端
- `/convert <jsonl|tree|memory> [会话 id]` —— 在存储格式之间转换会话；不带会话 id 时转当前会话；树转线性只保留当前分支
- `/resume [id|latest]` —— 直接恢复指定会话或最近一次会话；不带参数打开会话列表
- `/effort <auto|档位|off>` —— 思考强度；`auto` 交给模型默认强度且不发送 effort 参数；显式档位按当前模型声明的能力生成（OpenAI 兼容按模型区分：推理模型 `low/medium/high`，非推理模型无档位；Anthropic 另有 `xhigh/max`），`off` 关闭
- `/settings` —— 打开行为设置，分标签管理：主题、语言、响铃、选中即复制、发送回底、补全条数、弹窗行数、滚动条、自动回顾、回顾模型、审批器及其端点，以及插件注册的配置项；文本项用 ↑↓ 选中后直接输入，Enter 保存、Esc 取消；布尔/选项用 ←→ 切换；提示符、间距、横幅和状态行模板等直接编辑 `~/.xation/tui.json`
- `/permissions` —— 查看当前 `allow` / `ask` / `deny` 权限规则和配置警告
- `/model` 或 `/models` —— 搜索并切换模型。选中已保存的模型按 Enter 打开动作菜单，可选“使用 / 删除”；删除当前模型会将其停用并需要用 `/model` 重新选择，删除其他模型只移除该项及其提供商模型目录记录。按提供商进入后可刷新目录或输入新模型名确认添加。`/model 提供商/模型` 可快速定位，`/model protocol auto|chat-completions|responses` 设置协议。`/model --session <提供商/模型>`（或 `session`）仅本次会话切换且不保存，`/model --session off` 恢复；普通 `/model` 切换、新建/恢复/回退会话或重启时会清除会话级覆盖。
- `/provider [名称|add [名称]]` —— 选中已保存的提供商按 Enter 打开动作菜单，可选“编辑 / 删除”。编辑可改名或更换地址，并同步更新原连接及其模型、保留所选模型；更换地址后请重新输入密钥，名称和地址均与其他连接相同时不覆盖。删除前会警告，确认后连同旗下模型与已保存密钥一起删除；若包含当前模型则一并停用，需要用 `/model` 重新选择。新增请用 `add`。
- `/connect [名称]` —— 用 ↑↓ 或鼠标切换名称、API 地址和密钥三行，Enter 尝试拉取模型并预览，再按 Enter 保存，Esc 返回。目录为空、无效或请求失败仍可保存，之后在 `/model` 手动添加。
- `/setup` —— 重新打开引导。交互终端和 `/connect` 共用连接表单，首次添加后再选择模型。管道模式保留原有逐行输入方式。
- 拖选正文自动跳过树线；从树节点或树线起笔可带上树形结构。输入框、状态栏也支持单独拖选。临时提示不进入转录，恢复会话不再追加成功提示。
- 时间线的 Worked 是本轮输入和输出之和，状态栏是整个会话累计。旧记录没有用量明细时沿用原来的收尾计数。
- `/config` —— 打开设置页，和 `/settings` 相同
- `/tui` —— 打印当前视图；`/tui fullscreen` 或 `/tui classic` 切换（`default` 仍兼容）。`fullscreen` 使用备用屏幕和完整全屏布局，支持应用内滚动、鼠标悬停与点击；`classic` 保持原生终端体验：已完成的对话直接输出到主屏幕滚动区，终端自身的滚动、选择、复制粘贴照常可用，应用不接管鼠标；底部交互区仍保留状态栏、输入框、补全、询问框、转录以及 `/models`、`/config`、`/status` 等面板弹窗，无需切到全屏。全屏向上滚动后，输入框上方出现“回到底部”按钮（英文界面为 `Back to bottom`），点击即回到底部；新内容会显示在按钮上。
- `Shift+Tab` —— 按 `manual → acceptEdits → plan → auto` 循环权限模式；四种模式按 Pi 配色：manual 灰、plan 青绿、acceptEdits 紫、auto 橙
- `/help` —— 以系统消息列出全部命令；命令结果也是系统消息，不会显示成工具卡片
- 输入 `/` 会弹出命令候选：↑↓ 选择、Enter 选中、`Tab` 补全，也可以直接点击；输入框里的有效命令用强调色显示
- 模式切换（`Shift+Tab` 或 `/mode <模式>`）不再弹提示；错误、确认和命令结果统一作为普通系统消息，输入框上方没有临时提示行
- 新对话顶部显示按键提示：`Shift+Tab 循环模式`、`Tab 补全命令`、`Ctrl+E 展开过程`

## 状态栏

底部一行按优先级装箱，显示顺序为：**完整工作区路径 → 上下文百分比 → 思考强度 → 会话 token → 模型**，各项用 `·` 分隔（fullscreen 与 classic 相同）。窗口变窄时先丢模型，再丢 token，再丢强度；完整路径放不下时只省略路径，不挤掉思考强度，上下文最后保留。`ctx` 与 token 数正常使用品牌强调色；上下文达到自动压缩阈值或逼近 85% 上限时，整段 `ctx` 在品牌色内以随机速度加亮、变暗，不使用错误红，`/context` 占用条同步加亮。点模式循环权限模式，点模型打开已保存模型选择器。所有标记只用 `> · │ ! ✓ ✗` 这类常见字符，不依赖特殊字体。

界面采用统一的极浅底色层级：选中/悬停行、面板标题、卡片标题和状态栏共用一套底色带；`/usage` 日历每格只显示日号，底色四档表示用量，今天用高亮色，选中格底色更强。

## 真实用量与思考强度

- OpenAI 兼容插件支持 Chat Completions（`/chat/completions`）和 Responses（`/responses`）两种协议；默认自动选择，Chat Completions 明确返回不支持时会在首个数据块前回退到 Responses，也能用 `/model protocol responses` 或 `model.protocol` 固定协议。两条协议均使用空闲超时与首个数据块前的可重试机制（`429/5xx`）。请求 `include_usage` 或 Responses 的用量事件，读取输入 / 输出 token；上下文窗口默认 128000，可用 `XATION_CONTEXT_WINDOW` 覆盖。
- Anthropic 插件合并 `message_start` 与 `message_delta` 的用量；上下文窗口默认 200000，同样可用 `XATION_CONTEXT_WINDOW` 覆盖。同时自动合并连续 `tool_result`、默认开启 `ephemeral` prompt caching（遇到 400 自动回退）、默认输出上限提高到 `16384`，并使用空闲超时与首块前重试（含 `429/5xx/529`）。
- 模型路由（`model-router`）在未指定协议或选 `auto` 时优先选择声明 `auto` 的后端，并在 `提供商/模型` 前缀匹配已保存提供商或档案时支持跨档案转发（不劫持 OpenRouter 式的未知斜杠模型名）。
- `/effort`：显式档位由模型插件按当前模型通过 `describe().efforts` 声明，消费者把通用档位 `auto` 与声明档位一起提供选择。OpenAI 兼容按模型区分：`o1/o3/o4/gpt-5/codex` 等推理模型支持 `low/medium/high` 并映射为 `reasoning_effort`，`gpt-3/gpt-4/chatgpt-4` 系列不提供档位，未知兼容模型保留三档回退；Anthropic 旧 3.x 模型不提供档位，3.7/4.x 提供 `low/medium/high`，Opus 4.6 提供 `low/medium/high/xhigh/max`，分别映射为 thinking 预算（1024 / 2048 / 3072 / 4096 / 8192）。`auto` 表示交给模型默认强度，不发送 effort 参数；`off` 表示关闭。OpenAI 对不支持的 `xhigh/max` 忽略。
- 回声模型按字符估算输出 token，用来让离线演示也有状态栏数据。

## 扩展

- **结构化文件工具**：文件插件提供 `read`、`edit`、`write`、`list`、`glob`、`grep`、`rewind`、`worktree` 与 LSP 工具。`read` 支持 `offset` / `limit`（默认 200 行、上限 2000 行）分页与 `lineNumbers` 行号显示，超过 200KB 的文件会自动分页并提示下一页偏移量。修改已有文件时优先做精确局部替换；搜索不会沿符号链接跑出工作区。
- **联网工具**：独立插件提供 `web_fetch` 和 `web_search`，分别抓取网页并转成可读文本、搜索标题/链接/摘要；它们属于联网工具，受权限模式与审批约束。
- **图片输入**：`/attach <路径|clipboard>` 把图片附加到下一条消息；OpenAI 兼容模型会转换成 `image_url` 数据块，Anthropic 会转换成 base64 图片块。图片随用户消息写入会话记录，恢复会话后可继续发送给模型；格式按真实文件字节校验，不依赖扩展名。
- **子代理**：由独立插件 `tool-agent` 提供 `agent` 工具（经 `tool-hub` 聚合），把独立任务交给隔离子代理；子代理能使用工作区工具、不写主会话记录。传 `tasks` 可并行执行；角色定义放在 `~/.xation/agents/*.md` 或已信任工作区的 `.xation/agents/*.md`，可用 `tools` 限制工具、`maxSteps` 限制可选步数上限、`model` 指定模型（支持已保存的 `提供商/模型` 跨档案路由），调用时也可用 `model` 参数覆盖。默认不限步数，但连续 3 次整步工具失败且错误相同时会自动熔断。交互模式下子代理实时推送进度、继承主会话审批作用域并串行透传交互审批；非交互模式下需要审批的工具会被拒绝并说明原因；`/agents` 可查看任务并单独取消。
- **模型提问**：模型可以调用内置 `ask` 工具提供选项并等待用户回答；界面显示 `> 选项` 列表和 `_Write your answer here...` 输入行，↑↓ 选择、←→ 移动光标、Enter 提交、鼠标可点。配置和回答不再在主聊天输入框里输入。
- **技能**：在 `~/.xation/skills/<名字>/SKILL.md` 或项目内 `.xation/skills/<名字>/SKILL.md` 放说明，模型按需通过 `skill` 工具加载正文。
- **自定义命令**：在 `~/.xation/commands/*.md` 或项目内 `.xation/commands/*.md` 放 markdown；`$ARGUMENTS` 会被替换，未知斜杠命令会当作普通输入交给模型。
- **系统提示**：默认告诉模型它是 Xation 的终端助手，并带上当前工作目录、调用模型名和可用工具。可在 `~/.xation/system.md` 或项目内 `.xation/system.md` 改写，项目优先；支持 `{{cwd}}`、`{{model}}`、`{{tools}}` 占位符。`XATION_SYSTEM_FILE` 可指向别的文件，`.json` 文件读取 `prompt` 字段。删掉占位符就能让提示保持固定。
- **项目约定**：项目根目录的 `XATION.md` 会作为 system 消息进入模型，不写进会话记录；也可用 `XATION_MEMORY_FILE` 指定别的文件。
- **检查点**：每次写入前把旧内容存到 `~/.xation/checkpoints/`（每个文件保留最近 20 份），`/undo [文件]` 回退最近一次写入；`/rewind` 按消息时间点回退。`XATION_CHECKPOINTING=0` 可关闭，`XATION_CHECKPOINT_DIR` 可改位置。回退点之后新建且没有旧内容的文件没有检查点，不会被删除。
- **Hooks**：`~/.xation/hooks.json` 或项目内 `.xation/hooks.json`，支持 `UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`Stop`；退出码 2 表示阻止，其余输出会附到结果里。可用 `matcher` 正则过滤工具名。
- **权限规则**：`~/.xation/permissions.json` 或项目内 `.xation/permissions.json` 写 `allow` / `ask` / `deny` 数组，工具名支持 `*` 通配；`/permissions` 查看当前规则。规则优先于模式；`auto` 模式下 `ask` 规则同样自动放行，只有 `deny` 规则会阻止执行。
- **命令执行**：模型可以通过命令工具在工作目录执行 shell 命令或结构化命令，采用异步流式执行并把实时输出推到终端工具卡片；按 `Esc` / `Ctrl+C` 取消时会连同子进程树一起终止。需要确认时，交互终端显示工具、原因和参数，提供“允许本次 / 本会话允许相同调用 / 拒绝”；本会话授权只绑定相同命令参数、当前会话和当前工作区，不会放行其他命令。管道和无界面通道无法交互，默认拒绝需要确认的命令。
- **自动审批器**：Shift+Tab 的 auto 模式完全自动，不弹人工审批：审批器只会给出“放行”或“拒绝”两种结论，不再有“需要用户确认”这个中间状态；回答不明确或审批器出错时按拒绝处理。可在 `/settings` 切换 `current|endpoint|allow-all`；选 `endpoint` 后可直接编辑地址、模型和密钥。
- **沙箱**：命令工具默认 `XATION_SANDBOX=preferred`。macOS 用 `sandbox-exec`（只允许写工作目录、禁止联网），Linux 有 `bwrap` 时用只读根文件系统 + 可写工作目录 + 无网络；两者都没有时自动降级为直接执行。`XATION_SANDBOX=require` 会在没有沙箱时拒绝执行，`off` 明确关闭。Windows 目前没有内置沙箱，`require` 会拒绝。
- **MCP**：由独立插件 `tool-mcp` 提供，工具经 `tool-hub` 聚合。默认检测 `~/.xation/mcp.json`、`<工作区>/mcp.json`、`<工作区>/.xation/mcp.json`，后读到的同名服务器覆盖前面的；项目文件只在目录已信任时加载。`/settings` 的“MCP 配置检测”可以用逗号分隔的路径替换默认列表，支持 `~` 和相对工作区的路径；`XATION_MCP_FILE` 单文件覆盖、`XATION_MCP_FILES` 列表覆盖仍可用。改完重启或 `/cd` 生效。每个文件仍是 `{ "servers": { "名字": { "command": "命令", "args": [], "env": {} } } }`；HTTP 服务器改用 `{ "url": "https://...", "headers": { "Authorization": "Bearer ..." } }`。支持 stdio、HTTP JSON 与 SSE 响应；完整 OAuth 授权流程未自动化，用静态 Bearer 头。
- **后台任务**：`/job start <命令>` 启动进程，`/job list` 查看，`/job logs <id>` 看输出，`/job stop <id>` 停止；由独立插件监督，内核职责不变。
- **插件市场**：`/market list`、`/market install <目录或 git 地址> --trust`、`/market reload <名字>`、`/market remove <名字> --trust [--force]`；安装和删除会先尝试热装载/热卸载，不重启应用，信任来源记录到 `~/.xation/plugin-trust.json`。卸载仍有消费者的插件会显示依赖和危险警告，需要连按 3 次 Enter 确认；管道模式必须显式加 `--force`。
- **LSP**：`~/.xation/lsp.json` 写 `{ "servers": { "名字": { "command": "命令", "args": [], "extensions": [".ts"] } } }`；提供诊断、跳转定义、悬停、引用、重命名五个工具；重命名只应用工作目录内的编辑。
- **自动压缩**：只有一条 token 路径。`/autocompact 80%` 按模型报告的上下文窗口百分比触发，`/autocompact 120000` 按绝对 token 数触发，`/autocompact off` 关闭。优先使用模型回报的真实输入 token；模型没有回报时，用当前消息估算 token。百分比模式要求模型插件报告上下文窗口；没有报告时命令会拒绝设置并提示改用 token 数。保留最近 `XATION_COMPACT_KEEP` 条（默认 12）。触发后让模型把较早消息总结成摘要，放在保留消息之前；摘要失败才降级为丢弃，并在界面说明。`/compact` 可手动触发同一套摘要。
- **自动记忆**：`XATION_AUTO_MEMORY=1` 时，每轮把用户请求与回答摘要追加到 `~/.xation/memory.md`，下次作为上下文注入；默认关闭。
- 完整的 Claude Code 本地能力盘点与差距见 [docs/claude-code-feature-map.md](docs/claude-code-feature-map.md)。

## 界面配置

终端插件自带一份配置：`plugins/channel-terminal/tui.json`，旁边有 `tui.schema.json` 供编辑器校验。它是插件自己的文件，不经过内核，也不是共享工具包；直接改、删掉回默认值都行。

```json
{
  "theme": "margin-dark",
  "language": "en",
  "spacing": "comfortable",
  "banner": "on",
  "prompt": "> ",
  "workingFormat": "Working… ({time} · {tokens} tok)",
  "workedFormat": "Worked for {duration}, took {tokens} tok.",
  "panelHeight": 8,
  "scrollbar": "overflow",
  "notify": "off",
  "copyOnSelect": "off",
  "scrollOnSend": "on",
  "themeFile": "",
  "bindings": {}
}
```

- `theme`：主题名。默认从插件自带的 `themes/` 和 `~/.xation/themes/` 查找同名 JSON；`/settings` 会列出当前可用主题。自带主题有 `margin`、`margin-dark`（默认）、`margin-light`、`top-input`、`right-input`、`workspace`。
- `language`：`en` / `zh-CN`，用于终端主页、时间线、命令说明、命令结果、系统消息、设置/会话/回退/存储/市场/诊断面板、首次引导和用量日历；工具、模型与会话存储插件内部的机器结果和错误仍沿用各自输出。
- `spacing`：`comfortable` 消息之间空一行 / `compact` 紧排
- `banner`：空会话是否显示启动横幅
- `prompt`：输入行提示符
- `workingFormat` / `workedFormat`：回答中与一轮结束后的文案模板
- `suggestionWidth`：命令补全描述的最大列数，默认 36（可选写入）；调小可以避免把输入行挤掉
- `suggestionLimit`：命令补全最多同时显示几条，默认 8（可选写入）；也可以在 `/config` 的“补全条数”里改
- `panelHeight`：输入框上方弹窗的固定行数，默认 8；内容不足补空行，超出则滚动
- `scrollbar`：滚动条策略：`always` 永久、`overflow` 内容超出、`scrolling` 滚动中及后 5 秒、`hidden` 隐藏；滚动条支持悬停高亮、点击轨道定位和拖动滑块，正文与弹窗内容都可操作
- `notify`：一轮结束是否响铃
- `copyOnSelect`：拖选文字松开鼠标后是否自动复制，默认 `off`
- `scrollOnSend`：发送新消息时是否自动回到底部，默认 `on`；关掉后保留当前滚动位置。`fullscreen` 由视图滚回底部；`classic` 会请求终端跟随回到底部，并在打开弹窗、询问框、引导页或转录页时同样带回底部（终端支持 xterm 跟随模式时生效，不支持时忽略该控制序列）
- `themeFile`：显式主题 JSON 路径；非空时优先于按 `theme` 查找。主题文件可以同时包含 `colors` 与 `root` 布局，也可以只用 `palette` 引用另一份主题的配色。颜色支持 `#RRGGBB` 或 ANSI 代码；旧的颜色覆盖文件继续兼容。
- `bindings`：按键到动作或命令的映射，例如 `{ "ctrl-t": "/settings", "ctrl-x": "cancel", "ctrl-g": "interrupt" }`；直接编辑 `~/.xation/tui.json` 后重启生效。
  - 按键可写 `escape`（别名 `esc`）、`enter`、`backspace`、`delete`、方向键、`pageup` / `pagedown`、`home` / `end`、`ctrl-home` / `ctrl-end`、`shift-tab`、`tab`（等价 `ctrl-i`）以及 `ctrl-a`–`ctrl-z`（也接受 `Ctrl+X` 写法）。
  - 动作包括 `cancel`（上下文返回/取消，空闲时打断 Agent）、`interrupt`（只打断运行中的 Agent）、`none`（停用该键）、`quit`、`redraw`、`transcript`、`toggle-tools`、`next-card`、`previous-card`、`complete`、`cycle-mode`；其他字符串会作为输入命令提交，通常以 `/` 开头。
  - 未写入的键沿用默认值：`Esc` / `Ctrl+C` = `cancel`，`Ctrl+D` = `quit`，`Ctrl+L` = `redraw`，`Ctrl+O` = `transcript`，`Ctrl+E` = `toggle-tools`，`Ctrl+J/K` = 卡片焦点，`Tab` / `Ctrl+I` = 补全，`Shift+Tab` = 循环模式。

配置写错不会让界面起不来：对应的键回退默认值，并作为系统消息说明原因。会话与状态栏用量优先使用模型插件回报的真实 token；模型没有回报时按消息估算。

全屏终端最小可用高度为 10 行；弹窗打开时会自动压缩弹窗行数，为消息区保留至少 1 行。低于 10 行时界面提示放大窗口。

### 终端主题

Margin 本身是一份布局主题数据：`plugins/channel-terminal/themes/margin*.json`。用户可以把主题放进 `~/.xation/themes/<name>.json`，在 `tui.json` 里把 `theme` 改成 `<name>`。旧的 Margin 仍然保持原先的树节点、分支线、滚动和点击区域；主题引擎只负责把注册组件放到终端行列里。

布局节点包括 `column`、`row`、`split`、`component`、`line`。组件在代码里注册，主题只引用组件标识；组件自己处理点击和业务动作，主题里不写动作名或插件名。消息区支持 `direction: "reverse"`，输入区可以放在顶部或右侧。完整语法和组件注册方式见 [docs/terminal-themes.zh-CN.md](docs/terminal-themes.zh-CN.md)。

## 首次运行

首次启动如果没有可用配置，会先确认是否信任当前目录，再进入整屏引导：

0. 目录信任：第一次在某个目录启动会问“是否信任这个目录”，信任后记住；选“否”直接退出。
1. 选择提供商：预设来自你自己的 `~/.xation/providers.json`，程序不内置任何厂商和模型；没有这个文件时只有“自定义”，直接填地址、密钥、模型。
2. 填 API 地址、密钥、模型名；密钥显示为 `*`。
3. 自动发一条最小请求测试连接；成功才写入完成标记并进入主界面，失败会显示原因，Enter 重试、Esc 修改。

之后可以随时敲 `/setup` 重走；Esc 可跳过。

`providers.json` 格式：

```json
{
  "providers": [
    {
      "id": "work",
      "label": "公司端点",
      "baseUrl": "https://your-endpoint/v1",
      "model": "gpt-6.3-astra",
      "protocol": "responses"
    }
  ]
}
```

`protocol` 可选 `auto`、`chat-completions`、`responses`，省略时按 `auto` 处理。条目只影响引导页和 `/provider` 的候选连接；密钥仍然单独填写，确认连接测试成功后会保存为该提供商下的一套模型。

也可以用环境变量覆盖（`XATION_BASE_URL` / `XATION_API_KEY` / `XATION_MODEL` / `XATION_MODEL_PROTOCOL` / `XATION_CONTEXT_WINDOW`），设置文件作为兜底；这些变量存在时交互界面会明确提示连接已被固定，避免切换后看起来没有生效。

## 会话续接

会话默认写到 `~/.xation/sessions/<id>.jsonl`。交互模式里用 `/sessions` 打开可滚动的会话列表，或 `/resume <id|latest>` 直接恢复；恢复后当前视图会被该会话的记录替换。

启动时也可以带环境变量续接：

```bash
XATION_RESUME=latest /tmp/xation-kernel boot --runtime node --console channel-terminal plugins
```

默认组合是 `session-router` + `session-jsonl` + `session-tree`：路由插件提供稳定的会话能力，线性与树形两个后端都能直接使用，首次引导偏好里选择树形即可生效。索引在 `~/.xation/session-index.json`；设了 `XATION_SESSION_DIR` 时索引放在同一目录，`XATION_SESSION_INDEX` 可单独指定。不想落盘就安装 `session-memory` 并移走 `session-jsonl`。

### 会话存储后端（可选）

两个存储插件默认都会安装，也可以单独装：

- `session-jsonl` —— 线性 JSONL，默认回退。
- `session-tree` —— 树形，每条记录有父节点，当前叶子决定读回哪条分支。

```bash
node tools/build-plugin.mjs session-tree
```

首次引导的偏好里选定默认存储后直接生效；未设置偏好时首次创建会话前会询问用哪种存储（设了 `XATION_RESUME` 或 `XATION_SESSION_STORAGE` 时跳过）；`/storage` 查看可用后端和当前会话用的后端；`/convert <jsonl|tree> [会话 id]` 在两种格式之间转换。树转线性只保留当前分支；转换成功后原树文件会删除，其他分支不会再保留。

树形数据在 `~/.xation/sessions-tree/`，`XATION_SESSION_TREE_DIR` 可改。项目还没发布，不做旧数据迁移；索引缺失时会从后端列表自动补全。`/tree` 分支导航界面和分支摘要还没做，见 [docs/design-session-tree.md](docs/design-session-tree.md)。

## 用真模型

`model-router` 作为开放式模型路由门面，允许 `model-openai`、`model-anthropic`、`model-echo`（及第三方模型后端）同时安装、主动登记并按协议切换：

- 默认发行组合（`standard`）安装 `model-router` + `model-openai`。
- `anthropic` 预设安装 `model-router` + `model-anthropic`。
- `full` 全家桶预设同时安装 `model-router` + `model-openai` + `model-anthropic` + `model-echo` + `session-tree` + `usage-calendar`。
- `echo` 预设安装 `model-router` + `model-echo`，并预置离线 `settings.json`，免 API key 直接试玩。

构建并启动默认发行组合：

```bash
sh tools/build-dist.sh

XATION_BASE_URL=https://api.example.com/v1 \
XATION_API_KEY=sk-... \
XATION_MODEL=your-model \
dist/xation/xation
```

也可在连接表单的「协议」字段（左右键或空格循环）或 `/model protocol <协议>` 中切换已安装后端的协议；`XATION_MODEL_PROTOCOL` 可在启动时固定协议。

## 打包

```bash
sh tools/build-dist.sh                                                          # 当前平台标准版：dist/xation
XATION_PRESET=full sh tools/build-dist.sh                                       # 当前平台指定预设（standard/anthropic/full/echo）
XATION_PRESETS=all XATION_VERSION=0.1.0 XATION_ARCHIVE=1 sh tools/build-dist-all.sh  # 四平台 × 四套预设 + 可选插件包 + SHA256SUMS.txt
```

发行目录只有内核、`LICENSE` 和 `.xation/` 模板。首次运行会把模板里缺失的部分初始化到 `~/.xation/`（运行时、插件、配置、会话都在这里）；之后安装目录只用于启动。可用 `XATION_HOME` 指定别的数据根（便携模式）。复制文件夹即安装；用户数据在 `~/.xation`，卸载安装目录不会删除它。

`build-dist-all.sh` 支持 `linux-x64`、`windows-x64`、`darwin-arm64`、`darwin-x64` 四个平台（可用 `XATION_TARGETS` 指定子集），自动下载对应平台的 Node 运行时并交叉编译 `CGO_ENABLED=0` 内核。`XATION_ARCHIVE=1` 会额外在 `dist/archives/` 生成全部整合包、独立可选插件包 `xation-plugins-v<版本>.zip` 以及 `SHA256SUMS.txt`。

当前预览版二进制**未做正式代码签名**：

- **macOS**：构建时会自动做 ad-hoc 签名（`codesign -s -`）；下载解压后首次打开前执行 `xattr -dr com.apple.quarantine ./xation` 即可放行。
- **Windows**：若 SmartScreen 弹出提示，点击「更多信息 → 仍要运行」。
- 建议先用 `SHA256SUMS.txt` 校验压缩包哈希。

## 结构

```
kernel/             Go 内核：装载、排序、拉起、监督、登记
sdk/                插件 SDK：握手、分帧、流式、取消、一次性令牌
plugins/            所有第一方插件源码（发布时按 tools/default-plugins.json 选择默认组合并打包成自包含模块）
插件内 contracts/   每个插件自带的配套契约：消息形状、行为说明与一致性断言
docs/               设计文档、计划、插件写作指南
examples/           插件模板
```

## 规则

- [AGENTS.md](AGENTS.md) —— 协作与架构铁律，违反即不合入
- [docs/superpowers/specs/2026-12-07-xation-design.md](docs/superpowers/specs/2026-12-07-xation-design.md) —— 设计文档

## 信任模型

插件是独立进程，但以你的身份运行：没有安全沙箱，安装即授权。进程隔离保证的是故障隔离——一个插件崩了，宿主和其他插件不受影响。

## 许可证

[MITNC-1.1（MIT + No Capture）](LICENSE)，SPDX 标识 `LicenseRef-MITNC-1.1`。这里的 NC 指 No Capture，不是"禁止商用"：个人和公司都可以使用、修改、分发和销售；只有许可证第 2 节定义的、用公共知识训练模型后又封锁公共研究或只向少数人开放前沿模型的 AI 实验室被排除。它是源码可见许可证，不属于 OSI 定义的开源许可证。

官网字体 Maple Mono 另按 SIL OFL 1.1 授权，见 [site/Maple-LICENSE.txt](site/Maple-LICENSE.txt)。
