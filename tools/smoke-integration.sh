#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-integration.XXXXXX)
WS=$(mktemp -d -t xation-ws.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$WS"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" .

OUTPUT=$(printf '/mode acceptEdits\n/write hello.txt 你好\n/read hello.txt\n你好\n' |
  XATION_WORKSPACE="$WS" "$BIN" boot --runtime node --console channel-terminal "$ROOT/plugins" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q '已写入 hello.txt'
printf '%s' "$OUTPUT" | grep -q '你说的是：你好。'
grep -q '你好' "$WS/hello.txt"
printf '多轮、写入、读回都对\n'
