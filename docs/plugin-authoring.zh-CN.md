<p align="center">
  <img src="../site/mark.svg" alt="Xation" width="40">
</p>

<h1 align="center">写一个插件</h1>

<p align="center">
  <a href="plugin-authoring.md">English</a> · <strong>简体中文</strong>
</p>

---

五分钟版本：复制 `examples/hello/` 到 `plugins/`，改名字，跑起来。

## 一个插件是什么

一个目录，最少两样东西：

```
plugins/hello/
├── manifest.json   # 身份证与依赖声明
├── index.ts        # 入口
└── contracts/      # 可选：本插件配套的契约副本
```

`manifest.json`：

```json
{
  "name": "hello",
  "version": "0.0.1",
  "main": "index.ts",
  "requires": { "model-router": "^0.1.0" }
}
```

- `requires`：硬依赖的插件名（或内核唯一内置服务 `host`）与版本范围；启动时不满足会直接拒绝。
- `optionalRequires`：可选插件名；装了就绑定并参与排序，没装就跳过，消费者用 `runtime.has(插件名)` 或 `available()` 判断。
- `console`：接管终端标准输入输出的控制台插件设为 `true`；内核会在所有立即启动的门面注册插件就绪后拉起它。

内核不再维护 `provides` / 能力名登记簿。多个实现需要共享同一份契约时（模型、工具、会话、命令），通过 `attachToHub` 主动注册到对应门面插件（`model-router`、`tool-hub`、`session-router`、`command-hub`），或编写独立翻译/适配插件桥接。

## 入口

```ts
import { serve } from '../../sdk/src/index.ts'

await serve({
  name: 'hello',
  version: '0.0.1',
  methods: {
    hello: (payload) => ({ text: `你好` }),
  },
})
```

`serve` 会开一个本地端点、连上宿主的控制通道、完成握手；这些你都不用管。

方法可以返回一个值，也可以返回一个异步生成器（流式）：

```ts
async *stream(payload) {
  yield { type: 'text', text: '你' }
  yield { type: 'text', text: '好' }
}
```

## 调用别的插件

```ts
const runtime = await serve({ ... })
const model = runtime.client('model-router')

for await (const chunk of model.stream('stream', { messages: [...] })) {
  // ...
}
```

直接声明并绑定你测试过的具体插件名（或门面插件名）。如果要接入替代后端而不改调用方，把它主动登记到门面插件（`model-router`、`tool-hub`、`session-router`、`command-hub`），或写一个小型转换/适配插件。

## 配套契约

和其他插件互换实现时，把对应契约放进本插件自己的 `contracts/<契约名>/`。契约包含消息形状、行为说明和一致性断言；源码只从本插件目录引用它，不寻找仓库级公共契约目录。

- 只有一个实现时，可以先把约定留在插件自己的 API 里。
- 出现第二个真实实现或第三个独立消费者时，每个相关插件各自携带同一份配套契约，并把一致性测试放在本插件的 `test/` 下。
- 同名契约副本必须一致；通用化检查会拦住内容漂移。副本也不能是指向公共目录的符号链接。
- 形状或行为确实不同时，不要改坏同名副本。给新契约换一个独立名字，再放一个独立命名的兼容层插件转换差异。兼容层不得复用官方插件包名。

## 取消

方法的第二个参数带着 `signal`。长任务里检查它，或者把它传给下游的 `stream` 调用。

## 行内编辑（TUI kit）

插件自己画列表或设置页时，不要为文本项另开一个输入框。用 TUI kit 的标准行内编辑：

- `createInlineInput(value, cursor, mask)`：一行文本 + 光标；`mask` 用于密钥。
- `inlineInputKey(input, key)`：返回新的输入状态，以及 `submit` / `cancel`；打字直接改，Enter 提交，Esc 取消。
- `selectRows` 的 `input` + `inputIndex`：把输入行放到当前选中项的位置；`prefix` 放标签。
- `renderInlineInput(input, theme)`：组件自己画行时复用同一套光标和掩码。

原则：用户把光标移到那一行，就应该能在原地打字；不要让用户先跳到一个单独的表单再回来。

## 注册配置项

插件自己需要用户在 `/config` 里改的值，不要塞进频道插件的硬编码列表。声明 `settings-file` 依赖，启动时注册：

```ts
const settings = runtime.client('settings-file')
await settings.call('register', {
  plugin: 'my-plugin',
  items: [
    { key: 'my-plugin.mode', label: '模式', kind: 'choice', values: ['auto', 'manual'], default: 'auto' },
    { key: 'my-plugin.path', label: '路径', kind: 'text', default: '' },
  ],
})
```

`kind` 支持 `boolean` / `choice` / `text` / `secret`。频道插件会把注册项拼进 `/config`，值仍然通过 `settings.get` / `settings.all` 读取；没有注册的键不会出现在界面里。

## 注册界面组件

插件需要把自己的内容放进终端布局时，在 `optionalRequires` 里声明 `ui-hub`，并携带 `contracts/ui/` 副本。用 `ui.call('registerComponent', ...)` 注册组件、用 `registerVariable` 注册可引用变量；终端主题按组件标识引用，点击动作经 `ui.invoke` 回到所属插件。完整约定与示例见 [terminal-themes.zh-CN.md](terminal-themes.zh-CN.md)。

## 装上

把目录放进 `plugins/`，重启内核。用 `xation plugins plugins` 看它是否被识别；用 `xation plan plugins` 看启动顺序。

## 测试

把逻辑放在单独的文件里（像 `tool-fs/tools.ts` 那样），用 `node --test` 直接测；`index.ts` 只负责接线。
