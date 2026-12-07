# 写一个插件

五分钟版本：复制 `examples/hello/` 到 `plugins/`，改名字，跑起来。

## 一个插件是什么

一个目录，里面两样东西：

```
plugins/hello/
├── manifest.json   # 身份证
└── index.ts        # 入口
```

`manifest.json`：

```json
{
  "name": "hello",
  "version": "0.0.1",
  "main": "index.ts",
  "provides": { "greeting": "1.0.0" },
  "requires": { "chat-model": "^1.0.0" }
}
```

- `provides`：我提供什么能力、什么版本；同一个能力同一时间只能有一个实现。
- `requires`：我需要什么能力、什么版本范围；启动时版本不满足会直接拒绝。

## 入口

```ts
import { serve } from '../../sdk/src/index.ts'

await serve({
  name: 'hello',
  version: '0.0.1',
  provides: { greeting: '1.0.0' },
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
const model = runtime.client('chat-model')

for await (const chunk of model.stream('stream', { messages: [...] })) {
  // ...
}
```

只认能力名，不认具体插件。换一个实现，你的代码不用改。

## 取消

方法的第二个参数带着 `signal`。长任务里检查它，或者把它传给下游的 `stream` 调用。

## 装上

把目录放进 `plugins/`，重启内核。用 `xation plugins plugins` 看它是否被识别；用 `xation plan plugins` 看启动顺序。

## 测试

把逻辑放在单独的文件里（像 `tool-fs/tools.ts` 那样），用 `node --test` 直接测；`index.ts` 只负责接线。
