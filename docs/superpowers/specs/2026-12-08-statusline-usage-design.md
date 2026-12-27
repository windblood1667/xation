# 状态栏、真实用量与界面设置

> 历史设计（2026-12-08）。后续已扩展：effort 档位加入 `xhigh/max`，状态栏与 `/context` 展示真实用量，`/settings` 也管理主题、语言等界面项；当前行为以 `README.md` 为准。

## 目标

1. 模型插件回报真实用量（输入 / 输出 token、上下文窗口），loop 转发，状态栏显示真实上下文百分比与会话 token。
2. 增加思考强度（effort）设置：默认关闭；开启后映射到两个真模型实现；状态栏显示。
3. 状态栏按优先级装箱：上下文 → effort → token → 模型；模式固定在左侧。
4. 鼠标点击状态栏：点模式循环四模式，点模型打开设置页。
5. `/settings` 打开界面内设置页，修改后立即写回插件自己的 `tui.json` 并生效；`/config` 仍打印路径与值。
6. `Shift+Tab` 循环 `manual → acceptEdits → plan → auto`。
7. 首次进入且模型未配置时，启动即引导配置，并提供提供商预设。
8. `Working` 用主题色；`Worked` 深灰。

## 契约

各相关插件自带的 `contracts/chat-model` 副本：

- `EffortLevel = 'low' | 'medium' | 'high'`
- `ModelRequest.effort?: EffortLevel`
- `ModelChunk` 新增 `{ type: 'usage'; inputTokens; outputTokens; contextWindow }`
- 一致性测试：两个真实现与回声实现都必须产出 usage；effort 必须出现在请求体映射中。

## 插件

- `model-openai`：请求带 `reasoning_effort`（仅 effort 有值）；请求 `stream_options.include_usage`；解析最终 usage；窗口大小取 `XATION_CONTEXT_WINDOW`，默认 128000。
- `model-anthropic`：effort 映射 thinking budget（low 1024 / medium 2048 / high 3072），默认不加；解析 message_start / message_delta 用量；窗口取 `XATION_CONTEXT_WINDOW`，默认 200000。
- `model-echo`：按字符估算 usage，窗口 128000。
- `loop-basic`：turn 事件转发 usage；把 effort 透传给模型；会话级累计 input+output。

## 界面

- store：`contextPct`、`effort`、`sessionTokens`、设置页状态。
- render：状态栏装箱、CC 配色图标、鼠标热区、设置页高亮、Working 主题色、Worked 深灰。
- keys：`Shift+Tab`、SGR 鼠标点击。
- channel：设置页状态机、写回 tui.json、`/settings`、`/effort`、启动引导。
- `/config` 保留。

## 证据

- `pnpm typecheck`
- 单测：契约一致性、两个 provider、渲染、配置
- `node tools/selftest.ts` 全绿
- 伪终端跑发行版：`/settings`、Shift+Tab、状态栏、鼠标点击
