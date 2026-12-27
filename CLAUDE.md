# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 必读

- `AGENTS.md`：架构铁律与协作准则，优先级高于本文件；改代码前先对照。
- `README.md`：用户可见能力、交互命令与运行参数。
- `docs/plugin-authoring.md`：插件最小形态与接线方式。
- `docs/deferred.md`：明确“现在不做、也不预留代码”的能力。

向项目负责人汇报时按 `AGENTS.md` §0.1：用功能名 + 架构名 + 行为，不拿参数名/类型名当主语；固定三段——这次多了什么能力 → 用户能感知到什么 → 有什么风险。

## 常用命令

Windows 用 `npm`（pnpm 在该文件系统建符号链接会失败）；macOS/Linux 用 `pnpm`。

### 安装与全量门禁

```bash
npm install          # Windows
pnpm install         # macOS / Linux

npm run selftest     # 25 阶段体检：离线、无 API key、确定性
npm run demo         # 离线演示：回声模型 + 管道模式，不联网
npm run typecheck    # tsc -p tsconfig.json --noEmit
```

`selftest` 会在临时 `XATION_HOME` / `XDG_RUNTIME_DIR` 下依次跑类型检查、三条 lint、内核测试、契约一致性、插件单测、故障与安全注入、真实进程冒烟、发行与文档检查、守卫自测。阶段清单以 `tools/selftest.ts` 为准；新增一类语义时要同步补阶段或断言。

### 单测与单项检查

```bash
npm test                                  # TUI + 全部插件单测（node --test）
node --test plugins/loop-basic/test/loop.test.ts
node --test --test-name-pattern '取消' plugins/loop-basic/test/loop.test.ts

node tools/test-contracts.ts              # 契约 testkit + conformance
node tools/lint-code.ts .                 # 禁 any / export * / console.* / @ts-ignore
node tools/lint-generic.ts .              # 能力图、伪通用、按插件名特判、假配置
node tools/lint-errors.ts .               # 空 catch、裸 Error、AbortSignal、超时
node tools/check-policy.ts                # 模式判断必须在策略插件

sh tools/go.sh -C kernel test ./...       # Go 内核测试
sh tools/go.sh -C kernel test -run TestPlanOrder ./...
```

### 构建与运行

```bash
# 内核
sh tools/go.sh -C kernel build -o /tmp/xation-kernel ./cmd/xation

# 开发态直接跑源码插件：Node 24 直接执行 .ts，无需打包
printf '你好\n' | /tmp/xation-kernel boot --runtime node --console channel-terminal plugins

# 只看装载顺序 / 插件清单
/tmp/xation-kernel plan plugins
/tmp/xation-kernel plugins plugins

# 把单个插件打成自包含 ESM（默认写入 ~/.xation/plugins）
node tools/build-plugin.mjs session-tree
node tools/build-plugin.mjs session-tree /tmp/xation-home

# 发行目录
sh tools/build-dist.sh        # 当前平台 → dist/xation
sh tools/build-dist-all.sh    # 当前平台 + Windows + Linux
```

`tools/smoke-*.sh` 都会自己编译内核并 spawn 真实插件进程，例如 `sh tools/smoke-integration.sh`、`sh tools/smoke-tool-mcp.sh`。内存传输不能替代管道模式。

## 架构大图

### 三层 + 组合根

- **内核**（`kernel/`，Go）：只做装载、依赖排序、拉起插件、握手、监督回滚、登记。`kernel/*.go` 被纯度测试约束：零领域词（`llm|prompt|session|openai|anthropic|chat|completion`）、只依赖标准库 + semver、正文 1200 行硬上限。
- **契约**（各插件自己的 `contracts/`）：`chat-model`、`session`、`tool`、`channel`、`ui`，每个使用它的插件都携带一份配套副本；同名副本内容必须一致。业务词汇只允许住在这里。
- **插件**（`plugins/`）：所有第一方插件源码都放在这里，各自独立进程，自带配套契约，只通过能力名和消息互相调用，代码零互相引用；默认发行组合由 `tools/default-plugins.json` 选出，其余实现按需安装。
- **组合根**：`kernel/cmd/xation/main.go` 决定 runtime、console 通道、插件目录与数据根；发行时 `tools/bundle-dist.mjs` 按 `tools/default-plugins.json` 枚举默认插件集。除此之外不应出现具体插件名。

### 进程与协议

1. 内核读 `<plugins>/*/manifest.json`，校验 `provides` / `requires` / `optionalRequires`，按 semver 做拓扑排序。能力同一时间只能有一个实现；`host` 是内核自带能力。
2. 内核为每个插件 spawn `runtime <manifest.main>`，设置 `XATION_CONTROL`；只有被 `--console` 选中的插件接管真实 stdin/stdout/stderr。
3. 插件经控制通道发 `hello`（名字、版本、能力、数据端点），内核核对清单后回 `welcome`（一次性令牌 + 各依赖的地址/令牌）。
4. 之后插件之间直接按绑定端点通信，宿主不在数据路径上。帧类型有 `request` / `response` / `stream` / `end` / `error` / `cancel` / `shutdown`。
5. `sdk/src/index.ts` 的 `serve()` 封装监听、握手、方法分派、流式与取消；调用方只写 `runtime.client('能力名')`。
6. 热重载复用监听地址与令牌（`XATION_LISTEN` / `XATION_TOKEN`），消费者下次调用时重连；单插件失败只标记自身，其他插件继续。

### 添加能力的路径

- 新模型、工具、通道、对话循环、会话后端：新建插件目录 + `manifest.json` + `index.ts`，**内核 diff 必须为空**。需要改内核判断，说明契约设计失败。
- 可选依赖用 `optionalRequires`：提供者存在就绑定并排序，缺失就跳过（例如 `session-router` 的可选存储后端、`tool-hub` 的可选工具来源）。
- 新增跨实现配套契约的前提是已有第二个真实实现；PR 必须回答“第二个实现 / 在哪 / 换装测试”。没有就继续写具体代码，或记进 `docs/deferred.md`。
- 同名能力必须使用同一份配套契约；形状或行为不同时改用独立能力名，并用独立命名的兼容层插件桥接。兼容层不得复用官方插件身份。
- 消费者不得按具体插件名分支；能力差异只能存在于实现内部。

### 代码落点

- 对话、工具调用、压缩、hooks、技能：`plugins/loop-basic/`
- 终端 UI、命令、面板、配置：`plugins/channel-terminal/`，共享渲染/编辑器原语在 `tui/src/`；主题与插件组件见 `docs/terminal-themes.md`
- 插件 UI 贡献与主题聚合：`plugins/ui-hub/`（配套 `ui` 契约）；用量日历：`plugins/usage-calendar/`；后台任务：`plugins/job-runner/`
- 文件、命令、联网、MCP 工具：`plugins/tool-fs`、`plugins/tool-cmd`、`plugins/tool-web`、`plugins/tool-mcp`，由 `plugins/tool-hub` 聚合
- 策略与审批：`plugins/policy-basic/`
- 会话路由与存储：`plugins/session-router/` + `plugins/session-jsonl/`、`plugins/session-tree/`、`plugins/session-memory/`
- 真模型：`plugins/model-openai/`、`plugins/model-anthropic/`；离线演示：`plugins/model-echo/`
- 协议与插件 SDK：`sdk/src/`
- 质量门禁：`tools/`

## 插件形态与测试约定

- 一个插件 = `manifest.json` + 入口（源码为 `.ts`，发行版为打包后的 `.mjs`）。入口只负责 `serve()` 接线；逻辑放独立文件，便于直接用 `node --test` 测。
- 插件单测放在 `<plugin>/test/*.test.ts`，用 `node:test` + `node:assert/strict`。
- 实现跨实现契约的插件还要在 `test/conformance.test.ts` 里复用本插件 `contracts/<name>/testkit.ts` 的断言；换装时上层零改动。
- 相对导入带 `.ts` 后缀（`allowImportingTsExtensions` + `verbatimModuleSyntax`），只用 ESM。

## 运行数据与发行

- 数据根默认 `~/.xation`，`XATION_HOME` 可覆盖；内核可执行文件旁的 `.xation/` 只是首次运行模板，只补缺失项，不覆盖用户数据。
- 开发冒烟常用变量：`XATION_WORKSPACE`、`XATION_SESSION_DIR`、`XATION_RESUME`。`XATION_CONTROL` / `XATION_LISTEN` / `XATION_TOKEN` 由内核或 SDK 管理，不要手工设置。
- 发行目录：`dist/xation/<xation|.exe>` + `.xation/{runtime,version,plugins}`。插件在发行版里是 `index.mjs`，不含源码、测试或 `tsconfig`。
- `dist/`、`node_modules/`、`.env`、会话记录、`.toolchain*`、`.cache/` 不入库。

## 本机注意

- 需要 Node 24+ 与 Go 1.27+。Go 工具链在 `.toolchain`（Unix）或 `.toolchain-win`（Windows），`tools/go.sh` 会自动选择。
- Windows 上 `selftest` / `run-shell.mjs` 会自动找 Git Bash 的 `sh`。
- 若 `TMPDIR` 指向不支持执行的网络盘，Go 测试会报 `exec format error`：设 `GOTMPDIR` 到本地盘。
- 交付前跑 `npm run selftest` 并贴最后几行；不许改守卫、删断言或加豁免来变绿。内核改动与插件改动分开提交，行为变化更新 `CHANGELOG.md`。
