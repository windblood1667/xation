# P0 面板焦点、滚动与文案统一 Implementation Plan

> 状态：历史计划（P0 已完成并合入；下方复选框保留原计划格式，未逐项回填）。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 `/config`、`/status`、`/plugins`、`/mcp`、`/context` 共用一套“标签 / 内容”焦点模型，列表跟随光标滚动，弹窗固定为“消息 → 面板 → 输入框”，并把界面提示压到一行。

**Architecture:** 渲染器负责面板几何与滚动：`panelHeight` 表示内容行数，标题/标签/搜索/提示固定，只有内容区滚动；`ensureVisible` 让渲染器把选中项滚进视野。终端插件只维护焦点状态和选中索引，不再自己算偏移。四个信息面板增加 `tabs`/`content` 两态，内容区只读、上下滚动。

**Tech Stack:** TypeScript（ESM、strict）、Node 内置 `node:test`、现有 TUI 渲染器。

**Spec:** `docs/superpowers/specs/2026-12-11-p0-panel-focus-design.md`

## Global Constraints

- 内核与契约零 diff；不新增依赖。
- ESM；禁止 `any`；跨包只走公开入口。
- 测试离线、确定性；不使用 `sleep` 或重试。
- 提交格式 `feat|fix|refactor|test|docs|chore(scope): 描述`。
- 界面提示一行，去掉“可用鼠标”“下一步：……”；错误仍保留“谁失败、失败什么、怎么办”。
- 本次文案范围：`tui/src` 与 `plugins/channel-terminal` 的用户可见字符串；其他插件不动。

## Review Focus

- 长内容滚动时，标题、标签、搜索、提示必须留在原位；只有内容区滚动。
- 80×20 小窗口下，输入框不能被面板挤出屏幕。
- 设置搜索无结果时不能崩，焦点标记仍只能有一个。
- 只有一个标签时左右切换不能出现负数索引或死循环。
- 面板打开时鼠标滚轮只能滚面板内容，不能滚背后的消息。

---

### Task 1: 渲染器面板几何、固定头尾与选中项跟随

**Files:**
- Modify: `tui/src/store.ts:30-43`（`ViewModal`）
- Modify: `tui/src/render.ts:713-899`（`frameLines` 面板部分）
- Test: `tui/test/render.test.ts`

**Interfaces:**
- Consumes: `ViewModal`、`ViewState.scroll`、`selectRows` 现有的 `selectIndices`。
- Produces: `ViewModal.pinned?: number`、`ViewModal.reserve?: number`、`ViewModal.ensureVisible?: number`。`pinned`/`reserve` 是面板顶部/底部固定行数；`ensureVisible` 是要保持可见的列表项索引（对应 `selectIndices` 的值）。

- [ ] **Step 1: 写失败测试**

在 `tui/test/render.test.ts` 末尾追加：

```ts
test('panel: 内容区滚动时标题、标签、搜索和提示固定', () => {
  const terminal = fakeTerminal(80, 24)
  const renderer = createRenderer(terminal, { color: false, layout: { panelHeight: 4 } })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: [
        ...Array.from({ length: 20 }, (_, index) => `row-${index}`),
        '↑↓ 选择 · Esc 关闭',
      ],
      tabs: ['通用', '插件'],
      tabIndex: 0,
      tabFocus: 'content',
      search: '',
      searchPlaceholder: '搜索',
      pinned: 3,
      reserve: 1,
      selectCount: 20,
      ensureVisible: 15,
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('— 设置 —'))
  assert.ok(visible.includes('通用'))
  assert.ok(visible.includes('搜索'))
  assert.ok(visible.includes('↑↓ 选择 · Esc 关闭'))
  assert.ok(visible.includes('row-15'))
  assert.ok(!visible.includes('row-0'))
})

test('panel: panelHeight 表示内容行数', () => {
  const terminal = fakeTerminal(80, 24)
  const renderer = createRenderer(terminal, { color: false, layout: { panelHeight: 4 } })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '面板',
      lines: Array.from({ length: 20 }, (_, index) => `row-${index}`),
      pinned: 1,
    },
  })
  renderer.render(state)

  const visible = stripControl(terminal.output())
  assert.ok(visible.includes('row-0'))
  assert.ok(visible.includes('row-3'))
  assert.ok(!visible.includes('row-4'))
})

test('panel: 80×20 下弹窗不会挤掉输入框', () => {
  const terminal = fakeTerminal(80, 20)
  const renderer = createRenderer(terminal, { color: false, layout: { panelHeight: 8 } })
  let state = initialState('fullscreen')
  state = applyEvent(state, { type: 'user', text: '消息' })
  state = applyEvent(state, {
    type: 'modal',
    modal: {
      title: '设置',
      lines: Array.from({ length: 20 }, (_, index) => `row-${index}`),
      tabs: ['通用'],
      tabFocus: 'content',
      pinned: 3,
      reserve: 1,
      selectCount: 20,
      ensureVisible: 10,
    },
  })
  renderer.render(state)
  assert.ok(stripControl(terminal.output()).includes('╭'))
})

test('panel: 内容聚焦时标题显示 ▸，标签聚焦时不显示', () => {
  const content = fakeTerminal(80, 18)
  const contentRenderer = createRenderer(content, { color: false })
  let contentState = initialState('fullscreen')
  contentState = applyEvent(contentState, {
    type: 'modal',
    modal: {
      title: '状态',
      lines: ['内容'],
      tabs: ['概览', '版本'],
      tabIndex: 0,
      tabFocus: 'content',
      pinned: 2,
    },
  })
  contentRenderer.render(contentState)
  assert.ok(stripControl(content.output()).includes('▸ — 状态 —'))

  const tabs = fakeTerminal(80, 18)
  const tabsRenderer = createRenderer(tabs, { color: false })
  let tabsState = initialState('fullscreen')
  tabsState = applyEvent(tabsState, {
    type: 'modal',
    modal: {
      title: '状态',
      lines: ['内容'],
      tabs: ['概览', '版本'],
      tabIndex: 0,
      tabFocus: 'tabs',
      pinned: 2,
    },
  })
  tabsRenderer.render(tabsState)
  assert.ok(!stripControl(tabs.output()).includes('▸'))
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tui/test/render.test.ts`
Expected: 新增用例失败（`pinned`/`reserve`/`ensureVisible` 未生效，`▸` 未出现）。

- [ ] **Step 3: 扩展 `ViewModal`**

在 `tui/src/store.ts` 的 `ViewModal` 中追加：

```ts
  readonly pinned?: number
  readonly reserve?: number
  readonly ensureVisible?: number
```

- [ ] **Step 4: 改渲染器面板几何**

在 `tui/src/render.ts` 的 `frameLines` 中：

1. 去掉标签行后的空行：`panelLines.push(\` ${parts.join(' ')}\`)`（不再 push `''`）。
2. 去掉搜索行后的空行：`panelLines.push(\`  ${theme.accent('/')} ...\`)`（不再 push `''`）。
3. 标题前按焦点加标记：

```ts
const marker =
  modal.tabFocus === 'content' && (modal.selectCount ?? 0) === 0 ? theme.accent('▸ ') : ''
panelLines.push(`${marker}${theme.accent(`— ${modal.title} —`)}`)
```

4. 用下面的逻辑替换原 `panelHeight` 与面板输出块（保留 `lines` 已有的消息区计算）：

```ts
const maxPanel = Math.max(
  1,
  height - 3 - bottomHeight - (hasBusyLine ? 1 : 0) - visibleSuggestions - 1,
)
let pinned = 0
let reserve = 0
let bodyHeight = 0
if (modal !== null) {
  const chrome =
    1 +
    (modal.tabs !== undefined && modal.tabs.length > 0 ? 1 : 0) +
    (modal.search !== undefined ? 1 : 0)
  pinned = Math.max(0, Math.min(modal.pinned ?? chrome, panelLines.length))
  reserve = Math.max(0, Math.min(modal.reserve ?? 0, panelLines.length - pinned))
  if (pinned + reserve + 1 > maxPanel) {
    reserve = Math.max(0, Math.min(reserve, maxPanel - pinned - 1))
    if (pinned + reserve + 1 > maxPanel) pinned = Math.max(0, maxPanel - reserve - 1)
  }
  bodyHeight = Math.max(
    1,
    Math.min(Math.max(1, layout.panelHeight), maxPanel - pinned - reserve),
  )
}
const panelHeight = pinned + bodyHeight + reserve
```

`baseHeight` 继续用 `panelHeight`。

5. 面板输出改为固定头尾 + 窗口化内容：

```ts
if (modal !== null) {
  const headerLines = panelLines.slice(0, pinned)
  const footerLines = panelLines.slice(panelLines.length - reserve)
  const bodyLines = panelLines.slice(pinned, panelLines.length - reserve)
  const bodyMaxScroll = Math.max(0, bodyLines.length - bodyHeight)
  let bodyOffset = Math.min(state.scroll, bodyMaxScroll)
  if (modal.ensureVisible !== undefined) {
    const span = modalSelectSpans.find((item) => item.index === modal.ensureVisible)
    if (span !== undefined) {
      const start = span.start - pinned
      const end = span.end - pinned
      if (start < bodyOffset) bodyOffset = start
      else if (end > bodyOffset + bodyHeight) bodyOffset = end - bodyHeight
      bodyOffset = Math.max(0, Math.min(bodyOffset, bodyMaxScroll))
    }
  }

  const panelStartRow = lines.length + 1
  for (const line of headerLines) lines.push(line)
  const bodyStartRow = lines.length + 1
  for (let index = 0; index < bodyHeight; index += 1) {
    lines.push(bodyLines[bodyOffset + index] ?? '')
  }
  for (const line of footerLines) lines.push(line)

  scrollbarSpans.push({
    row: bodyStartRow,
    height: bodyHeight,
    total: bodyLines.length,
    offset: bodyOffset,
  })

  for (const tab of tabSpans) {
    if (tab.start < 0 || tab.start >= pinned) continue
    tabHits.push({
      index: tab.index,
      start: tab.begin,
      end: tab.end,
      row: panelStartRow + tab.start,
    })
  }
  for (const span of modalSelectSpans) {
    const local = span.start - pinned - bodyOffset
    if (local < 0 || local >= bodyHeight) continue
    listHits.push({ area: 'modal', index: span.index, row: bodyStartRow + local })
  }
  if (searchRow > 0) {
    searchRow = searchRow < pinned ? panelStartRow + searchRow : 0
  }
}
```

- [ ] **Step 5: 运行测试确认通过**

Run: `node --test tui/test/render.test.ts`
Expected: 全部 PASS。

- [ ] **Step 6: 提交**

```bash
git add tui/src/store.ts tui/src/render.ts tui/test/render.test.ts
git commit -m "feat(tui): pin panel chrome and keep selected rows visible"
```

---

### Task 2: 终端界面提示去噪

**Files:**
- Modify: `tui/src/render.ts:502-524, 549, 567, 621`
- Test: `tui/test/render.test.ts`

**Interfaces:**
- Consumes: `shortcutLine`、`setupLines` 的现有输出。
- Produces: 同样的布局，不再出现“可用鼠标”。

- [ ] **Step 1: 写失败测试**

追加：

```ts
test('hints: 底部提示不再出现“可用鼠标”', () => {
  const terminal = fakeTerminal(80, 18)
  const renderer = createRenderer(terminal, { color: false })
  let state = initialState('fullscreen')
  state = applyEvent(state, {
    type: 'setup',
    setup: {
      phase: 'trust',
      presets: [],
      presetIndex: 0,
      fields: [],
      fieldIndex: 0,
      message: '/tmp/project',
    },
  })
  renderer.render(state)
  assert.ok(!stripControl(terminal.output()).includes('可用鼠标'))
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tui/test/render.test.ts`
Expected: 新用例 FAIL（输出含“可用鼠标”）。

- [ ] **Step 3: 改文案**

- `askRight` 改为空串 `''`，并删除对应右侧拼接（保留左侧提示）。
- 三处 setup 提示去掉 ` · 可用鼠标`。
- 凭据页 `'Enter 下一步 · Esc 返回'` 改为 `'Enter 继续 · Esc 返回'`。
- 底部通用提示保持现有按键，不新增解释。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tui/test/render.test.ts`
Expected: 全部 PASS。

- [ ] **Step 5: 提交**

```bash
git add tui/src/render.ts tui/test/render.test.ts
git commit -m "refactor(tui): drop redundant mouse hints"
```

---

### Task 3: `/config` 焦点与跟随滚动

**Files:**
- Modify: `plugins/channel-terminal/index.ts:1866-1934`（`panelScrollFor`、`settingsModal`）
- Modify: `plugins/channel-terminal/index.ts:3108-3234`（`handleSettingsKey`）
- Test: `tui/test/render.test.ts`（Task 1 已覆盖渲染器跟随）

**Interfaces:**
- Consumes: `ViewModal.pinned`、`ViewModal.reserve`、`ViewModal.ensureVisible`。
- Produces: 设置面板固定 `pinned: 3`（标题 + 标签 + 搜索）、`reserve: 1`（提示）、`ensureVisible: settingsIndex`。

- [ ] **Step 1: 删除插件侧滚动计算**

删除 `panelScrollFor` 函数与 `settingsModal()` 里的 `set({ type: 'scroll', ... })`。

- [ ] **Step 2: 改 `settingsModal` 的面板负载**

- `lines` 改为 `[...rows.map((row) => row.text), hint]`（去掉中间空行）。
- `modal` 增加 `pinned: 3, reserve: 1, ensureVisible: settingsIndex`。
- 提示改为：
  - 编辑：`'Enter 保存 · Esc 取消'`
  - 标签：`'←→ 标签 · ↓ 进列表 · / 搜索 · Esc 关闭'`
  - 搜索：`'输入筛选 · Enter 进列表 · Esc 退出'`
  - 内容：`'↑↓ 选择 · ←→ 改值 · Enter 编辑 · ↑ 回标签 · / 搜索 · Esc 关闭'`

- [ ] **Step 3: 改标签区按键**

`handleSettingsKey` 的 `settingsFocus === 'tabs'` 分支改为：

```ts
if (key.type === 'left') {
  settingsTab = (settingsTab + tabCount - 1) % tabCount
  settingsIndex = 0
  settingsModal()
  return
}
if (key.type === 'right') {
  settingsTab = (settingsTab + 1) % tabCount
  settingsIndex = 0
  settingsModal()
  return
}
if (key.type === 'down' || key.type === 'enter' || key.type === 'shift-tab') {
  settingsFocus = 'content'
  settingsModal()
  return
}
return
```

删除标签区用 `up`/`down` 切标签的逻辑；`up` 在标签区不响应。内容区保持现有：首项 `↑` 回标签、`Shift+Tab` 回标签、左右改值、Enter 编辑。

- [ ] **Step 4: 类型检查**

Run: `pnpm typecheck`
Expected: 0 error。

- [ ] **Step 5: 提交**

```bash
git add plugins/channel-terminal/index.ts
git commit -m "feat(channel): unify config tab and content focus"
```

---

### Task 4: 四个信息面板的焦点模型

**Files:**
- Modify: `plugins/channel-terminal/index.ts:1338-1349`（新增 `infoFocus`）
- Modify: `plugins/channel-terminal/index.ts:2011-2265`（status/plugins/mcp/context）
- Modify: `plugins/channel-terminal/index.ts:2267-2296`（`selectPanelTab`）
- Modify: `plugins/channel-terminal/index.ts:4300-4316`（滚轮）

**Interfaces:**
- Consumes: `ViewModal.pinned`、`ViewModal.reserve`、`ViewModal.tabFocus`、`ViewState.scroll`。
- Produces: `let infoFocus: 'tabs' | 'content' = 'tabs'`；四个面板固定 `pinned: 2`、`reserve: 1`。

- [ ] **Step 1: 加焦点状态**

在 `let statusOpen = false` 附近加：

```ts
let infoFocus: 'tabs' | 'content' = 'tabs'
```

- [ ] **Step 2: 改四个面板的渲染**

以 `statusModal` 为例（其余三个同形）：

```ts
function statusModal(): void {
  const tabs = ['概览', '版本']
  statusIndex = clampSelect(statusIndex, tabs.length)
  const detail = statusTexts[statusIndex] ?? '没有内容'
  const hint =
    infoFocus === 'tabs'
      ? '←→ 切标签 · ↓ 进内容 · Esc 关闭'
      : '↑↓ 滚动 · ↑ 回标签 · Enter 刷新 · Esc 关闭'
  set({
    type: 'modal',
    modal: {
      title: '状态',
      lines: [...detail.split('\n'), hint],
      tabs,
      tabIndex: statusIndex,
      tabFocus: infoFocus,
      pinned: 2,
      reserve: 1,
    },
  })
  statusOpen = true
}
```

`pluginsModal`、`mcpModal`、`contextModal` 同样加 `tabFocus: infoFocus`、`pinned: 2`、`reserve: 1`，并把提示换成上面两句。删除它们里的 `set({ type: 'scroll', scroll: 0 })`。

- [ ] **Step 3: 拆出加载函数，刷新不重置焦点**

把 `openStatus` 里的数据读取部分抽成 `loadStatus`：

```ts
async function loadStatus(): Promise<void> {
  try {
    const [overview, version] = await Promise.all([
      executeCommand('/status', async () => true),
      executeCommand('/version', async () => true),
    ])
    statusTexts = [overview ?? '状态不可用', version ?? '版本不可用']
    if (statusOpen) statusModal()
  } catch (error) {
    statusTexts = [`读取状态失败：${messageOf(error)}`]
    if (statusOpen) statusModal()
  }
}

async function openStatus(startIndex = 0): Promise<void> {
  statusOpen = true
  statusIndex = startIndex
  infoFocus = 'tabs'
  statusTexts = []
  set({ type: 'scroll', scroll: 0 })
  set({ type: 'modal', modal: { title: '状态', lines: ['读取状态…'] } })
  await loadStatus()
}
```

`openPlugins`/`openMcp`/`openContext` 同样拆出 `loadPlugins`/`loadMcp`/`loadContext`；`open*` 里设置 `infoFocus = 'tabs'` 与 `scroll: 0`，加载函数只更新数据并重绘。

- [ ] **Step 4: 改按键处理**

在 `handleStatusKey` 前加一个共用函数（四个面板都用它）：

```ts
function handleInfoPanelKey(
  key: Key,
  binding: {
    readonly count: number
    readonly index: () => number
    readonly setIndex: (index: number) => void
    readonly render: () => void
    readonly close: () => void
    readonly refresh: () => void
  },
): void {
  if (key.type === 'escape') {
    binding.close()
    return
  }

  if (infoFocus === 'tabs') {
    if (key.type === 'left') {
      binding.setIndex((binding.index() + binding.count - 1) % binding.count)
      set({ type: 'scroll', scroll: 0 })
      binding.render()
      return
    }
    if (key.type === 'right') {
      binding.setIndex((binding.index() + 1) % binding.count)
      set({ type: 'scroll', scroll: 0 })
      binding.render()
      return
    }
    if (key.type === 'down' || key.type === 'enter' || key.type === 'shift-tab') {
      infoFocus = 'content'
      binding.render()
      return
    }
    return
  }

  if (key.type === 'shift-tab') {
    infoFocus = 'tabs'
    set({ type: 'scroll', scroll: 0 })
    binding.render()
    return
  }
  if (key.type === 'up') {
    if (state.scroll === 0) {
      infoFocus = 'tabs'
      binding.render()
    } else {
      set({ type: 'scroll', scroll: state.scroll - 1 })
    }
    return
  }
  if (key.type === 'down') {
    set({ type: 'scroll', scroll: state.scroll + 1 })
    return
  }
  if (key.type === 'pageup') {
    set({ type: 'scroll', scroll: state.scroll + 5 })
    return
  }
  if (key.type === 'pagedown') {
    set({ type: 'scroll', scroll: Math.max(0, state.scroll - 5) })
    return
  }
  if (key.type === 'enter') {
    binding.refresh()
    return
  }
}
```

四个 `handle*Key` 变成：

```ts
function handleStatusKey(key: Key): void {
  handleInfoPanelKey(key, {
    count: 2,
    index: () => statusIndex,
    setIndex: (index) => { statusIndex = index },
    render: statusModal,
    close: () => { statusOpen = false; set({ type: 'modal', modal: null }) },
    refresh: () => { void loadStatus() },
  })
}

function handlePluginsKey(key: Key): void {
  handleInfoPanelKey(key, {
    count: 3,
    index: () => pluginsIndex,
    setIndex: (index) => { pluginsIndex = index },
    render: pluginsModal,
    close: () => { pluginsOpen = false; set({ type: 'modal', modal: null }) },
    refresh: () => { void loadPlugins() },
  })
}

function handleMcpKey(key: Key): void {
  handleInfoPanelKey(key, {
    count: 4,
    index: () => mcpIndex,
    setIndex: (index) => { mcpIndex = index },
    render: mcpModal,
    close: () => { mcpOpen = false; set({ type: 'modal', modal: null }) },
    refresh: () => { void loadMcp() },
  })
}

function handleContextKey(key: Key): void {
  handleInfoPanelKey(key, {
    count: 2,
    index: () => contextIndex,
    setIndex: (index) => { contextIndex = index },
    render: contextModal,
    close: () => { contextOpen = false; set({ type: 'modal', modal: null }) },
    refresh: () => { void loadContext() },
  })
}
```

内容区左右不响应（共用函数里没有 left/right 分支）。

- [ ] **Step 5: 鼠标切标签回到标签区**

`selectPanelTab` 中四个信息面板分支加：

```ts
infoFocus = 'tabs'
set({ type: 'scroll', scroll: 0 })
```

设置面板分支保持 `settingsFocus = 'tabs'`。

- [ ] **Step 6: 滚轮滚面板内容**

在 `handleKey` 的 `key.type === 'wheel'` 分支最前面加：

```ts
if (
  state.modal !== null &&
  infoFocus === 'content' &&
  (statusOpen || pluginsOpen || mcpOpen || contextOpen)
) {
  const step = 3
  set({
    type: 'scroll',
    scroll:
      key.direction === 'up'
        ? state.scroll + step
        : Math.max(0, state.scroll - step),
  })
  return
}
```

- [ ] **Step 7: 手动冒烟（80×20 终端）**

在一个真实 TTY 里启动应用，依次检查：
- `/status` 打开时当前标签反色，标题没有 `▸`。
- `↓` 进内容后标签变普通高亮、标题出现 `▸`；`↑` 回到标签。
- 只有一个标签的面板按 `←`/`→` 仍停在原标签，不报错。
- 内容区滚轮只滚面板内容，背后的消息区不动。

Expected: 以上行为一致。

- [ ] **Step 8: 类型检查**

Run: `pnpm typecheck`
Expected: 0 error。

- [ ] **Step 9: 提交**

```bash
git add plugins/channel-terminal/index.ts
git commit -m "feat(channel): give info panels a tab and content focus"
```

---

### Task 5: 会话、回退、提供商、存储跟随光标

**Files:**
- Modify: `plugins/channel-terminal/index.ts:2324-2362`（`sessionsModal`）
- Modify: `plugins/channel-terminal/index.ts:2482-2518`（`handleSessionsKey`）
- Modify: `plugins/channel-terminal/index.ts:2526-2546`（`rewindModal`）
- Modify: `plugins/channel-terminal/index.ts:2585-2604`（`rewindActionModal`）
- Modify: `plugins/channel-terminal/index.ts:2764-2788`（`storageModal`）
- Modify: `plugins/channel-terminal/index.ts:2913-2936`（`providerModal`）
- Modify: `plugins/channel-terminal/index.ts:4053-4071`（`dangerModal`）

**Interfaces:**
- Consumes: `ViewModal.ensureVisible`、`pinned`、`reserve`。
- Produces: 所有列表 `selectCount` 与 `ensureVisible` 成对出现；提示各一行。

- [ ] **Step 1: 会话列表**

` sessionsModal`：
- 删除 `const limit = ...` 与 `selectRows` 的 `height: limit`。
- `lines` 改为 `[...rows.map((row) => row.text), hint]`。
- 删除 `set({ type: 'scroll', scroll: 0 })`。
- `modal` 增加 `pinned: 2, reserve: 1, ensureVisible: sessionIndex`。
- 提示：搜索中 `'输入筛选 · Enter 进列表 · Esc 退出'`；否则 `'↑↓ 选择 · Enter 恢复 · / 搜索 · Esc 关闭'`。

- [ ] **Step 2: 回退、回退方式、存储、提供商**

四个 modal：
- `lines` 去掉中间空行，直接把提示放最后。
- `modal` 增加 `pinned: 1, reserve: 1, ensureVisible: <对应索引>`。
- 删除 `set({ type: 'scroll', scroll: 0 })`。
- 提示改为：
  - 回退：`'↑↓ 选择 · Enter 继续 · Esc 关闭'`
  - 回退方式：`'↑↓ 选择 · Enter 执行 · Esc 返回'`
  - 存储：`'↑↓ 选择 · Enter 确认 · Esc 取消'`
  - 提供商：`'↑↓ 选择 · Enter 选择 · Esc 关闭'`

- [ ] **Step 3: 危险确认**

`dangerModal`：
- `lines` 去掉中间空行：`[...dangerApproval.lines, \`再按 ${remaining} 次 Enter 确认 ${dangerApproval.action} · Esc 取消\`]`。
- `modal` 增加 `pinned: 1, reserve: 1`。
- `selected`/`dangerLines` 保持不变。

- [ ] **Step 4: 类型检查**

Run: `pnpm typecheck`
Expected: 0 error。

- [ ] **Step 5: 提交**

```bash
git add plugins/channel-terminal/index.ts
git commit -m "fix(channel): keep list selection visible in every panel"
```

---

### Task 6: 终端插件文案清理

**Files:**
- Modify: `plugins/channel-terminal/index.ts`
- Modify: `plugins/channel-terminal/connectivity.ts`
- Modify: `plugins/channel-terminal/recap-model.ts`
- Modify: `plugins/channel-terminal/init.ts`
- Modify: `plugins/channel-terminal/config.ts`
- Modify: `plugins/channel-terminal/marketplace.ts`
- Modify: `plugins/channel-terminal/plans.ts`
- Test: `plugins/channel-terminal/test/recap-model.test.ts`

**Interfaces:**
- Consumes: 无。
- Produces: 用户可见文案不再有 `下一步：` 与 `可用鼠标`；错误句仍保留动作建议。

> 文案是给人看的散文，不用源码扫描测试（`writing-good-tests.md` 明确反对 grep 源码）。行为测试放在现有错误路径里：缺配置时仍能读到“怎么办”。

- [ ] **Step 1: 更新现有行为断言**

在 `plugins/channel-terminal/test/recap-model.test.ts` 里，把断言 `/下一步/` 的用例改为断言动作关键词（例如 `/settings/` 或 `/检查/`），测试名同步改成“地址或模型缺失时给出动作”。

- [ ] **Step 2: 运行测试确认仍通过（改文案前）**

Run: `node --test plugins/channel-terminal/test/recap-model.test.ts`
Expected: PASS。此时断言的是动作关键词，文案还没改。

- [ ] **Step 3: 清理**

- 全包把 `。下一步：` 改为 `；`，保留后面的动作建议。
- 括号里的 `（下一步：xxx）` 改为 `（xxx）`。
- 删除所有 `可用鼠标`，以及只为它存在的空白拼接。
- 成功/信息类长句改成“动作 + 目的”，例如：
  - `已选择提供商 X。下一步：/connect 设置密钥并测试连接` → `已选择提供商 X；/connect 设置密钥`
  - `没有安装会话存储插件。下一步：安装 session-jsonl 或 session-tree` → `没有安装会话存储插件：安装 session-jsonl 或 session-tree`
- 不改错误里的“谁失败、失败什么、怎么办”三段结构。

- [ ] **Step 4: 运行相关测试**

Run: `node --test plugins/channel-terminal/test/*.test.ts`
Expected: 全部 PASS。

- [ ] **Step 5: 提交**

```bash
git add plugins/channel-terminal
git commit -m "refactor(channel): shorten tui copy and drop next-step phrasing"
```

---

### Task 7: 配置档位、更新日志与全量验证

**Files:**
- Modify: `plugins/channel-terminal/test/config.test.ts`
- Modify: `CHANGELOG.md:3-17`

**Interfaces:**
- Consumes: `parseTuiConfig`。
- Produces: `panelHeight` 6/8/12/16 都有用例。

- [ ] **Step 1: 写配置测试**

在 `config.test.ts` 追加：

```ts
test('config.panelHeight.6: 小窗口弹窗行数', () => {
  const { config } = parseTuiConfig({ panelHeight: 6 })
  assert.equal(config.panelHeight, 6)
})

test('config.panelHeight.16: 大窗口弹窗行数', () => {
  const { config } = parseTuiConfig({ panelHeight: 16 })
  assert.equal(config.panelHeight, 16)
})
```

- [ ] **Step 2: 运行配置测试**

Run: `node --test plugins/channel-terminal/test/config.test.ts`
Expected: PASS。

- [ ] **Step 3: 更新 CHANGELOG**

在“未发布 / 新增”里补一条，写明：`/config` 与四个信息面板统一标签/内容焦点、列表跟随光标、面板固定头尾、提示压到一行。

- [ ] **Step 4: 全量测试与类型检查**

Run: `pnpm typecheck`
Expected: 0 error。

Run: `pnpm test`
Expected: 全部 PASS。

- [ ] **Step 5: 运行 selftest**

Run: `pnpm selftest`
Expected: 全绿；记录最后几行输出用于交付摘要。

- [ ] **Step 6: 提交**

```bash
git add plugins/channel-terminal/test/config.test.ts CHANGELOG.md
git commit -m "test(channel): cover panel height presets and document focus model"
```
