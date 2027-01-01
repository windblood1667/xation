<p align="center">
  <img src="../site/mark.svg" alt="Xation" width="40">
</p>

<h1 align="center">Xation Kernel (Go)</h1>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

---

The kernel is the native host binary: **load, dependency sort, spawn & handshake, supervise & roll back, and register**. It knows zero domain concepts—models, tools, sessions, terminals, and even the agent loop are plugins.

Requires Go 1.27 or later. The only external dependency is `github.com/Masterminds/semver/v3` alongside the Go standard library.

```bash
# From the repository root
sh tools/go.sh -C kernel test ./...
sh tools/go.sh -C kernel build -o /tmp/xation-kernel ./cmd/xation

# Or directly inside kernel/ with a local Go toolchain
go test ./...
go build -o xation ./cmd/xation
./xation plan testdata/plugins
```

`plan` reads `<dir>/*/manifest.json`, validates declarations, resolves dependency order, and prints the execution plan.

`boot` spawns the plugin processes, completes handshakes, binds plugin dependencies, and supervises them until exit:

```bash
./xation boot --runtime node testdata/node-plugins
./xation boot --runtime node --console channel-terminal plugins
```

## Control Channel

Plugin stdio no longer carries protocol traffic. Protocol frames travel over the host-managed control channel:

- The host passes the address via `XATION_CONTROL` as `unix:/path` (macOS/Linux) or `tcp:host:port` (Windows loopback).
- Each plugin connects, sends `hello`, receives `welcome`, and continues receiving lifecycle commands over that channel.
- A single plugin may attach directly to the user's terminal with `--console`.
- Data endpoints between plugins are opened directly by the SDK: Unix sockets under `$XDG_RUNTIME_DIR` (default `~/.xation/run/`) on macOS/Linux, or named pipes (`\\.\pipe\xation-...`) on Windows.

`testdata/node-plugins` contains two mock JavaScript plugins: the model plugin opens a local data endpoint, and the loop plugin receives the endpoint address plus a one-time token and connects **directly**—keeping the host off the data path. Running it prints `ROUTED pong`.

## Local Environment Notes

If `TMPDIR` points to a filesystem that forbids executing binaries, tests may fail with `exec format error`. Set `GOTMPDIR=/tmp`:

```bash
TMPDIR=/tmp GOTMPDIR=/tmp go test ./...
```

If the Go module proxy is unreachable, pass `GOPROXY=direct` to fetch directly from GitHub.
