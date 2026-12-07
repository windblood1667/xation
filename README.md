# pluga

一个"一切皆插件"的 Agent Harness。

内核只做四件事：**装载、依赖排序、启停与回滚、登记**。模型、终端界面、对话循环、工具、会话、权限、引导——全部是插件。内核里没有任何业务词，这条有机器检查盯着。

> 当前是最小切片（MVP）：能多轮对话、能流式输出、能中途取消。工具、会话续接、权限模式、依赖地图还没做。

## 新内核（Go）

三个插件跑在独立进程里：终端、循环、模型（现在是一个回声模型）。宿主只牵线，不转发内容。

```bash
sh tools/smoke-plugins.sh
```

或者直接：

```bash
./tools/go.sh -C kernel build -o /tmp/xation-kernel .
printf '你好\n' | /tmp/xation-kernel boot --runtime node --console channel-terminal plugins
```

### 换成真模型

同一个能力只允许一个实现：把 `plugins-official/model-openai` 放进插件目录，移走 `plugins/model-echo`，然后：

```bash
XATION_BASE_URL=https://api.example.com/v1 \
XATION_API_KEY=sk-... \
XATION_MODEL=your-model \
/tmp/xation-kernel boot --runtime node --console channel-terminal plugins
```

## 旧内核（TypeScript，过渡中）

下面的命令跑的是旧的那套，等真模型搬过去就删除。

## 试一试，不联网也不花钱

```bash
pnpm demo
```

输入一句话，会看到一个本地假模型逐字回答。走的是和真模型完全一样的链路。

## 用真模型

任何 OpenAI 兼容端点都可以：

```bash
PLUGAGENT_BASE_URL=https://api.example.com/v1 \
PLUGAGENT_API_KEY=sk-... \
PLUGAGENT_MODEL=your-model \
pnpm start
```

出现 `> ` 后输入内容。`Ctrl-D` 退出；回答途中 `Ctrl-C` 只中断这一轮。

## 体检

```bash
pnpm selftest
```

离线、不需要密钥。当前实现了 5 个阶段；距离 v0.1 发布门禁还差 10 个，输出里会列出来。

## 规则与设计

- `AGENTS.md` —— 协作与架构铁律，违反即不合入
- `docs/superpowers/specs/2026-12-07-plugagent-design.md` —— 设计文档
- `docs/superpowers/plans/2026-12-07-mvp-first-sentence.md` —— 本切片的实施计划

## 信任模型

同进程插件是完整可信代码，没有沙箱。安装即授权。不要装你不信任的插件。
