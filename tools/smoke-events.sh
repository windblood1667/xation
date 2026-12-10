#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-events.XXXXXX)
SESSIONS=$(mktemp -d -t xation-events-sessions.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$SESSIONS"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

OUTPUT=$(printf '读 package.json\n/events\n' | XATION_SESSION_DIR="$SESSIONS" "$BIN" boot --runtime node --console channel-terminal "$ROOT/plugins" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q 'tool.before'
printf '%s' "$OUTPUT" | grep -q 'tool.after'
printf '工具生命周期事件已广播，并被诊断插件记录\n'
