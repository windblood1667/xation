<p align="center">
  <img src="../site/mark.svg" alt="Xation" width="40">
</p>

<h1 align="center">Terminal Themes &amp; Components</h1>

<p align="center">
  <strong>English</strong> · <a href="terminal-themes.zh-CN.md">简体中文</a>
</p>

---

Terminal themes are data, not scripts. A theme controls where and how registered components render; components own their content, hit areas, and actions. `channel-terminal` never branches on `margin` or concrete widget names.

## Files & Selection

Theme JSON files live in:

- `plugins/channel-terminal/themes/<name>.json`: built-in themes.
- `~/.xation/themes/<name>.json`: user themes.

Set `theme` in `~/.xation/tui.json` or switch via `/settings`. Built-in themes: `margin`, `margin-dark` (default), `margin-light`, `top-input`, `right-input`, and `workspace`. A non-empty `themeFile` loads that path directly. Themes can reuse another theme's palette:

```json
{
  "version": 1,
  "name": "right-input",
  "palette": "margin-dark",
  "root": {}
}
```

## Layout Nodes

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

- `column`: vertical stack.
- `row`: horizontal stack.
- `split`: switches between `wide` and `narrow` based on `when.minWidth`.
- `component`: references a registered component; `grow` distributes remaining space, `width` / `height` set fixed sizes or `"auto"`.
- `line`: single-line text template supporting `{fill}`, `{session}`, `{cwd}`, `{model}`, `{mode}`, `{effort}`, `{tokens}`, `{context}`, and plugin-registered `{owner.variable}`.
- Message `direction: "forward" | "reverse"` controls turn order while keeping intra-turn tree structure intact.

Currently `channel-terminal` registers: `transcript`, `composer`, `statusline`, `message-gap`, `panel`, `back-to-bottom`, `suggestions`, `ask`, `shortcuts`, `session`, and `notification`.

## Plugin Components

Other plugins register components and variables via the `ui` capability without the terminal importing their implementation:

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

Any theme can place `my-plugin.panel` anywhere in its layout. Clicks route back through `ui.invoke` and `ui-hub` to the owning plugin. When a plugin disconnects, `watchOwner` ends and its components and variables are cleaned up. Both `usage-calendar` and `job-runner` provide live components combined in `plugins/channel-terminal/themes/workspace.json`.

## Compatibility Guarantee

Margin's default layout is described in data, but rendered output must match the pre-theme baseline line-for-line: tree nodes, branch lines, ANSI colors, scrollbars, tool cards, popups, and click hit regions. `tui/test/margin-baseline.test.ts` pins the baseline; `tui/test/theme-layout.test.ts` verifies top-input, right-input, narrow split switching, reversed messages, and component click regions.
