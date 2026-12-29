#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) GO="$ROOT/.toolchain-win/go/bin/go.exe" ;;
  *) GO="$ROOT/.toolchain/go/bin/go" ;;
esac

if [ ! -x "$GO" ]; then
  GO=go
fi

if [ -n "${HOME:-}" ]; then
  GOTMPDIR="${GOTMPDIR:-$HOME/.cache/xation-go}"
  mkdir -p "$GOTMPDIR"
  export GOTMPDIR
fi

# kernel/go.sum 已锁定依赖，默认直连避免官方代理超时；保留 GOSUMDB 默认值以便 Go < 1.27 自动下载校验 1.27 工具链。
GOPROXY="${GOPROXY:-direct}"
export GOPROXY

exec "$GO" "$@"
