#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
GO="$ROOT/.toolchain/go/bin/go"

if [ ! -x "$GO" ]; then
  GO=go
fi

if [ -n "${HOME:-}" ]; then
  GOTMPDIR="${GOTMPDIR:-$HOME/.cache/xation-go}"
  mkdir -p "$GOTMPDIR"
  export GOTMPDIR
fi

exec "$GO" "$@"
