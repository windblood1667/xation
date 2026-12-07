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

# 本机访问 Go 官方代理会超时；默认直连 GitHub，可用环境变量覆盖。
GOPROXY="${GOPROXY:-direct}"
GOSUMDB="${GOSUMDB:-off}"
export GOPROXY GOSUMDB

exec "$GO" "$@"
