# 提供商与模型动作菜单及删除实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `/provider` 和 `/model` 界面里，对已保存的提供商或模型按 Enter 弹出动作菜单，支持删除提供商（连同旗下模型和密钥）与删除模型（当前模型则停用）。

**Architecture:** 删除规则做成 `providers.ts` 里的纯函数；写入复用并扩展现有配置事务，保证整体成功或回滚；交互在 `channel-terminal/index.ts` 的弹窗状态机里增加动作菜单和模型删除确认，复用现有危险确认处理提供商删除。只改终端插件、文案、单测和文档，内核与契约零改动。

**Tech Stack:** TypeScript strict（Node 24 ESM）、`node --test`、现有 TUI 弹窗状态机与设置 RPC。

**Spec:** `docs/superpowers/specs/2026-12-19-provider-model-delete-design.md`

## Global Constraints

- 只改 `plugins/channel-terminal/` 与 `README.md`、`CHANGELOG.md`、`docs/superpowers/`；内核（`kernel/`）和契约文件 diff 必须为空。
- TypeScript strict 全开；禁止 `any`；禁止 `export *`、深路径跨包导入、`console.*`（见 `AGENTS.md` §5）。
- 所有面向用户的文案必须同时补齐英文（EN 对象）和中文（zh-CN 对象）；英文词表不得含中文字符。
- 删除写入必须可回滚：任一设置键写入失败时恢复所有已写键并向用户报错。
- 动作菜单只用 Enter / 方向键 / Esc 操作，不新增字母或独立删除快捷键。
- 不自动切换替代模型、不撤销删除、不做命令行或管道删除。

## Review Focus

- 删除已发现模型后，提供商的模型目录仍保留同名项，导致刷新或重启后模型复活 —— Task 1 断言目录同步移除并在重新分组时不出现。
- 删除当前模型后，旧的活动设置或临时切换仍让已删模型重新出现 —— Task 1 断言活动/保存配置清空，Task 2 断言设置键写入空值。
- 写入中途失败留下“提供商删了但模型还在”或反之的半状态 —— Task 2 在临时切换键上注入失败并断言全部键恢复。
- 临时切换激活时删除后台保存的活动模型（或反过来）误伤当前模型或留下复活隐患 —— Task 1 覆盖两种方向并检查 `active`、`base`、`clearOverride`。
- 同名不同地址的提供商、同地址不同名的提供商被误删 —— Task 1 放入同名不同地址与不同名的旁支并断言保留。

---

### Task 1: 删除规则纯函数

**Files:**
- Modify: `plugins/channel-terminal/providers.ts`
- Test: `plugins/channel-terminal/test/providers.test.ts`

**Interfaces:**
- Consumes: 现有 `Provider`、`sameProvider`、`ModelProfile`、`DEFAULT_MODEL_PROTOCOL`。
- Produces:
  - `export interface DeletionContext { readonly providers: readonly Provider[]; readonly profiles: readonly ModelProfile[]; readonly active: ModelProfile; readonly base: ModelProfile; readonly sessionOverride: ModelProfile | null }`
  - `export interface DeletionRevision { providers: Provider[]; profiles: ModelProfile[]; active: ModelProfile; base: ModelProfile; clearOverride: boolean; deactivated: boolean }`
  - `export function sameModelProfile(left: Pick<ModelProfile, 'provider' | 'baseUrl' | 'model'>, right: Pick<ModelProfile, 'provider' | 'baseUrl' | 'model'>): boolean`
  - `export function deleteProviderRevision(context: DeletionContext, target: Pick<Provider, 'name' | 'baseUrl'>): DeletionRevision`
  - `export function deleteModelRevision(context: DeletionContext, target: Pick<ModelProfile, 'provider' | 'baseUrl' | 'model'>): DeletionRevision`

- [ ] **Step 1: 写失败测试**

在 `plugins/channel-terminal/test/providers.test.ts` 引入新导出并追加测试：

```ts
import { deleteModelRevision, deleteProviderRevision, sameModelProfile } from '../providers.ts'
import type { DeletionContext } from '../providers.ts'

const emptyProfile = { provider: '', baseUrl: '', apiKey: '', model: '', protocol: 'auto', verified: false } as const

test('删除提供商：连同模型和密钥一起移除，同名不同地址与其他提供商保留', () => {
  const otherAddress = { ...provider, baseUrl: 'https://other.test/v1', models: ['x'] }
  const sameBaseOtherName = { ...provider, name: 'backup', baseUrl: provider.baseUrl, models: ['b'] }
  const profiles = [
    { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto', verified: true },
    { provider: 'backup', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'b', protocol: 'auto', verified: false },
    { provider: 'demo', baseUrl: otherAddress.baseUrl, apiKey: 'fake', model: 'x', protocol: 'auto', verified: false },
  ]
  const context: DeletionContext = {
    providers: [{ ...provider, models: ['a', 'b'] }, sameBaseOtherName, otherAddress],
    profiles,
    active: profiles[0]!,
    base: profiles[0]!,
    sessionOverride: null,
  }
  const result = deleteProviderRevision(context, provider)
  assert.equal(result.deactivated, true)
  assert.equal(result.clearOverride, false)
  assert.deepEqual(result.providers.map(item => item.name).sort(), ['backup', 'demo'])
  assert.deepEqual(result.providers.find(item => item.name === 'demo')?.baseUrl, otherAddress.baseUrl)
  assert.deepEqual(result.profiles.map(item => `${item.provider}/${item.model}`), ['backup/b', 'demo/x'])
  assert.equal(result.active.model, '')
  assert.equal(result.base.model, '')
  assert.equal(providerGroups(result.profiles, result.providers).length, 2)
  assert.deepEqual(providerGroups(result.profiles, result.providers).flatMap(group => group.profiles.map(item => item.model)).sort(), ['b', 'x'])
  assert.equal(sameModelProfile({ provider: 'DEMO', baseUrl: provider.baseUrl, model: 'a' }, profiles[0]!), true)
  assert.equal(sameModelProfile({ provider: 'demo', baseUrl: provider.baseUrl, model: 'A' }, profiles[0]!), false)
})

test('删除未使用的提供商不改当前模型', () => {
  const active = { provider: 'backup', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'b', protocol: 'auto', verified: true }
  const context: DeletionContext = {
    providers: [provider, { ...provider, name: 'backup', models: ['b'] }],
    profiles: [active, { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto', verified: false }],
    active,
    base: active,
    sessionOverride: null,
  }
  const result = deleteProviderRevision(context, { name: 'demo', baseUrl: provider.baseUrl })
  assert.equal(result.deactivated, false)
  assert.equal(result.active, active)
  assert.equal(result.base, active)
  assert.deepEqual(result.profiles.map(item => item.model), ['b'])
})

test('删除提供商：当前模型来自临时切换时一并清掉临时切换', () => {
  const base = { provider: 'backup', baseUrl: 'https://backup.test/v1', apiKey: 'k', model: 'c', protocol: 'auto', verified: true }
  const active = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto', verified: false }
  const result = deleteProviderRevision({
    providers: [provider],
    profiles: [base, active],
    active,
    base,
    sessionOverride: active,
  }, provider)
  assert.equal(result.deactivated, true)
  assert.equal(result.clearOverride, true)
  assert.equal(result.active.baseUrl, '')
  assert.equal(result.base.baseUrl, '')
})

test('删除模型：同时移除提供商目录里的模型，保留其他模型与密钥', () => {
  const saved = { ...provider, apiKey: 'keep-me', models: ['a', 'b'] }
  const a = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'old', model: 'a', protocol: 'auto', verified: true }
  const b = { provider: 'backup', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'b', protocol: 'auto', verified: false }
  const result = deleteModelRevision({
    providers: [saved],
    profiles: [a, b],
    active: b,
    base: b,
    sessionOverride: null,
  }, a)
  assert.equal(result.deactivated, false)
  assert.deepEqual(result.providers, [{ ...saved, models: ['b'] }])
  assert.deepEqual(result.profiles, [b])
  assert.equal(result.providers[0]?.apiKey, 'keep-me')
  const grouped = providerGroups(result.profiles, result.providers)
  assert.deepEqual(grouped.map(group => group.profiles.map(item => item.model).sort()), [['b'], ['b']])
})

test('删除当前模型会停用；删除后台活动模型只清后台选择', () => {
  const a = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto', verified: true }
  const b = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'b', protocol: 'auto', verified: true }
  const direct = deleteModelRevision({
    providers: [{ ...provider, models: ['a', 'b'] }],
    profiles: [a, b],
    active: a,
    base: a,
    sessionOverride: null,
  }, a)
  assert.equal(direct.deactivated, true)
  assert.equal(direct.clearOverride, false)
  assert.deepEqual(direct.active, emptyProfile)

  const baseDelete = deleteModelRevision({
    providers: [{ ...provider, models: ['a', 'b'] }],
    profiles: [a, b],
    active: b,
    base: a,
    sessionOverride: b,
  }, a)
  assert.equal(baseDelete.deactivated, false)
  assert.equal(baseDelete.clearOverride, false)
  assert.equal(baseDelete.active, b)
  assert.equal(baseDelete.base.baseUrl, '')

  const overrideDelete = deleteModelRevision({
    providers: [{ ...provider, models: ['a', 'b'] }],
    profiles: [a, b],
    active: b,
    base: a,
    sessionOverride: b,
  }, b)
  assert.equal(overrideDelete.deactivated, true)
  assert.equal(overrideDelete.clearOverride, true)
  assert.equal(overrideDelete.active.baseUrl, '')
  assert.equal(overrideDelete.base.baseUrl, '')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/channel-terminal/test/providers.test.ts`
Expected: FAIL，提示 `deleteProviderRevision` 等未导出。

- [ ] **Step 3: 实现纯函数**

在 `plugins/channel-terminal/providers.ts` 从 `model-profiles.ts` 导入 `DEFAULT_MODEL_PROTOCOL`；实现：

```ts
const EMPTY_PROFILE: ModelProfile = {
  provider: '', baseUrl: '', apiKey: '', model: '',
  protocol: DEFAULT_MODEL_PROTOCOL, verified: false,
}

export function sameModelProfile(left, right) { /* provider 不区分大小写，baseUrl 与 model 精确相等 */ }

export function deleteProviderRevision(context: DeletionContext, target: Pick<Provider, 'name' | 'baseUrl'>): DeletionRevision {
  // providers 过滤 !sameProvider(item, target)
  // profiles 过滤 !sameProvider({ name: p.provider, baseUrl: p.baseUrl }, target)
  // active/base 命中目标且已配置时清空；活动命中则 deactivated=true，且 sessionOverride 不为 null 时 clearOverride=true
  // 活动命中时 base 也要清空（即使 base 不属于该提供商），避免清除临时切换后自动回退
  // 仅 base 命中时只清 base，保留 active（临时模型）且 clearOverride=false
}

export function deleteModelRevision(context: DeletionContext, target: Pick<ModelProfile, 'provider' | 'baseUrl' | 'model'>): DeletionRevision {
  // providers 中与 target 同名同地址的条目去掉 target.model，其余字段与模型不变
  // profiles 过滤 !sameModelProfile(p, target)
  // active/base/clearOverride/deactivated 规则同上，但按 sameModelProfile 判定
}
```

`configured(profile)` 判定为 `baseUrl.length > 0 && model.length > 0`；返回的数组必须是新数组，未命中的 `active`/`base` 原样返回同一对象。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/channel-terminal/test/providers.test.ts`
Expected: PASS（含原有测试）。

- [ ] **Step 5: 提交**

```bash
git add plugins/channel-terminal/providers.ts plugins/channel-terminal/test/providers.test.ts
git commit -m "feat(channel-terminal): add provider and model deletion rules"
```

---

### Task 2: 删除事务写入与回滚

**Files:**
- Modify: `plugins/channel-terminal/providers.ts`
- Test: `plugins/channel-terminal/test/providers.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `DeletionRevision`、`deleteModelRevision`、`DeletionContext`。
- Produces: `export async function persistDeletion(settings: Pick<Client, 'call'>, revision: DeletionRevision, signal: AbortSignal): Promise<void>`

- [ ] **Step 1: 写失败测试**

在 `plugins/channel-terminal/test/providers.test.ts` 追加（导入 `persistDeletion`、`MODEL_OVERRIDE_KEYS`、`MODEL_PROFILES_KEY`、`modelOverrideSettings`、`modelProfileSettings`、`serializeModelProfiles`，按现有 import 整理）：

```ts
test('删除写入：写入提供商、模型与清空后的活动设置和临时切换', async () => {
  const a = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto', verified: true } as const
  const b = { ...a, model: 'b' }
  const revision = deleteModelRevision({
    providers: [{ ...provider, models: ['a', 'b'] }],
    profiles: [a, b],
    active: b,
    base: a,
    sessionOverride: b,
  }, b)
  const data = new Map<string, string>([
    ['model.providers', JSON.stringify([{ ...provider, models: ['a', 'b'] }])],
    [MODEL_PROFILES_KEY, serializeModelProfiles([a, b])],
    ...modelProfileSettings(a).map(item => [item.key, item.value] as const),
    ...modelOverrideSettings(b).map(item => [item.key, item.value] as const),
    ['theme', 'dark'],
  ])
  const settings = { async call(method: string, payload: unknown) {
    if (method === 'all') return Object.fromEntries(data)
    const item = payload as { key: string; value: string }
    data.set(item.key, item.value)
    return true
  } }
  await persistDeletion(settings, revision, new AbortController().signal)
  assert.equal(data.get('model.providers'), JSON.stringify(revision.providers))
  assert.equal(data.get(MODEL_PROFILES_KEY), serializeModelProfiles(revision.profiles))
  for (const item of modelProfileSettings(revision.base)) assert.equal(data.get(item.key), item.value)
  for (const key of MODEL_OVERRIDE_KEYS) assert.equal(data.get(key), '')
  assert.equal(data.get('theme'), 'dark')
})

test('删除写入：中途失败时整体恢复提供商、模型、活动设置和临时切换', async () => {
  const a = { provider: 'demo', baseUrl: provider.baseUrl, apiKey: 'fake', model: 'a', protocol: 'auto', verified: true } as const
  const b = { ...a, model: 'b' }
  const revision = deleteProviderRevision({
    providers: [{ ...provider, models: ['a', 'b'] }],
    profiles: [a, b],
    active: b,
    base: a,
    sessionOverride: b,
  }, provider)
  const before = Object.fromEntries([
    ['model.providers', JSON.stringify([{ ...provider, models: ['a', 'b'] }])],
    [MODEL_PROFILES_KEY, serializeModelProfiles([a, b])],
    ...modelProfileSettings(a).map(item => [item.key, item.value] as const),
    ...modelOverrideSettings(b).map(item => [item.key, item.value] as const),
    ['theme', 'dark'],
  ])
  const data = new Map(Object.entries(before))
  await assert.rejects(persistDeletion({ async call(method: string, payload: unknown) {
    if (method === 'all') return Object.fromEntries(data)
    const item = payload as { key: string; value: string }
    if (item.key === 'model.override.model') throw new Error('read only')
    data.set(item.key, item.value)
    return true
  } }, revision, new AbortController().signal), /read only/)
  assert.deepEqual(Object.fromEntries(data), before)
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/channel-terminal/test/providers.test.ts`
Expected: FAIL，提示 `persistDeletion` 未导出。

- [ ] **Step 3: 实现事务写入**

在 `plugins/channel-terminal/providers.ts` 从 `./model-override.ts` 导入 `clearModelOverrideSettings`。

- 抽出内部 `persistChanges(settings, changes: ReadonlyArray<{ key: string; value: string }>, signal)`：保留现有 `persistRevision` 的读旧值、跳过相同值、顺序写入、`undo` 逆序恢复、`AggregateError` 逻辑。
- `persistRevision` 改为构造原有三项变更列表后调用 `persistChanges`，行为不变。
- 新增：

```ts
export async function persistDeletion(
  settings: Pick<Client, 'call'>,
  revision: DeletionRevision,
  signal: AbortSignal,
): Promise<void> {
  const changes = [
    { key: PROVIDERS_KEY, value: JSON.stringify(revision.providers) },
    { key: MODEL_PROFILES_KEY, value: serializeModelProfiles(revision.profiles) },
    ...modelProfileSettings(revision.base),
    ...(revision.clearOverride ? clearModelOverrideSettings() : []),
  ]
  await persistChanges(settings, changes, signal)
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/channel-terminal/test/providers.test.ts`
Expected: PASS（原编辑回滚测试与新增删除回滚测试都通过）。

- [ ] **Step 5: 提交**

```bash
git add plugins/channel-terminal/providers.ts plugins/channel-terminal/test/providers.test.ts
git commit -m "feat(channel-terminal): persist deletions atomically"
```

---

### Task 3: 中英文文案

**Files:**
- Modify: `plugins/channel-terminal/copy.ts`
- Test: `plugins/channel-terminal/test/copy.test.ts`

**Interfaces:**
- Produces（EN 与 zh-CN 的 `picker` 均新增）：
  - `actionTitle: (target: string) => string`、`actionEdit`、`actionUse`、`actionDelete`、`actionHint`
  - `deleteProviderTitle: (name: string) => string`、`deleteProviderAction: (name: string) => string`
  - `deleteProviderSummary: (name: string, baseUrl: string, models: number, list: string) => string`
  - `deleteProviderKeyWarning`、`deleteProviderActiveWarning`
  - `deleteProviderDeleted: (name: string, models: number, deactivated: boolean) => string`
  - `deleteProviderFailed: (name: string, error: string) => string`
  - `deleteModelTitle: (label: string) => string`、`deleteModelSummary: (label: string) => string`
  - `deleteModelActiveWarning`
  - `deleteModelDeleted: (label: string, deactivated: boolean) => string`
  - `deleteModelFailed: (label: string, error: string) => string`
  - `confirmDeleteHint`

- [ ] **Step 1: 写失败测试**

在 `plugins/channel-terminal/test/copy.test.ts` 追加：

```ts
test('终端词表包含提供商与模型动作菜单及删除提示', () => {
  const en = terminalCopy('en')
  assert.equal(en.picker.actionTitle('DeepSeek'), 'What to do with DeepSeek?')
  assert.equal(en.picker.actionEdit, 'Edit')
  assert.equal(en.picker.actionUse, 'Use')
  assert.equal(en.picker.actionDelete, 'Delete')
  assert.match(en.picker.deleteProviderSummary('DeepSeek', 'https://api.example/v1', 2, 'a, b'), /2 models: a, b/)
  assert.match(en.picker.deleteProviderActiveWarning, /deactivated/i)
  assert.match(en.picker.deleteProviderFailed('DeepSeek', 'read only'), /No changes were made/)
  assert.match(en.picker.deleteModelDeleted('DeepSeek / chat', true), /\/model/)

  const zh = terminalCopy('zh-CN')
  assert.equal(zh.picker.actionTitle('DeepSeek'), '要对 DeepSeek 做什么？')
  assert.equal(zh.picker.actionEdit, '编辑')
  assert.equal(zh.picker.actionUse, '使用')
  assert.equal(zh.picker.actionDelete, '删除')
  assert.match(zh.picker.deleteProviderSummary('DeepSeek', 'https://api.example/v1', 2, 'a, b'), /旗下 2 个模型：a, b/)
  assert.match(zh.picker.deleteModelFailed('DeepSeek / chat', 'read only'), /没有改动任何配置/)
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/channel-terminal/test/copy.test.ts`
Expected: FAIL，提示新增字段 `undefined`。

- [ ] **Step 3: 补齐 EN 与 zh-CN 文案**

在 `copy.ts` 的 `picker` 中分别按下列语义补全（英文无中文，中文为对应表达）：

- `actionTitle`：`What to do with ${target}?` / `要对 ${target} 做什么？`
- 动作：`Edit` / `Use` / `Delete`，中文 `编辑` / `使用` / `删除`
- `actionHint`：`↑↓ Select · Enter Choose · Esc Back` / `↑↓ 选择 · Enter 选择 · Esc 返回`
- `deleteProviderTitle`：`Delete provider ${name}?` / `删除提供商 ${name}？`
- `deleteProviderAction`：`delete provider ${name}` / `删除提供商 ${name}`
- `deleteProviderSummary`：英文写出提供商名、地址、模型数量和模型名列表；中文 `将删除提供商 ${name}（${baseUrl}）以及旗下 ${models} 个模型${list ? \`：${list}\` : ''}。`
- `deleteProviderKeyWarning`：`Its saved API key is deleted too.` / `已保存的 API 密钥也会一并删除。`
- `deleteProviderActiveWarning`：说明包含当前模型，会一并停用并要求用 `/model` 重新选择。
- `deleteProviderDeleted`：说明已删除提供商和 N 个模型；`deactivated` 为真时追加当前模型已停用、请用 `/model` 选择。
- `deleteProviderFailed`：包含名称、错误、没有改动任何配置、检查设置插件后重试。
- `deleteModelTitle`：`Delete model ${label}?` / `删除模型 ${label}？`
- `deleteModelSummary`：说明从已保存模型和提供商模型目录中移除该模型。
- `deleteModelActiveWarning`：说明这是当前模型，会被停用并要求用 `/model` 重新选择。
- `deleteModelDeleted`：说明已删除模型；`deactivated` 为真时追加当前模型已停用、请用 `/model` 选择。
- `deleteModelFailed`：同 `deleteProviderFailed` 的三问结构，对象换为模型。
- `confirmDeleteHint`：`Enter Confirm · Esc Cancel` / `Enter 确认 · Esc 取消`

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/channel-terminal/test/copy.test.ts`
Expected: PASS，且原有“英文词表不包含中文”测试通过。

- [ ] **Step 5: 提交**

```bash
git add plugins/channel-terminal/copy.ts plugins/channel-terminal/test/copy.test.ts
git commit -m "feat(channel-terminal): add deletion menu copy"
```

---

### Task 4: Enter 动作菜单与删除交互

**Files:**
- Modify: `plugins/channel-terminal/index.ts`

**Interfaces:**
- Consumes: Task 1 的 `DeletionRevision`、`deleteProviderRevision`、`deleteModelRevision`、`sameModelProfile`；Task 2 的 `persistDeletion`；Task 3 的 `copy().picker` 新字段。
- Produces: 交互式 `/provider`、`/model` 弹窗的 Enter 动作菜单与删除流程。

- [ ] **Step 1: 增加导入、类型与状态**

- 从 `./providers.ts` 引入 `deleteModelRevision`、`deleteProviderRevision`、`persistDeletion`、`sameModelProfile` 与类型 `DeletionRevision`。
- 定义：

```ts
type PendingActionMenu =
  | { readonly kind: 'provider'; readonly group: ProviderGroup; readonly index: number }
  | { readonly kind: 'model'; readonly profile: ModelProfile; readonly index: number }
```

- 在弹窗状态变量旁增加：`let actionMenu: PendingActionMenu | null = null`、`let actionMenuIndex = 0`、`let confirmingModelDelete: ModelProfile | null = null`、`let providerMessage = ''`、`let deletingSelection = false`。
- `closePicker()` 清理 `actionMenu`、`actionMenuIndex`、`confirmingModelDelete`、`providerMessage`；`openModels()` 和 `openProviderPicker()` 进入时也清理动作菜单/确认状态。

- [ ] **Step 2: 实现菜单与确认弹窗渲染**

- `providerModal()` 底部提示行改为 `theme.faint(providerMessage || c.selectHint)`；`openProviderPicker(message = '')` 把 `message` 写入 `providerMessage` 后再渲染，`/provider` 无参调用时默认空串。
- 增加 `actionMenuTarget(menu)`：提供商返回 `group.name`，模型返回 `profileLabel(profile)`。
- 增加 `actionMenuModal()`：按 `actionMenu.kind` 生成两行选项——提供商 `[c.actionEdit, c.actionDelete]`，模型 `[c.actionUse, c.actionDelete]`；用 `selectRows` 渲染，追加 `theme.faint(c.actionHint)`；弹窗 `title: c.actionTitle(target)`、`selectCount: 2`、`pinned: 1`、`reserve: 1`、`dismissible: true`、`ensureVisible: actionMenuIndex`。
- 增加 `openProviderActionMenu(group, index)` 和 `openModelActionMenu(profile, index)`：设置 `actionMenu`、`actionMenuIndex = 0`、`providerIndex = index`，调用 `actionMenuModal()`；不关闭弹窗、`providerOpen` 保持 `true`。
- 增加 `modelDeleteConfirmModal(profile)`：标题 `c.deleteModelTitle(label)`，正文为 `c.deleteModelSummary(label)`、当前模型时追加 `c.deleteModelActiveWarning`、末行 `theme.faint(c.confirmDeleteHint)`；`selectCount: 0`、`pinned: 1`、`reserve: 1`、`dismissible: true`。

- [ ] **Step 3: 接入 Enter 行为与逐层返回**

- `chooseProvider(index)`：先按当前选项数量钳制索引。模型列表中 `choice.kind === 'profile'` 不再直接切换，改为 `openModelActionMenu(choice.profile, index)`；提供商列表中 `choice.kind === 'group'` 不再直接编辑，改为 `openProviderActionMenu(choice.group, index)`。其余特殊行（preset、scope、refresh、new、providers、connect）保持原逻辑。
- 增加 `chooseActionMenu(index)`：
  - 提供商选编辑：清空动作菜单 → `closePicker()` → `editProvider(group)`。
  - 提供商选删除：调用 `requestDeleteProvider(group)`。
  - 模型选使用：清空动作菜单 → `closePicker()` → `void switchToProfile(profile)`。
  - 模型选删除：设置 `confirmingModelDelete = profile` → `modelDeleteConfirmModal(profile)`。
- `handleProviderKey` 开头在现有列表逻辑之前处理子状态：
  - `confirmingModelDelete !== null`：Esc/取消 → 清空确认、恢复 `actionMenuModal()`；Enter → 记下 profile、清空确认并 `void deleteModel(profile)`；其他键忽略。
  - `actionMenu !== null`：Esc/取消 → 清空菜单并恢复 `modelModal()`（模型列表）或 `providerModal()`（提供商列表）；上下/滚轮用 `moveSelect(..., 2)` 更新 `actionMenuIndex` 并重绘；Enter → `chooseActionMenu(actionMenuIndex)`；其他键忽略。
  - 之后保留原有列表逻辑（模型搜索输入、上下移动、Enter 选择等）。
- `handleListClick` 的 `providerOpen` 分支：`confirmingModelDelete` 时忽略；`actionMenu` 时调用 `chooseActionMenu(hit.index)`；否则保持 `chooseProvider(hit.index)`。`hoverList` 的 `providerOpen` 分支在 `actionMenu` 时更新 `actionMenuIndex` 并重绘动作菜单。

- [ ] **Step 4: 实现提供商与模型删除流程**

- 增加 `async function applyDeletionState(revision: DeletionRevision): Promise<void>`：赋值 `providers`、`modelProfiles`、`activeProfile`、`baseProfile`；`revision.clearOverride` 时清 `sessionOverride = null`；更新 `modelName = activeProfile.model`；若 `revision.deactivated`，刷新状态栏 `set({ type: 'status', status: { model: modelName } })`，再 `await refreshEffortLevels()` 并 `set({ type: 'effort', effort })`。
- `requestDeleteProvider(group)`：
  - `activeInGroup` = 当前 `activeProfile` 已配置且 `sameProvider({ name: activeProfile.provider, baseUrl: activeProfile.baseUrl }, group)`。
  - 若 `activeInGroup && hasModelEnvOverride()`：清空 `actionMenu`、设置 `providerMessage = copy().view.modelPinned`、重绘 `providerModal()`，不做删除。
  - 警告正文：`c.deleteProviderSummary(group.name, group.baseUrl, group.profiles.length, group.profiles.map(p => p.model).join(copy().common.listSeparator))`、`c.deleteProviderKeyWarning`，`activeInGroup` 时加 `c.deleteProviderActiveWarning`。
  - `const confirmed = await confirmDanger(c.deleteProviderTitle(group.name), lines, c.deleteProviderAction(group.name))`；未确认则恢复 `actionMenuModal()`。
  - 确认后 `deletingSelection` 防重入：构造 `deleteProviderRevision({ providers, profiles: modelProfiles, active: activeProfile, base: baseProfile, sessionOverride }, { name: group.name, baseUrl: group.baseUrl })`；调用 `persistDeletion(settings, revision, AbortSignal.timeout(15_000))`；成功后清动作菜单、`await applyDeletionState(revision)`、`await openProviderPicker(c.deleteProviderDeleted(group.name, modelCount, revision.deactivated))`；失败时状态不变，清动作菜单并 `await openProviderPicker(c.deleteProviderFailed(group.name, messageOf(error)))`。`modelCount` 在删除前取 `group.profiles.length`。
- `requestDeleteModel(profile)`：
  - `isCurrent = activeProfile 已配置 && sameModelProfile(profile, activeProfile)`。
  - 若 `isCurrent && hasModelEnvOverride()`：清空 `actionMenu`、设置 `catalogMessage = copy().view.modelPinned`、重绘 `modelModal()`，不进入确认。
  - 否则 `confirmingModelDelete = profile` 并 `modelDeleteConfirmModal(profile)`。
- `deleteModel(profile)`：`deletingSelection` 防重入；构造 `deleteModelRevision(...)`；`persistDeletion` 成功后清动作菜单/确认状态，`await applyDeletionState(revision)`，按 `modelScope` 重新从 `knownProviders()` 找同一提供商组并刷新 `modelScope` 与 `modelChoices`（组不存在时 `modelScope = null` 并用 `knownModelProfiles()`），设置 `catalogMessage = c.deleteModelDeleted(profileLabel(profile), revision.deactivated)`，调用 `modelModal()` 保留当前列表/过滤并让 `providerIndex` 由既有 `clampSelect` 收敛；失败时状态不变，设置 `catalogMessage = c.deleteModelFailed(profileLabel(profile), messageOf(error))` 并重绘 `modelModal()`。
- 在 `requestDeleteProvider` / `deleteModel` 的 `finally` 中复位 `deletingSelection = false`；进入处理前若 `deletingSelection` 已为真直接返回。

- [ ] **Step 5: 验证**

Run: `pnpm typecheck`
Expected: 0 error。

Run: `node --test plugins/channel-terminal/test/providers.test.ts plugins/channel-terminal/test/copy.test.ts`
Expected: PASS。

Run: `git diff -- kernel`
Expected: 无输出。

人工核对（隔离数据根下启动交互终端，准备两个提供商、多个模型）：
- `/provider` 选中已保存提供商按 Enter 出现“编辑 / 删除”，Esc 回到列表；选“编辑”仍打开原表单。
- 删除未使用提供商：警告含模型数和密钥；连续 Enter 确认后列表刷新、提供商与旗下模型消失，其他提供商保留。
- 删除包含当前模型的提供商：警告说明当前模型会停用；确认后状态栏不再显示模型、列表提示用 `/model`；重启后已删项不复活。
- `/model` 选中模型按 Enter 出现“使用 / 删除”，Esc 回到列表；选“使用”仍切换模型。
- 删除非当前模型：列表刷新、只少该项、同一提供商其他模型仍在，重启不复活。
- 删除当前模型：确认一次后该项消失、当前标记消失、状态栏无模型，列表保持打开并提示用 `/model` 选择；重启后不复活。
- 设置 `XATION_BASE_URL` / `XATION_MODEL` 固定当前模型后删除当前项被拒绝并提示先取消环境变量；删除未使用的其他保存项仍成功。

- [ ] **Step 6: 提交**

```bash
git add plugins/channel-terminal/index.ts
git commit -m "feat(channel-terminal): add Enter action menus for providers and models"
```

---

### Task 5: 文档、变更日志与全量门禁

**Files:**
- Modify: `README.md`
- Modify: `CHANGELOG.md`

**Interfaces:**
- Consumes: Task 4 的用户可见行为。
- Produces: 与行为一致的使用说明和变更日志。

- [ ] **Step 1: 更新 README**

在 `/model`（第 97 行附近）和 `/provider`（第 98 行附近）条目补充：在列表中选中已保存项按 Enter 打开动作菜单——模型菜单为“使用 / 删除”，提供商菜单为“编辑 / 删除”；删除模型时若为当前模型会停用并需用 `/model` 重新选择；删除提供商先警告，并连同旗下模型与密钥一起删除，包含当前模型时一并停用。

- [ ] **Step 2: 更新 CHANGELOG**

在 `## 未发布` 下新增一条终端行为变更：`/provider` 与 `/model` 改按 Enter 打开动作菜单，支持删除提供商（连同模型与密钥并警告、包含当前模型则停用）和删除模型（移除发现目录项；当前模型停用并要求手动重选）；只影响终端交互界面，内核与契约无变化。

- [ ] **Step 3: 跑全量门禁**

Run: `pnpm selftest`
Expected: 所有阶段通过，退出码 0；贴出最后几行输出。

Run: `git diff --check`
Expected: 无输出。

Run: `git diff --stat -- kernel`
Expected: 无输出。

- [ ] **Step 4: 提交**

```bash
git add README.md CHANGELOG.md docs/superpowers/
git commit -m "docs(channel-terminal): document provider and model deletion"
```
