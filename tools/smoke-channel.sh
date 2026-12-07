#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-channel.XXXXXX)
WORK=$(mktemp -d -t xation-channel-smoke.XXXXXX)
trap 'rm -f "$BIN"; rm -rf "$WORK"' EXIT

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" .

ASSEMBLY="$WORK/assembly"
mkdir -p "$ASSEMBLY"
for plugin in model-echo policy-basic session-jsonl settings-file intro events diagnostics tool-fs loop-basic; do
  ln -s "$ROOT/plugins/$plugin" "$ASSEMBLY/$plugin"
done
ln -s "$ROOT/plugins-official/channel-headless" "$ASSEMBLY/channel-headless"

OUTPUT=$(printf '{"type":"text","text":"你好"}\n' | XATION_SESSION_DIR="$WORK/sessions" "$BIN" boot --runtime node --console channel-headless "$ASSEMBLY" 2>&1)
printf '%s\n' "$OUTPUT"

printf '%s' "$OUTPUT" | grep -q '"type":"ready"'
printf '%s' "$OUTPUT" | grep -q '"type":"text"'
printf '%s' "$OUTPUT" | grep -q '你说的是：'
printf '%s' "$OUTPUT" | grep -q '"type":"done"'
printf '无界面通道满足契约，并且能独立跑通一轮对话\n'
