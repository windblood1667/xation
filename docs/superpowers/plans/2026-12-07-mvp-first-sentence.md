# plugagent MVP 实施计划：让模型说出第一句话

> 状态：已归档历史计划（2026-12-07）。其中的 `packages/` 目录结构、阶段数等已被后续实现取代；当前以 `README.md`、`AGENTS.md`、`CLAUDE.md` 为准。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用真实架构（微内核 + 三个插件）跑通一次端到端对话：用户输入一句话，终端上逐字出现模型的回答。

**Architecture:** 内核只做装载、依赖排序、启停、登记；三个插件——模型、终端通道、对话循环——通过登记簿互相认识，运行期直接调用，内核不转发。本切片不含工具、会话、权限、引导、诊断。

**Tech Stack:** Node 24 LTS、TypeScript（严格模式，直接运行 `.ts`）、pnpm workspace、Node 内置测试器、`semver`（内核唯一运行时依赖）。

**Spec:** `docs/superpowers/specs/2026-12-07-plugagent-design.md`

## Global Constraints

- Node ≥ 24；ESM；`"type": "module"`；相对导入必须带 `.ts` 后缀。
- TypeScript 严格模式，开启 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`；禁止 `any`。
- 内核源码：正文（非空、去注释、去测试）≤ 400 行，单文件 ≤ 150 行。
- 内核源码禁止出现：`llm|tool|prompt|token|model|session|openai|anthropic|message|stream`（注释与字符串同样算）。
- 内核运行时依赖只允许 `semver`。
- 内核不得 import 任何插件包；插件之间不得在运行时代码上互相 import（类型引用允许）。
- 所有测试离线、不需要 API key；涉及网络的地方注入假的请求函数。
- 提交信息格式：`feat|fix|test|chore(scope): 描述`。
- 规划中未实现的能力一律不写进代码（不做预留钩子）。

## Review Focus

按最可能先咬人的顺序，每条都要有任务里的测试兜住：

1. **流式事件被网络切成两半**：一个 `data:` 事件跨两个数据块到达时，解析器不能吐出半截 JSON 或丢掉内容。由任务 7 覆盖。
2. **服务端返回错误或异常响应**：非 200、错误 JSON、连接中途关闭，必须变成"谁失败、失败什么、下一步怎么办"的一句话，不能是原始堆栈。由任务 7、10 覆盖。
3. **用户在回答中途按 Ctrl-C**：当前这一轮立即收尾，输出不以半句话悬空，进程不悬挂。由任务 9 覆盖。
4. **只配了一半的凭据**：有 key 没地址、有地址没模型名时，提示必须点名缺哪一项，而不是报网络错误。由任务 7、10 覆盖。
5. **空输入或只有空白**：不发请求、不产生空回答。由任务 9 覆盖。
6. **服务端不发结束标记就断开**：按正常结束处理，不无限等待。由任务 7 覆盖。

---

## 文件结构

```
Agent/
├── package.json                 根：scripts（selftest / typecheck / start / test）
├── pnpm-workspace.yaml
├── tsconfig.json                单一配置，noEmit，路径映射
├── .gitignore
├── tools/
│   ├── selftest.ts              5 个已实现阶段的串联
│   └── lint-kernel.ts           禁词 / 行数 / 依赖 / 导入
├── packages/
│   ├── kernel/
│   │   ├── package.json
│   │   ├── src/{index,types,errors,manifest,plan,registry,kernel}.ts
│   │   └── test/{manifest,plan,registry,kernel}.test.ts
│   ├── plugin-model-openai/
│   │   ├── package.json
│   │   ├── src/{index,sse,types}.ts
│   │   └── test/{sse,model}.test.ts
│   ├── plugin-channel-terminal/
│   │   ├── package.json
│   │   ├── src/index.ts
│   │   └── test/channel.test.ts
│   └── plugin-loop-basic/
│       ├── package.json
│       ├── src/index.ts
│       └── test/loop.test.ts
├── apps/cli/
│   ├── package.json
│   └── src/main.ts
└── tests/integration/first-sentence.test.ts
```

职责边界：内核不认识任何业务词；模型插件只管"把消息变成流"；通道插件只管"读一行、写一段"；循环插件只管"把两者串起来"；命令行只负责组装和转交参数。

---

## Task 1: 规则同步与脚手架

**Files:**
- Modify: `AGENTS.md`（§0、§1.6、§1.8、§5、§6、§7.1 的措辞与设计文档对齐）
- Create: `package.json`、`pnpm-workspace.yaml`、`tsconfig.json`、`.gitignore`、`tools/selftest.ts`
- Create: `packages/kernel/package.json`、`packages/kernel/src/index.ts`（占位导出）

**Interfaces:**
- Produces: 根脚本 `selftest`、`typecheck`、`test`、`start`；`@plugagent/kernel` 包可被解析。

- [ ] **Step 1: 修订 `AGENTS.md` 使其与设计文档一致**

四处必改：§0 的内核定义（只保留装载、排序、启停回滚、登记簿）；§1.6 改为"运行时代码禁止互相 import，类型可以；共享走自带 API 或公共契约"；§1.8 补一句"两个实现的判定不含测试替身"；§5 的发行版清单与 §6 的插件分级按设计文档 §9 更新；§7.1 标注"本计划只实现 5 个阶段，其余 10 个是发布门禁"。

- [ ] **Step 2: 建工作区骨架**

`pnpm-workspace.yaml` 列出 `packages/*`、`apps/*`。根 `package.json` 为 private，脚本：

```
"typecheck": "tsc -p tsconfig.json --noEmit",
"test": "node --test packages/*/test/*.test.ts tests/integration/*.test.ts",
"selftest": "node tools/selftest.ts",
"start": "node apps/cli/src/main.ts"
```

- [ ] **Step 3: tsconfig**

`module`/`moduleResolution` 用 `nodenext`，`target` 用 `ES2023`，`strict` 全开，`noEmit: true`，`allowImportingTsExtensions: true`，`verbatimModuleSyntax: true`，`types: ["node"]`，`paths` 把 `@plugagent/*` 指到各自 `src/index.ts`。

- [ ] **Step 4: selftest 骨架**

`tools/selftest.ts` 维护一张"阶段表"，每项包含名称、命令、是否已实现。已实现的阶段失败即整体非零退出；未实现的阶段在输出里明确标 `未实现（任务 N）`，不计入通过数。结尾打印 `已实现 X / 5 阶段（本 MVP）`。Task 1 结束时只要求 `typecheck` 已实现且通过。

- [ ] **Step 5: 初始化仓库并提交**

```
git init && git add -A
git commit -m "chore: scaffold pnpm workspace and selftest"
```

---

## Task 2: 内核类型与错误

**Files:**
- Create: `packages/kernel/src/types.ts`、`packages/kernel/src/errors.ts`、`packages/kernel/src/index.ts`
- Test: `packages/kernel/test/errors.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Manifest {
  readonly name: string
  readonly version: string
  readonly provides?: Readonly<Record<string, string>>
  readonly requires?: Readonly<Record<string, string>>
}
export interface Disposable { dispose(): void | Promise<void> }
export interface Logger {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}
export interface KernelContext {
  provide(capability: string, impl: unknown): Disposable
  consume<T>(capability: string, range?: string): T
  readonly log: Logger
}
export interface Plugin {
  readonly manifest: Manifest
  activate(ctx: KernelContext): void | Promise<void>
  deactivate?(): void | Promise<void>
}
export type PluginState = 'pending' | 'active' | 'failed' | 'stopped'
export interface Kernel {
  boot(plugins: readonly Plugin[]): Promise<void>
  shutdown(): Promise<void>
  stateOf(pluginName: string): PluginState
}
export class KernelError extends Error { readonly code: string }
export class ManifestError extends KernelError
export class DependencyError extends KernelError
export class ContractError extends KernelError
export class PluginFailure extends KernelError { readonly cause?: unknown }
```

- [ ] **Step 1: 写失败测试**

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DependencyError, PluginFailure } from '../src/errors.ts'

test('错误类型可被程序判别，且信息包含主体与下一步', () => {
  const error = new PluginFailure('plugin-a', new Error('boom'))
  assert.equal(error.code, 'PLUGIN_FAILURE')
  assert.equal(error.name, 'PluginFailure')
  assert.match(error.message, /plugin-a/)
  assert.match(error.message, /下一步/)
  assert.ok(error instanceof Error)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test packages/kernel/test/errors.test.ts`
Expected: FAIL（找不到模块）

- [ ] **Step 3: 实现**

每个错误类构造时拼接三段：谁失败（插件名或能力名）、失败什么、下一步怎么办。`DependencyError` 额外带 `capability` 与 `plugin` 字段。

- [ ] **Step 4: 通过并提交**

Run: `node --test packages/kernel/test/errors.test.ts` → PASS
`git commit -m "feat(kernel): types and named errors"`

---

## Task 3: 清单解析

**Files:**
- Create: `packages/kernel/src/manifest.ts`
- Test: `packages/kernel/test/manifest.test.ts`

**Interfaces:**
- Produces: `parseManifest(input: unknown): Manifest`
- 校验：`name` 非空且不含空白；`version` 是合法语义化版本；`provides` 的值是合法版本；`requires` 的值是合法版本范围；未知字段忽略。错误信息包含字段路径与插件名（若能读到）。

- [ ] **Step 1: 写失败测试**

```ts
test('缺少 name 时拒绝，并指出字段路径', () => {
  assert.throws(() => parseManifest({ version: '1.0.0' }), /name/)
})
test('非法版本范围被拒绝', () => {
  assert.throws(() => parseManifest({ name: 'a', version: '1.0.0', requires: { x: 'not a range' } }), /requires\.x/)
})
test('合法清单原样返回', () => {
  const manifest = { name: 'a', version: '1.0.0', provides: { 'chat-model': '1.0.0' } }
  assert.deepEqual(parseManifest(manifest), manifest)
})
```

- [ ] **Step 2: 确认失败**

Run: `node --test packages/kernel/test/manifest.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `parseManifest`**

手写校验，不引第三方 schema 库；版本合法性用 `semver.valid`，范围用 `semver.validRange`。

- [ ] **Step 4: 通过并提交**

`git commit -m "feat(kernel): manifest validation"`

---

## Task 4: 依赖排序

**Files:**
- Create: `packages/kernel/src/plan.ts`
- Test: `packages/kernel/test/plan.test.ts`

**Interfaces:**
- Produces: `planOrder(plugins: readonly Plugin[]): Plugin[]`
- 规则：按 `requires` 建边；同层保持输入顺序（稳定）；缺提供者、重复提供者、循环依赖都抛 `DependencyError`，信息里点名能力名与相关插件名。

- [ ] **Step 1: 写失败测试**

```ts
test('按依赖排出顺序', () => {
  const order = planOrder([loop, channel, model]).map((p) => p.manifest.name)
  assert.deepEqual(order, ['model', 'channel', 'loop'])
})
test('缺提供者时报出能力名', () => {
  assert.throws(() => planOrder([loop]), /chat-model/)
})
test('重复提供者被拒绝', () => {
  assert.throws(() => planOrder([model, modelAgain]), /chat-model/)
})
test('循环依赖被拒绝并点名所有相关插件', () => {
  assert.throws(() => planOrder([a, b]), /a[\s\S]*b/)
})
```

- [ ] **Step 2: 确认失败**

Run: `node --test packages/kernel/test/plan.test.ts` → FAIL

- [ ] **Step 3: 实现**

Kahn 算法；队列按输入下标升序；完成后若仍有剩余节点，即为环，报出剩余插件名。

- [ ] **Step 4: 通过并提交**

`git commit -m "feat(kernel): deterministic dependency ordering"`

---

## Task 5: 登记簿与内核装配

**Files:**
- Create: `packages/kernel/src/registry.ts`、`packages/kernel/src/kernel.ts`
- Test: `packages/kernel/test/registry.test.ts`、`packages/kernel/test/kernel.test.ts`

**Interfaces:**
- Produces: `createKernel(options?: { logger?: Logger; activateTimeoutMs?: number }): Kernel`
- `provide` 只接受清单里声明过的能力；重复提供抛 `ContractError`；返回的 `Disposable` 撤销后该能力不可再取。
- `consume` 在未提供时抛 `ContractError`；带范围时校验，不满足抛 `ContractError`。
- `boot`：排序 → 逐个激活（默认 10 秒超时）→ 失败则逆序回滚已激活者并标记 `stopped`，最后抛 `PluginFailure`。
- `shutdown`：逆序停用，忽略单次停用错误但记录。
- `stateOf` 返回插件状态。

- [ ] **Step 1: 写失败测试（登记簿）**

```ts
test('未声明的能力不允许提供', () => {
  const ctx = createContext(manifestWithoutProvides)
  assert.throws(() => ctx.provide('chat-model', {}), /chat-model/)
})
test('重复提供被拒绝', () => { /* 两次 provide 同名 → ContractError */ })
test('撤销后不可再取', () => { /* dispose 后 consume → ContractError */ })
test('版本范围不满足被拒绝', () => { /* require '^2.0.0' vs 提供 1.0.0 */ })
```

- [ ] **Step 2: 写失败测试（装配）**

```ts
test('按依赖顺序激活', async () => { /* 记录 activate 顺序 */ })
test('激活失败时逆序回滚，且状态正确', async () => {
  await assert.rejects(() => kernel.boot([okPlugin, badPlugin]), PluginFailure)
  assert.equal(kernel.stateOf('ok'), 'stopped')
  assert.equal(kernel.stateOf('bad'), 'failed')
  assert.deepEqual(deactivateOrder, ['ok'])
})
test('停机逆序', async () => { /* shutdown → 逆序 deactivate */ })
```

- [ ] **Step 3: 确认失败**

Run: `node --test packages/kernel/test/registry.test.ts packages/kernel/test/kernel.test.ts` → FAIL

- [ ] **Step 4: 实现**

登记簿用 `Map<string, { version, impl }>`；激活超时用 `AbortSignal.timeout` 包一层，超时抛 `PluginFailure`，信息包含插件名与毫秒数。注册时把每个 `Disposable` 记在插件名下，停用时先批量撤销再调用 `deactivate`。

- [ ] **Step 5: 通过并提交**

`git commit -m "feat(kernel): registry and lifecycle with rollback"`

---

## Task 6: 内核纯度检查器

**Files:**
- Create: `tools/lint-kernel.ts`
- Modify: `package.json`（加 `lint:kernel` 脚本）

**Interfaces:**
- Produces: `pnpm lint:kernel`；失败时打印 `规则 / 文件:行 / 修复建议` 三段，退出码非零。

- [ ] **Step 1: 先写一个会失败的用例**

临时在 `packages/kernel/src/` 下放一个含 `stream` 字样的文件，运行 `pnpm lint:kernel`，确认报错并指出文件与行号；确认后删除该文件。

- [ ] **Step 2: 实现四条规则**

1. 禁词正则 `\b(llm|tool|prompt|token|model|session|openai|anthropic|message|stream)\b`（不区分大小写）。
2. 行数预算：总正文 ≤ 400，单文件 ≤ 150；正文 = 非空行、去注释、去 `test/`。
3. 依赖：读 `packages/kernel/package.json` 的 `dependencies`，键只能是 `semver`。
4. 导入：内核源码不得出现 `@plugagent/plugin-` 或指向包外的相对路径。

- [ ] **Step 3: 验证**

Run: `pnpm lint:kernel` → 通过；再临时加一个禁词，确认拦截；删除后恢复。

- [ ] **Step 4: 提交**

`git commit -m "feat(tools): kernel purity linter"`

---

## Task 7: 模型插件（OpenAI 兼容流式）

**Files:**
- Create: `packages/plugin-model-openai/src/types.ts`、`src/sse.ts`、`src/index.ts`
- Test: `packages/plugin-model-openai/test/sse.test.ts`、`test/model.test.ts`

**Interfaces:**
- Produces:

```ts
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface ModelRequest { messages: readonly ChatMessage[] }
export type ModelChunk =
  | { type: 'text'; text: string }
  | { type: 'done'; reason: 'stop' | 'length' | 'aborted' }
export interface ChatModel {
  stream(request: ModelRequest, options: { signal: AbortSignal }): AsyncIterable<ModelChunk>
}
export interface ModelOptions {
  baseUrl: string
  apiKey: string
  model: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}
export function createOpenAIModel(options: ModelOptions): ChatModel & { activate(ctx: KernelContext): void }
```

- 能力名 `chat-model`，版本 `1.0.0`。
- 未配置处理：构造时允许缺任何一项；`activate` 永远成功；`stream` 在缺项时抛 `ModelNotConfiguredError`，信息点名缺失的环境变量，并给出"设置后重试"的下一步。
- `parseSseEvents(buffer: string): { events: string[]; rest: string }` 为纯函数，供测试直接调用。

- [ ] **Step 1: 写 SSE 解析测试（含跨块切断）**

```ts
test('事件被切成两半时仍能正确拼出', () => {
  const first = parseSseEvents('data: {"a":1}\n\ndata: {"b"')
  assert.deepEqual(first.events, ['{"a":1}'])
  const second = parseSseEvents(first.rest + ':2}\n\n')
  assert.deepEqual(second.events, ['{"b":2}'])
})
test('忽略注释行与空行', () => {
  assert.deepEqual(parseSseEvents(': ping\n\ndata: x\n\n').events, ['x'])
})
```

- [ ] **Step 2: 写模型测试（假请求函数，不联网）**

```ts
test('逐块产出文本', async () => {
  const model = createOpenAIModel({ ...okOptions, fetchImpl: fakeFetch(chunks) })
  const texts = []
  for await (const chunk of model.stream({ messages: [{ role: 'user', content: 'hi' }] }, { signal })) {
    if (chunk.type === 'text') texts.push(chunk.text)
  }
  assert.equal(texts.join(''), '你好')
})
test('非 200 时给出可读错误', async () => { /* 401 响应体含 error.message → 错误信息包含它 */ })
test('缺少 key 时点名变量并给出下一步', async () => {
  const model = createOpenAIModel({ ...okOptions, apiKey: '' })
  await assert.rejects(() => drain(model.stream(...)), /PLUGAGENT_API_KEY[\s\S]*设置/)
})
test('没有结束标记就断开时按正常结束处理', async () => { /* 最后一块后直接 end → done:stop */ })
test('取消时以 aborted 结束且不抛错', async () => { /* abort 后迭代结束 */ })
```

- [ ] **Step 3: 确认失败**

Run: `node --test packages/plugin-model-openai/test/*.test.ts` → FAIL

- [ ] **Step 4: 实现**

响应体按 `TextDecoder` 增量解码，交给 `parseSseEvents`；只取 `choices[0].delta.content`；`data: [DONE]` 或流结束都产出 `done`；错误响应读出 `error.message` 后抛具名错误。超时用 `AbortSignal.timeout` 与外部信号合并。

- [ ] **Step 5: 通过并提交**

`git commit -m "feat(plugin-model-openai): streaming model with clear unconfigured state"`

---

## Task 8: 终端通道插件

**Files:**
- Create: `packages/plugin-channel-terminal/src/index.ts`
- Test: `packages/plugin-channel-terminal/test/channel.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Channel {
  readonly interactive: boolean
  readLine(prompt: string): Promise<string | null>
  write(text: string): void
  endTurn(): void
}
export function createTerminalChannel(options?: {
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
}): { activate(ctx: KernelContext): void }
```

- 能力名 `channel`，版本 `1.0.0`。
- `interactive` 由输出是否为终端决定；管道模式下为 `false`。
- `readLine` 在输入结束时返回 `null`；`endTurn` 只写换行。

- [ ] **Step 1: 写失败测试**

```ts
test('逐段写入不加多余字符', () => { /* 写入 '你' '好' → 输出 '你好' */ })
test('输入结束返回 null', async () => { /* 立即 end 的输入流 */ })
test('管道模式标记为非交互', async () => {
  const channel = createTerminalChannel({ input: fakeInput(''), output: fakeOutput() })
  assert.equal(channelOn(channel).interactive, false)
})
```

- [ ] **Step 2: 确认失败并实现**

用 `node:readline` 创建接口，注意测试结束必须关闭接口，避免测试进程挂住。

- [ ] **Step 3: 通过并提交**

`git commit -m "feat(plugin-channel-terminal): line-based terminal channel"`

---

## Task 9: 对话循环插件与集成

**Files:**
- Create: `packages/plugin-loop-basic/src/index.ts`
- Test: `packages/plugin-loop-basic/test/loop.test.ts`
- Test: `tests/integration/first-sentence.test.ts`

**Interfaces:**
- Produces:

```ts
export interface ChatLoop {
  turn(input: string, options?: { signal?: AbortSignal }): Promise<void>
  history(): readonly ChatMessage[]
}
export function createBasicLoop(): { activate(ctx: KernelContext): void }
```

- 能力名 `chat-loop`，版本 `1.0.0`；需要 `chat-model ^1.0.0` 与 `channel ^1.0.0`。
- `turn`：空白输入直接返回且不调模型；否则追加用户消息、逐块写给通道、结束时补换行、追加助手消息。
- 中途取消：捕获取消，写一行 `[已中断]`，把已收到的不完整回答丢弃，不写入历史。
- 模型失败：把可读错误写给通道后继续抛出，由命令行决定退出码。

- [ ] **Step 1: 写失败测试（假模型 + 假通道）**

```ts
test('把模型输出逐块写给通道', async () => { /* 断言写入序列 */ })
test('空白输入不发请求', async () => { /* 模型调用次数为 0 */ })
test('中途取消写中断提示且不进历史', async () => { /* abort 后 history 长度不变 */ })
test('多轮保留历史', async () => { /* 第二次请求包含第一轮问答 */ })
```

- [ ] **Step 2: 确认失败**

Run: `node --test packages/plugin-loop-basic/test/loop.test.ts` → FAIL

- [ ] **Step 3: 实现**

历史只存在内存；每轮把 `{ role, content }` 数组传给模型。

- [ ] **Step 4: 写集成测试（完整内核 + 三插件）**

```ts
test('整条链路：一句话进去，一句话出来', async () => {
  const kernel = createKernel()
  await kernel.boot([fakeModel, channel, loop])
  await kernel.boot... // 注意：boot 一次装齐
  const text = await runOnce('你好')
  assert.equal(text, '你好，我是 plugagent。')
})
```

假模型与假通道定义在测试文件内，形状直接引用两个插件包导出的类型，证明类型层面确实兼容。

- [ ] **Step 5: 通过并提交**

`git commit -m "feat(plugin-loop-basic): turn loop with history and cancellation"`

---

## Task 10: 命令行入口与首次真跑

**Files:**
- Create: `apps/cli/src/main.ts`、`apps/cli/package.json`
- Modify: `tools/selftest.ts`（接入 smoke 阶段）

**Interfaces:**
- Produces: `node apps/cli/src/main.ts` 的交互外壳；退出码约定 `0` 正常、`1` 运行错误、`2` 未配置。
- 环境变量：`PLUGAGENT_BASE_URL`、`PLUGAGENT_API_KEY`、`PLUGAGENT_MODEL`。
- `SIGINT`：有正在进行的轮次则取消该轮；空闲时退出。

- [ ] **Step 1: 写冒烟测试**

```ts
test('未配置时点名缺失项并以 2 退出', () => {
  const result = spawnSync('node', ['apps/cli/src/main.ts'], {
    input: '你好\n',
    env: { ...process.env, PLUGAGENT_API_KEY: '', PLUGAGENT_BASE_URL: '', PLUGAGENT_MODEL: '' },
    encoding: 'utf8',
  })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /PLUGAGENT_API_KEY/)
})
```

- [ ] **Step 2: 确认失败**

Run: `node --test tests/integration/smoke.test.ts` → FAIL

- [ ] **Step 3: 实现入口**

组装三个插件 → `boot` → 循环读行 → 调 `turn` → 输入结束则 `shutdown`。错误只在最外层格式化一次：一行原因 + 一行下一步；`--verbose` 未实现，暂不打印堆栈。

- [ ] **Step 4: 全量体检**

Run: `pnpm selftest`
Expected: 5 个阶段全绿；`lint:kernel` 显示内核行数与上限。

- [ ] **Step 5: 第一次真跑**

```
PLUGAGENT_BASE_URL=<OpenAI 兼容地址> \
PLUGAGENT_API_KEY=<密钥> \
PLUGAGENT_MODEL=<模型名> \
pnpm start
```

输入一句问候，看到逐字输出，然后 `Ctrl-D` 退出。

- [ ] **Step 6: 提交并打点**

`git commit -m "feat(cli): first end-to-end conversation"` → `git tag v0.0.1`

---

## 完成判据

- [ ] `pnpm selftest` 五个阶段全绿，全程离线。
- [ ] 未配置时退出码 2，提示点名缺失的环境变量。
- [ ] 配置后终端里能逐字看到回答。
- [ ] 回答中途 `Ctrl-C` 立即收尾，进程不挂住。
- [ ] 内核行数 ≤ 400，禁词为零，`pnpm lint:kernel` 可证明。
- [ ] 三个插件互换任意一个的实现时，内核零改动（本切片用假模型替换真模型来验证）。
