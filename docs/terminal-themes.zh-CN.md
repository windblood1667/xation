<p align="center">
  <img src="../site/mark.svg" alt="Xation" width="40">
</p>

<h1 align="center">终端主题与组件</h1>

<p align="center">
  <a href="terminal-themes.md">English</a> · <strong>简体中文</strong>
</p>

---

终端主题是数据，不是脚本。主题决定已注册组件的位置、大小和外观；组件决定内容、点击区域和动作。`channel-terminal` 不按 `margin` 或具体控件名写分支。

## 文件与选择

主题 JSON 可放在：

- `plugins/channel-terminal/themes/<name>.json`：插件自带主题。
- `~/.xation/themes/<name>.json`：用户主题。

`~/.xation/tui.json` 的 `theme` 填主题名即可，也可以在 `/settings` 的主题项里切换。插件自带主题有 `margin`、`margin-dark`（默认）、`margin-light`、`top-input`、`right-input`、`workspace`。`themeFile` 非空时直接使用该路径。主题可以引用另一个主题的配色：

```json
{
  "version": 1,
  "name": "right-input",
  "palette": "margin-dark",
  "root": {}
}
```

## 布局节点

```json
{
  "version": 1,
  "name": "my-theme",
  "root": {
    "type": "split",
    "when": { "minWidth": 90 },
    "wide": {
      "type": "row",
      "children": [
        { "type": "component", "component": "transcript", "grow": 1 },
        { "type": "component", "component": "composer", "width": 38, "height": "auto" }
      ]
    },
    "narrow": {
      "type": "column",
      "children": [
        { "type": "component", "component": "composer", "height": "auto" },
        { "type": "component", "component": "transcript", "grow": 1 }
      ]
    }
  }
}
```

- `column`：上下排列。
- `row`：左右排列。
- `split`：根据 `when.minWidth` 在 `wide` 与 `narrow` 之间切换。
- `component`：引用代码中注册的组件；`grow` 分配剩余空间，`width` / `height` 指定固定尺寸或 `"auto"`。
- `line`：一行文字模板，支持 `{fill}`、`{session}`、`{cwd}`、`{model}`、`{mode}`、`{effort}`、`{tokens}`、`{context}`，以及插件注册的 `{owner.variable}`。
- 消息组件的 `direction: "forward" | "reverse"` 控制轮次顺序；轮次内部的树结构保持不变。

当前 `channel-terminal` 注册的组件包括 `transcript`、`composer`、`statusline`、`message-gap`、`panel`、`back-to-bottom`、`suggestions`、`ask`、`shortcuts`、`session` 和 `notification`。组件名只出现在注册代码和主题数据中，渲染器按注册表查找。

## 插件组件

其他插件通过 `ui` 能力在代码中注册组件和变量，终端不导入插件实现：

```ts
await ui.call('registerComponent', {
  owner: 'my-plugin',
  component: {
    id: 'my-plugin.panel',
    title: 'My panel',
    body: 'Current state',
    actions: [{ id: 'refresh', label: 'Refresh' }],
  },
})
```

主题引用 `my-plugin.panel` 即可放到任意布局位置。点击操作由终端发回 `ui.invoke`，`ui-hub` 再交给所属插件；插件断开时 `watchOwner` 连接结束，它的组件和变量会被清理。当前 `usage-calendar` 和 `job-runner` 各提供一份真实组件，`plugins/channel-terminal/themes/workspace.json` 展示了它们的组合。

## 兼容约定

Margin 的默认布局由数据文件描述，但渲染结果必须与主题化前逐行一致：树节点、分支线、ANSI 颜色、滚动条、工具卡片、弹窗和点击命中都不因主题化而变化。`tui/test/margin-baseline.test.ts` 固定旧输出；`tui/test/theme-layout.test.ts` 验证顶部输入、右侧输入、窄屏切换、消息逆序和组件点击区域。
