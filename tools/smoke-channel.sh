#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(mktemp -t xation-channel.XXXXXX)
WORK=$(mktemp -d -t xation-channel-smoke.XXXXXX)

# Git Bash 在 Windows 上会把 ln -s 变成复制，插件里的相对导入需要这些目录在上一级。
cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"
cp -R "$ROOT/contracts" "$WORK/contracts"

trap 'rm -f "$BIN"; rm -rf "$WORK"' EXIT

# Git Bash 在 Windows 上会把 ln -s 变成复制，插件里的相对导入需要这些目录就在旁边。
cp -R "$ROOT/sdk" "$WORK/sdk"
cp -R "$ROOT/tui" "$WORK/tui"
cp -R "$ROOT/contracts" "$WORK/contracts"

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$BIN" ./cmd/xation

ASSEMBLY="$WORK/assembly"
mkdir -p "$ASSEMBLY"
for plugin in model-echo policy-basic session-jsonl session-router settings-file intro events diagnostics tool-fs tool-mcp tool-hub loop-basic; do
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

