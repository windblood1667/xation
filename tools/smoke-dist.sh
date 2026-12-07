#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/dist/xation"

sh "$ROOT/tools/build-dist.sh" "$OUT"

OUTPUT=$(printf '/ls\n读 package.json\n你好\n' | "$OUT/xation" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q 'kernel/'
printf '%s' "$OUTPUT" | grep -q 'plugagent'
printf '%s' "$OUTPUT" | grep -q '你说的是：你好。'
printf '%s' "$OUTPUT" | grep -q '已全部退出'
