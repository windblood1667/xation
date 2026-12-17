#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-integration.XXXXXX)
WS=$(mktemp -d -t xation-ws.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$WS"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation
mkdir -p "$WS/sub"

OUTPUT=$(printf '/mode acceptEdits\n/write hello.txt 你好\n/cd sub\n/write hello.txt 世界\n/read hello.txt\n你好\n' |
  XATION_WORKSPACE="$WS" XATION_SESSION_DIR="$WS/sessions" "$BIN" boot --runtime node --console channel-terminal "$ROOT/plugins" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q '已写入 hello.txt'
printf '%s' "$OUTPUT" | grep -q 'Switched workspace'
printf '%s' "$OUTPUT" | grep -q '你说的是：你好。'
grep -q '你好' "$WS/hello.txt"
grep -q '世界' "$WS/sub/hello.txt"

PNG_B64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII='
node -e "require('node:fs').writeFileSync(process.argv[1], Buffer.from(process.argv[2], 'base64'))" "$WS/screen.png" "$PNG_B64"
IMG_OUTPUT=$(printf '/attach screen.png\n看图\n' |
  XATION_WORKSPACE="$WS" XATION_SESSION_DIR="$WS/image-sessions" "$BIN" boot --runtime node --console channel-terminal "$ROOT/plugins" 2>&1)
printf '%s\n' "$IMG_OUTPUT"
printf '%s' "$IMG_OUTPUT" | grep -q '收到 1 张图片'
printf '图片附件经管道模式传递成功\n'

DENY_WS=$(mktemp -d -t xation-deny.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$WS" "$DENY_WS"' EXIT
DENY_OUTPUT=$(printf '/write deny.txt x\n' | XATION_WORKSPACE="$DENY_WS" XATION_SESSION_DIR="$DENY_WS/sessions" "$BIN" boot --runtime node --console channel-terminal "$ROOT/plugins" 2>&1)
printf '%s' "$DENY_OUTPUT" | grep -q 'Cancelled'
test ! -f "$DENY_WS/deny.txt"
printf 'manual 模式下管道写入被拒绝\n'
printf '多轮、写入、读回都对\n'
