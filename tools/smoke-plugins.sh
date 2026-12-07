#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-kernel.XXXXXX)
trap 'rm -f "$BIN"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" .

OUTPUT=$(printf '/ls\n/plugins\n读 package.json\n你好\n' | "$BIN" boot --runtime node --console channel-terminal "$ROOT/plugins" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q 'kernel/'
printf '%s' "$OUTPUT" | grep -q 'policy-basic ✓'
printf '%s' "$OUTPUT" | grep -q 'model-echo@0.0.1'
printf '%s' "$OUTPUT" | grep -q '提供:'
printf '%s' "$OUTPUT" | grep -q 'plugagent'
printf '%s' "$OUTPUT" | grep -q '你说的是：你好。'
printf '%s' "$OUTPUT" | grep -q '已全部退出'
