# plugagent — 「一切皆插件 + 内核只管生命周期」Agent 实施计划

> 目标目录：`F:/!Projects/Agent`（当前为空，全新项目）
> 运行时：TypeScript + Node 20+，pnpm workspaces 单仓
> MVP 范围（已确认）：CLI REPL 多轮对话 / OpenAI 兼容 + Anthropic 两个流式 provider / 文件读写工具 + 路径沙箱 / JSONL 会话持久化 + `--resume`
> 交付物：可 `npx` 运行的 v0.1.0 + `AGENTS.md` + 全绿 `selftest`

---

## 1. 核心设计决策（先锁死，避免返工）

### 1.1 内核的诚实定义

```
kernel = lifecycle + 通用契约注册表 + 通用组合机制 + 错误边界/追踪
```

不宣传"只扫目录、只调 activate"。生命周期部分刻意保持极薄（~250 行），把复杂度全部下沉到**通用机制**，这些机制与领域无关。

### 1.2 契约悖论的解法：内核持有"类型槽位"，领域持有"类型填充"

内核**不出现** `LLM` / `Tool` / `Prompt` / `Token` 任何字样，但提供两个空的可合并槽位：

```ts
// packages/kernel/src/types.ts
export interface Events {}      // 事件名 → payload 类型
export interface Contracts {}   // 契约名 → { version, impl }
```

契约包用 `declare module '@plugagent/kernel'` 填充这两个槽位。于是：

- 内核代码里 `ctx.consume('llm', '^1')` 不存在（内核不认识 `llm`）
- 插件代码里 `ctx.consume('llm', '^1')` **完全类型安全**，签名来自 `contracts-llm`
- 新增领域 = 新增契约包，**内核零 diff**（OCP 的机器可验证形式）

这是整个架构的地基。任何时刻只要内核里出现领域词，方案即失效——由 `lint-kernel` 自动拦截。

### 1.3 组合机制只有两个原语

| 原语 | 语义 |
|---|---|
| `ctx.on(event, handler, {priority})` | 中间件链。`handler(payload, hook)` 必须显式 `hook.next()` 才继续；可短路、可改写 `payload`、可 `hook.skip()` |
| `ctx.state.ns('name')` | 命名空间隔离的可变状态袋，写入被 trace 记录 |

Agent 循环 = `loop-default` 插件订阅自己声明的事件，自行串联。内核**不知道** `turn.start`、`llm.request` 这些名字存在。

### 1.4 句柄而非裸对象（预埋热重载）

`consume()` 返回 `Handle<T>`，`handle.get()` 每次校验 generation。插件 reload 后旧句柄抛 `StaleHandleError`，而不是静默拿到僵尸对象。M0 就实现，避免后期重写。

### 1.5 信任模型（写进 README，不装）

同进程插件 = 完全可信代码 = **无真沙箱**。不提供 worker 隔离，明确声明。故障隔离只做到：每个 `activate` / hook 调用 try-catch + 超时 + `AbortSignal`，单插件崩溃降级为 `failed` 状态而非内核崩溃。

---

## 2. 目录结构

```
Agent/
├── AGENTS.md                     # 见 §7（逐字落地）
├── README.md  LICENSE(MIT)  CHANGELOG.md
├── package.json                  # 根：scripts = selftest / build / dev / lint
├── pnpm-workspace.yaml
├── tsconfig.base.json            # strict + project references
├── packages/
│   ├── kernel/                   # @plugagent/kernel  ← LOC 硬预算 700（不含测试）
│   │   └── src/
│   │       ├── types.ts          # Plugin/Manifest/Handle/PluginContext/Events/Contracts + Disposable
│   │       ├── manifest.ts       # 手写校验器，零依赖
│   │       ├── registry.ts       # provide/consume/consumeAll + refcount + semver range
│   │       ├── lifecycle.ts      # 状态机 + 拓扑序 + 回滚
│   │       ├── bus.ts            # 中间件链 + priority + 短路
│   │       ├── context.ts        # PluginContext 工厂（唯一交给插件的东西）
│   │       ├── trace.ts          # 逐跳 span + dump()
│   │       ├── errors.ts         # PluginError/ContractError/StaleHandleError/TimeoutError
│   │       └── index.ts          # 公开 API（仅此文件可被外部 import）
│   ├── contracts/
│   │   ├── core/                 # 通用类型再导出 + testkit 基础
│   │   ├── llm/                  # @1：LlmProvider{stream,listModels} + conformance testkit
│   │   ├── tool/                 # @1：Tool{name,description,schema,invoke} + testkit
│   │   ├── session/              # @1：SessionStore{append,load,list} + testkit
│   │   └── transport/            # @1：Transport{send,receive} + testkit
│   ├── plugins/
│   │   ├── provider-openai/      # 流式 SSE /chat/completions
│   │   ├── provider-anthropic/   # 流式 Messages API
│   │   ├── provider-fake/        # 确定性假模型（selftest 专用，禁止联网）
│   │   ├── tool-fs/              # read/write/list + 路径沙箱（realpath 前缀校验）
│   │   ├── session-jsonl/        # 落盘 + --resume
│   │   ├── loop-default/         # 真正的 Agent 循环（作为插件）
│   │   ├── loop-plan-only/       # M3 换装证明用：不调工具的极简循环
│   │   └── transport-cli/        # readline REPL
│   └── testkit/                  # boot()/fakeLLM()/assertTrace()/isolate() 测试夹具
├── apps/cli/                     # 唯一组合根，<100 行：argv → kernel → load 插件集
└── tools/
    ├── lint-kernel/              # 内核纯度检查器（见 §6.2）
    └── scripts/selftest.ts       # 串联 6 个阶段
```

**依赖方向矩阵（由 selftest 强制）**

| 包 | 允许依赖 |
|---|---|
| `kernel` | 仅 `semver`（唯一运行时依赖，零依赖的极小库） |
| `contracts-*` | `kernel`（仅 types）、`contracts-core` |
| `plugins-*` | `kernel`（types）、所需 `contracts-*`；**禁止互相依赖** |
| `apps/cli` | `kernel` + 全部插件（组合根特权） |

---

## 3. 关键接口草案（实现时以此为准）

```ts
// kernel/src/types.ts
export interface Disposable { dispose(): void | Promise<void> }

export interface Manifest {
  name: string            // 反向域名或 kebab
  version: string
  main: string
  requires?: Record<string, string>    // 契约名 → semver range
  optional?: Record<string, string>
  config?: Record<string, unknown>     // 仅声明默认值，不解析 schema
}

export interface Plugin {
  readonly manifest: Manifest
  activate(ctx: PluginContext): void | Promise<void>
  deactivate?(): void | Promise<void>
}

export interface Handle<T> {
  readonly generation: number
  get(): T                                  // generation 不符 → StaleHandleError
  optional(): T | undefined
}

export interface HookContext {
  next(): Promise<void>                     // 只能调用一次，多次抛错
  skip(): void                              // 短路后续 handler
  signal: AbortSignal
  traceId: string
  log: Logger
}

export type Handler<P> = (payload: P, hook: HookContext) => void | Promise<void>
export type ContractName = keyof Contracts
export type EventName = keyof Events

export interface PluginContext {
  provide<K extends ContractName>(contract: K, impl: Contracts[K]['impl']): Disposable
  consume<K extends ContractName>(contract: K, range: string): Handle<Contracts[K]['impl']>
  consumeAll<K extends ContractName>(contract: K): Handle<Contracts[K]['impl'][]>   // tool 场景必需
  on<K extends EventName>(e: K, fn: Handler<Events[K]>, o?: { priority?: number; id?: string }): Disposable
  emit<K extends EventName>(e: K, payload: Events[K]): Promise<void>
  readonly state: StateBag
  readonly log: Logger
  readonly config: Readonly<Record<string, unknown>>
  readonly signal: AbortSignal
}

export interface Events {}
export interface Contracts {}
```

`provide` 的版本取自契约包常量（`Contracts[K]['version']`），plugin 无法谎报。

**生命周期状态机**

```
discovered → resolved → active → stopping → stopped
                 ↓          ↓
              failed ←──────┘   (failed 不阻塞其他插件，仅标记)
```
- `resolve`：校验 manifest → 检查 `requires` 契约是否已被更早的插件 provide → 建 DAG → 环检测
- `activate`：超时（默认 10s）+ try-catch；失败则**逆序回滚**已激活插件
- `deactivate`：逆拓扑序；先 dispose 该插件注册的全部 `Disposable`，再释放 refcount
- 提供者被停用时，持有其 `Handle` 的消费者收到 `onContractLost` 回调（总线事件，通用）

---

## 4. 里程碑（每步可验证、可提交、可打 tag）

### M0 脚手架 + AGENTS.md — 约 0.5 天
- [ ] `git init`，`.gitignore`（node_modules/dist/.env/*.jsonl）、`.gitattributes`（* text=auto eol=lf）
- [ ] pnpm workspace、`tsconfig.base.json`（strict、noUncheckedIndexedAccess、exactOptionalPropertyTypes、references）
- [ ] 逐字写入 `AGENTS.md`（§7 全文）、`README.md` 骨架、`LICENSE`（MIT）
- [ ] `tools/scripts/selftest.ts` 骨架（6 阶段占位，全部跑通空实现）
- **提交**：`chore: scaffold pnpm workspace and AGENTS.md` / **tag** `v0.0.1`

### M1 内核内核（不含任何领域） — 约 3 天
- [ ] `types.ts` / `errors.ts` / `manifest.ts` / `registry.ts` / `bus.ts` / `context.ts` / `trace.ts` / `lifecycle.ts` / `kernel.ts`
- [ ] `lint-kernel`：禁词扫描 + LOC 预算 + 依赖矩阵（§6.2）
- [ ] 单元测试（`node:test`）覆盖：
  - 拓扑序 & 环检测报错
  - `activate` 抛错 → 逆序回滚，内核状态一致
  - semver range 不满足 → `ContractError`
  - 多次 `hook.next()` → 抛错；`hook.skip()` 短路
  - priority 顺序稳定（同 priority 按注册序）
  - 提供者被停用后 `handle.get()` → `StaleHandleError`
  - 单个 hook 抛错不影响其他优先级链（降级 + 记录）
- [ ] 3 个假插件（`test/helpers/fake-*.ts`）跑通 `kernel.boot()`
- **提交**：`feat(kernel): generic contract registry` / `feat(kernel): middleware bus with trace` / `feat(kernel): lifecycle with rollback` / `test(kernel): invariants`
- **tag** `v0.0.2`。此时 `lint-kernel` 必须绿：内核零领域词。

### M2 契约 + 首个真插件 — 约 4 天
- [ ] `contracts-llm`：`LlmProvider.stream(req): AsyncIterable<Chunk>`，`Chunk = {type:'text'|'tool_call'|'usage'|'done', ...}`；每次 `chunk` 都要能响应 `signal` 中断；附 conformance testkit
- [ ] `contracts-tool` / `contracts-session` / `contracts-transport` + 各自 testkit
- [ ] `provider-fake`（确定性、零网络，先做它，后面全靠它做集成测试）
- [ ] `loop-default`：订阅 `turn.start`/`llm.stream`/`tool.call`/`turn.end`，把 provider 和 tools 串成循环；流式 token 边到边出
- [ ] `tool-fs`：`realpath` 前缀校验，越界抛错；写文件前 diff 摘要
- [ ] `transport-cli`：readline REPL，`Ctrl-C` 只中断当前轮（AbortSignal 逐层传播）
- **提交粒度**：内核零改动；每个插件一次 `feat(plugin-x): ...` 提交
- **tag** `v0.0.3`

### M3 换装证明（架构验收闸门） — 约 1 天
- [ ] 写 `loop-plan-only`（只做 planning，不调工具）
- [ ] CLI `--loop=loop-plan-only` 直接可跑，**`packages/kernel` diff 必须为空**
- [ ] 再验证一次：`--provider=fake|openai|anthropic` 三方互换，零内核 diff
- [ ] `git diff v0.0.3 packages/kernel` 为空 → 写进 `CHANGELOG.md` 作为架构证据
- **判据**：此处若有任何内核改动，停下来重构契约，不往上堆功能
- **tag** `v0.0.4`

### M4 MVP 发布就绪 — 约 2–3 天
- [ ] `provider-openai`（SSE 解析、tool_call 增量拼装、`usage`）
- [ ] `provider-anthropic`（Messages API 流式 + tool_use）
- [ ] `session-jsonl`：每 session 一个 `.jsonl`，`--resume [id]`、`plugagent sessions`
- [ ] CLI 子命令：`plugagent`（REPL）、`plugagent list`（插件与契约表）、`plugagent trace last`（上次请求经过的插件与改写记录）
- [ ] `plugins/template` + `pnpm create:plugin <name>` 脚手架脚本
- [ ] README：30 秒上手、插件作者指南、信任模型声明、契约版本策略
- [ ] `selftest` 6 阶段全绿（离线，无需 API key）
- **tag** `v0.1.0`（成品）

### M5 明确延后（不进 v0.1.0）
热重载 UI、MCP 插件、HTTP transport、向量记忆、权限确认插件、worker 沙箱。核心机制已预留（Handle generation、Bus 通用事件），无需返工。

---

## 5. `AGENTS.md` 全文（逐字写入仓库根目录）

```markdown
# AGENTS.md — plugagent 贡献与协作准则

本文件对所有人类协作者与 AI Agent 生效。违反本文件任一"铁律"的 PR 一律不合并。

## 0. 项目一句话

一切皆插件；内核只负责**插件生命周期 + 通用契约注册表 + 通用组合机制 + 错误边界/追踪**。
内核不认识 LLM、Tool、Prompt、Session —— 这些是契约包和插件的职责。

## 1. 架构铁律（最高优先级，由 `lint-kernel` 机器强制）

1. `packages/kernel/src/**` 不得出现领域词：`llm|tool|prompt|token|model|session|openai|anthropic|message|stream`（注释与类型名均算）。
2. 内核不得 import 任何 `contracts-*` 或 `plugins-*`。
3. 内核运行时依赖只能有 `semver`。新增依赖必须在本文件登记并说明理由。
4. `packages/kernel/src/**` 总行数（不含测试）≤ 700。触及预算时先减法，再加法。
5. 领域类型只能通过契约包的 `declare module '@plugagent/kernel'` 声明合并注入。
6. 插件之间禁止互相 import；共享能力必须提升为 `contracts-*`。
7. 新增 provider / tool / transport 时，`packages/kernel` 的 diff 必须为空。若有 diff，说明契约设计失败，先修契约。

## 2. SOLID 的落地含义（不是口号，逐条可检查）

- **SRP**：内核每个文件一个职责；单文件 ≤ 200 行。`lifecycle.ts` 不做注册，`registry.ts` 不做排序。
- **OCP**：新增能力 = 新增包 + 新增 manifest；对内核封闭、对扩展开放。以"内核 diff 为空"作为验收标准。
- **LSP**：任何 `contracts-llm@1` 实现必须通过 `contracts-llm/testkit` 的一致性测试。不同 provider 在 loop 中必须可无差别替换（含错误与取消语义）。契约包里 `testkit` 与类型同等重要，缺 testkit 的契约不予通过。
- **ISP**：每个契约包只暴露最小面（≤5 个成员）。`contracts-tool` 不得 import `contracts-llm`；消费者不得依赖自己不用成员。
- **DIP**：内核只依赖自己内部的抽象（`Handle`/`Disposable`/`Handler`），插件只依赖契约包抽象，谁都不依赖具体实现。组合根（`apps/cli`）是唯一允许出现具体插件名字的地方。

## 3. 编码规范

- TypeScript strict 全开（`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`）。
- 只用 ESM，`"type": "module"`，相对导入带 `.js` 后缀。
- 对外条目必须从 `src/index.ts` 显式导出；禁止 `export *` 跨包。
- 所有异步入口接受 `AbortSignal`；所有注册返回 `Disposable`，不允许"注册了就撤不掉"。
- 错误用 `errors.ts` 的具名类型，禁止抛裸 `Error('xxx failed')`；错误信息必须含插件名与契约名。
- 禁止 `any`；不确定用 `unknown` + 收窄。
- 中文注释解释"为什么"，代码本身表达"做什么"。

## 4. 每步验证（Definition of Done）

任何改动合入前：
1. `pnpm selftest` 全绿（6 阶段，见 §6）。
2. 新增/修改的契约必须带 testkit；新增插件必须在 `provider-fake` + 假时钟下可离线测试。
3. 涉及内核的改动，`git diff` 必须能在 3 分钟内读懂；读不懂就拆提交或拆文件。
4. 涉及行为的改动必须更新 `CHANGELOG.md`（Keep a Changelog 格式）。

## 5. Git 工作流

- 主干开发：`main` 始终可跑。里程碑用短分支 `feat/m1-kernel`，squash 合入。
- Conventional Commits：`feat|fix|refactor|test|docs|chore|perf(scope): 描述`。scope 用包名短写，如 `feat(kernel)`、`feat(provider-openai)`。
- **内核改动与插件改动必须分成不同提交**。这条既是评审便利，也是架构健康度信号：`git log packages/kernel` 越短越好。
- 里程碑打 annotated tag：`v0.0.1`…`v0.0.4`、成品 `v0.1.0`。
- 提交前钩子：`pnpm selftest`。禁止 `--no-verify`。
- 永不提交：`node_modules`、`dist`、`.env`、会话 `*.jsonl`、API key。

## 6. selftest 契约（不可删减阶段）

`pnpm selftest` 依次执行，任一失败即非零退出，**全程离线、无需 API key**：

1. `typecheck` — `tsc -b`
2. `lint:kernel` — 禁词 / LOC 预算 / 依赖矩阵 / 导出面
3. `test:unit` — 内核不变量
4. `test:contracts` — 每个契约 × 每个实现的 conformance testkit
5. `test:integration` — 启动完整内核 + 全插件集 + `provider-fake`，跑通多轮工具调用
6. `smoke:cli` — spawn 真实 CLI，管道喂脚本会话，断言输出、trace 与退出码

新增功能若无法被上述任一阶段覆盖，视为未完成。

## 7. 禁止事项

- ❌ 为了省事在内核里写 `if (isLLM(x))`
- ❌ 插件直接 `import` 另一个插件
- ❌ 用字符串魔法绕过 `Contracts` 类型槽位（`as any` 调 `consume`）
- ❌ 让 selftest 依赖网络或真实模型
- ❌ 修改已发布契约的语义（只能新增 `@2`，`@1` 保持）
- ❌ 在单次提交里混合"重构 + 新功能"
```

---

## 6. `selftest` 详细规格

`pnpm selftest` → `node --experimental-strip-types tools/scripts/selftest.ts`

| 阶段 | 命令 | 断言 |
|---|---|---|
| 1 typecheck | `tsc -b` | 0 error，含 `.d.ts` 生成 |
| 2 lint:kernel | `tools/lint-kernel` | 见 §6.2 |
| 3 test:unit | `node --test packages/kernel/**/*.test.ts` | 内核不变量（§M1 列表） |
| 4 test:contracts | `node --test packages/contracts/*/test/` | 每个实现过 testkit：取消、错误、空输入、并发 |
| 5 test:integration | `node --test tests/integration/` | 全插件集 + fake provider：单轮、多轮、工具调用、中途 abort、`--resume` 续接 |
| 6 smoke:cli | spawn `node apps/cli/dist/index.js` | stdin 喂脚本 → 断言 stdout 关键行 + `plugagent trace last` 输出 + exit 0 |

### 6.2 `lint-kernel` 规则（这是架构的自动化守卫）

1. **禁词**：`kernel/src/**` 全文（含注释/字符串）不得匹配 `/\b(llm|tool|prompt|token|model|session|openai|anthropic|message|stream)\b/i`；白名单仅 `AllowList` 数组，每项必须在 `AGENTS.md` 登记。
2. **LOC 预算**：`kernel/src` 非测试行数 ≤ 700，且单文件 ≤ 200。
3. **依赖矩阵**：解析各 `package.json` 的 `dependencies`，比对 §2 表格；`kernel` 只允许 `semver`。
4. **导出面**：`kernel` 只从 `src/index.ts` 导出；导出符号数 ≤ 25。
5. **循环依赖**：包级 DAG 无环。

失败输出需给出**修复建议**（例如"把 `ToolRegistry` 移到 `packages/contracts/tool`"），而非只报错。

---

## 7. 实施顺序与提交计划（细化）

| # | 提交 | 内容 |
|---|---|---|
| 1 | `chore: scaffold pnpm workspace and tooling` | M0 |
| 2 | `docs: add AGENTS.md architecture charter` | §5 全文 |
| 3 | `feat(kernel): manifest validation` | `manifest.ts` |
| 4 | `feat(kernel): contract registry with semver ranges` | `registry.ts` + tests |
| 5 | `feat(kernel): middleware bus with priorities and trace` | `bus.ts` `trace.ts` + tests |
| 6 | `feat(kernel): lifecycle state machine with rollback` | `lifecycle.ts` + tests |
| 7 | `feat(tools): kernel purity linter` | `tools/lint-kernel` |
| 8 | `feat(contracts): core and llm contract v1 with testkit` | |
| 9 | `feat(plugin): deterministic fake llm provider` | 先做，后续都靠它 |
| 10 | `feat(contracts): tool, session, transport v1` | |
| 11 | `feat(plugin): default agent loop` | |
| 12 | `feat(plugin): fs tools with path sandbox` | |
| 13 | `feat(plugin): cli transport` | |
| 14 | `feat(cli): repl entrypoint` | 首次端到端可跑 |
| 15 | `test: integration harness and first e2e` | |
| 16 | `feat(plugin): plan-only loop (swap proof)` | M3 闸门 |
| 17 | `feat(plugin): openai streaming provider` | |
| 18 | `feat(plugin): anthropic streaming provider` | |
| 19 | `feat(plugin): jsonl session store with resume` | |
| 20 | `feat(cli): list and trace subcommands` | |
| 21 | `feat: plugin scaffold and template` | |
| 22 | `docs: readme, plugin author guide, trust model` | |
| 23 | `chore: release v0.1.0` | tag |

---

## 8. 验收标准（v0.1.0 判据）

- [ ] `pnpm selftest` 6 阶段全绿，离线
- [ ] `plugagent` 可多轮对话，流式输出，`Ctrl-C` 只中断当前轮
- [ ] `--provider=openai|anthropic|fake` 三方互换，内核 diff 为空
- [ ] `--loop=loop-default|loop-plan-only` 互换，内核 diff 为空
- [ ] 工具越界写文件被拒（`../../etc/passwd` 类型用例有测试）
- [ ] `--resume` 能续接会话；`plugagent trace last` 能列出本次请求经过的插件与 payload 改写
- [ ] `lint-kernel` 绿：内核 ≤ 700 行、零领域词、仅依赖 `semver`
- [ ] `git log packages/kernel` ≤ 10 次提交；`v0.1.0` 有 annotated tag
- [ ] 新插件脚手架 5 分钟内能写出一个 hello-tool 并被加载

## 9. 风险与对策

| 风险 | 对策 |
|---|---|
| 契约定太早，后期返工 | `@1` 只保留 ≤4 个成员且必须流式原生支持（`AsyncIterable` + `AbortSignal`），其余留 `@2` |
| 内核膨胀（最常见死法） | LOC 预算 + 禁词双机器检查；每次想加 `if` 时先问"能不能变成事件" |
| 流式中途取消/报错语义混乱 | `next()` 单次调用契约 + 每 chunk 检查 `signal` + 「首 chunk 前失败可重试，之后只能降级」写进 testkit |
| 无沙箱被滥用 | README 明示信任模型；`tool-fs` 做 realpath 前缀校验；不承诺安全隔离 |
| 调试地狱（8 层插件栈） | `trace` 为内核一等公民：每次 emit 记录 `[plugin, duration, payloadDiff]`，`trace last` 可读 |
| 早期过度工程（热重载/沙箱/DI 注解） | M5 明确延后，M0 只留 `Handle.generation` 一个钩子 |

## 10. 开工前需要落地的 3 个环境前置

1. Node ≥ 20.11、pnpm ≥ 9（`node:test` + `--experimental-strip-types` 可用）
2. `git config user.name/email` 已设置，默认分支 `main`
3. 无网络环境也能跑 `selftest`（`provider-fake` 保证）

