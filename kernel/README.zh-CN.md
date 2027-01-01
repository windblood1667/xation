<p align="center">
  <img src="../site/mark.svg" alt="Xation" width="40">
</p>

<h1 align="center">内核（Go）</h1>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

---

这是宿主的本体：装载、依赖排序、拉起与握手、监督回滚、登记。内核不认识任何业务概念；模型、工具、会话、终端等全部是插件。

需要 Go 1.27 或更高。内核只依赖标准库和 `github.com/Masterminds/semver/v3`。

```bash
# 在仓库根目录
sh tools/go.sh -C kernel test ./...
sh tools/go.sh -C kernel build -o /tmp/xation-kernel ./cmd/xation

# 或进入 kernel/ 后使用本机 Go
go test ./...
go build -o xation ./cmd/xation
./xation plan testdata/plugins
```

`plan` 会读取 `<目录>/*/manifest.json`，校验声明，按依赖排好顺序并打印出来。

`boot` 会真的拉起插件进程、握手、绑定插件依赖，然后监督运行直到退出：

```bash
./xation boot --runtime node testdata/node-plugins
./xation boot --runtime node --console channel-terminal plugins
```

## 控制通道

插件的标准输入输出不再承载协议，协议走宿主开的控制通道：

- 宿主把地址放进 `XATION_CONTROL`，格式是 `unix:/路径`（macOS/Linux）或 `tcp:host:port`（Windows 本机回环）；
- 插件连上去、发 hello、收 welcome，之后一直用它收指令；
- 想拿终端的插件用 `--console` 指定（同时只有一个），它的标准输入输出直接接到用户终端；
- 插件之间的数据端点由 SDK 自己监听：macOS/Linux 是 `$XDG_RUNTIME_DIR`（默认 `~/.xation/run/`）下的 Unix 套接字，Windows 是命名管道 `\\.\pipe\xation-...`。Windows 的控制通道走本机回环，是因为 Go 标准库不支持命名管道；数据端点不受影响。

`testdata/node-plugins` 里是两个用 JavaScript 写的假插件：模型插件开一个本地数据端点，循环插件拿到地址和一次性令牌后**直接连过去**发请求，宿主不在数据路径上。跑起来会看到插件打出的 `ROUTED pong`。

## 本机注意

如果 `TMPDIR` 指向不支持执行的网络盘，测试二进制会报 `exec format error`。设置 `GOTMPDIR=/tmp` 再跑即可：

```bash
TMPDIR=/tmp GOTMPDIR=/tmp go test ./...
```

如果模块代理不可达，用 `GOPROXY=direct` 直接从 GitHub 取。
