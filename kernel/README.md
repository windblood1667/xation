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
```

`testdata/node-plugins` 里是两个用 JavaScript 写的假插件，用来证明跨语言握手能通。

## 本机注意

如果 `TMPDIR` 指向不支持执行的网络盘，测试二进制会报 `exec format error`。设置 `GOTMPDIR=/tmp` 再跑即可：

```bash
TMPDIR=/tmp GOTMPDIR=/tmp go test ./...
```

如果模块代理不可达，用 `GOPROXY=direct` 直接从 GitHub 取。
