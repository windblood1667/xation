#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-kernel.XXXXXX)
SESSIONS=$(mktemp -d -t xation-smoke-sessions.XXXXXX)
WORK=$(mktemp -d -t xation-smoke-work.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$SESSIONS" "$WORK"' EXIT

cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"
ASSEMBLY="$WORK/plugins"
mkdir -p "$ASSEMBLY"
. "$ROOT/tools/plugin-sets.sh"
for plugin in $OFFLINE_PLUGINS; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

OUTPUT=$(printf '/ls\n/plugins\n/events\n/market list\n/market reload model-echo\n读 package.json\n你好\n' | XATION_SESSION_DIR="$SESSIONS" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q 'kernel/'
printf '%s' "$OUTPUT" | grep -q 'policy-basic@0.0.1 ✓'
printf '%s' "$OUTPUT" | grep -q 'model-echo@0.0.1'
printf '%s' "$OUTPUT" | grep -q 'requires:'
printf '%s' "$OUTPUT" | grep -q 'market-local@0.1.0'
printf '%s' "$OUTPUT" | grep -q 'xation'
printf '%s' "$OUTPUT" | grep -q 'Hot-reloaded model-echo'
printf '%s' "$OUTPUT" | grep -q '你说的是：你好。'
printf '%s' "$OUTPUT" | grep -q '已全部退出'
