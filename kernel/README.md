# 内核（Go）

这是宿主的本体：装载、依赖排序、登记。后续会加上拉起插件、握手与监督。

需要 Go 1.27 或更高。

```bash
cd kernel
go test ./...
go build -o xation .
./xation plan testdata/plugins
```

`plan` 会读取 `<目录>/*/manifest.json`，校验声明，按依赖排好顺序并打印出来。

`boot` 会真的拉起插件进程、握手、绑定能力，然后优雅退出：

```bash
./xation boot --runtime node testdata/node-plugins
./xation boot --runtime node --console channel-terminal plugins
```

## 控制通道

插件的标准输入输出不再承载协议，协议走宿主开的控制通道：

- 宿主把地址放进 `XATION_CONTROL`，格式是 `unix:/路径` 或 `tcp:host:port`；
- 插件连上去、发 hello、收 welcome，之后一直用它收指令；
- 想拿终端的插件用 `--console` 指定（同时只有一个），它的标准输入输出直接接到用户终端；
- macOS/Linux 用 Unix 套接字；Windows 上 Go 标准库不支持命名管道，控制通道暂时走本机回环，插件之间的数据端点仍是命名管道。

`testdata/node-plugins` 里是两个用 JavaScript 写的假插件：模型插件开一个 Unix 套接字（Windows 上是命名管道；位置在 `~/.xation/run/`，不在系统临时目录，因为网络盘可能不支持），循环插件拿到路径和一次性令牌后**直接连过去**发请求，宿主不在数据路径上。跑起来会看到插件打出的 `ROUTED pong`。

## 本机注意

如果 `TMPDIR` 指向不支持执行的网络盘，测试二进制会报 `exec format error`。设置 `GOTMPDIR=/tmp` 再跑即可：

```bash
TMPDIR=/tmp GOTMPDIR=/tmp go test ./...
```

如果模块代理不可达，用 `GOPROXY=direct` 直接从 GitHub 取。
