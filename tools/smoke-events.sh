#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-events.XXXXXX)
SESSIONS=$(mktemp -d -t xation-events-sessions.XXXXXX)
WORK=$(mktemp -d -t xation-events-work.XXXXXX)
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

OUTPUT=$(printf '读 package.json\n/events\n' | XATION_SESSION_DIR="$SESSIONS" "$BIN" boot --runtime node --console channel-terminal "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q 'tool.before'
printf '%s' "$OUTPUT" | grep -q 'tool.after'
printf '工具生命周期事件已广播，并被诊断插件记录\n'
